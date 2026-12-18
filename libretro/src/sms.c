// Console: memória, mapeadores, portas de E/S e laço de quadro
#include <string.h>
#include "sms.h"

enum { BIOS_OFF = 0x08, CART_OFF = 0x40, IO_OFF = 0x04 };

SMS sms;
uint8_t sms_pad[2];
static const uint8_t *rom, *bios;
static size_t rom_size, bios_size;
static bool codemasters, sg;

static bool is_codemasters(void) {
  if (rom_size < 0x8000) return false;
  int sum = rom[0x7fe6] | rom[0x7fe7] << 8, inv = rom[0x7fe8] | rom[0x7fe9] << 8;
  return sum && ((sum + inv) & 0xffff) == 0;
}

void sms_insert(const uint8_t *r, size_t rs, const uint8_t *b, size_t bs, bool is_sg) {
  // Alguns gravadores acrescentam um cabeçalho de 512 bytes.
  if (rs % 0x4000 == 512) { r += 512; rs -= 512; }
  rom = r; rom_size = rs; bios = b; bios_size = bs;
  sg = is_sg;
  codemasters = !sg && is_codemasters();
  memset(&sms, 0, sizeof sms);
  z80_init();
  psg_init();
  sms_power_on(false);
}

// Liga o console pela BIOS. Terminada a abertura, ela desliga a si mesma para examinar o
// cartucho; nesse ponto o jogo começa direto, sem a checagem que pode exibir telas de erro.
void sms_power_on(bool skip_bios) {
  if (!bios) skip_bios = true;
  memset(sms.ram, 0, sizeof sms.ram);
  z80_reset(); vdp_reset(); psg_reset();
  for (int i = 0; i < 3; i++) sms.bank[i] = i;
  sms.cm_bank[0] = 0; sms.cm_bank[1] = 1; sms.cm_bank[2] = 0;
  sms.map_ctl = 0;
  sms.io_ctl = 0xff;
  sms.mem_ctl = skip_bios ? 0xa8 : 0xe0;
  sms.ram[0] = sms.mem_ctl;
  sms.cycle_target = 0;
  sms.opening = !skip_bios;
  sms.handoff = sms.sg_ram_2000 = false;
  if (skip_bios) {  // registradores como a BIOS os deixa
    sms.vdp.reg[0] = 0x36; sms.vdp.reg[1] = 0xa0;
    sms.cpu.im = 1;
  }
}

int bus_read(int a) {
  if (a >= 0xc000) return sms.ram[a & 0x1fff];
  bool in_bios = !(sms.mem_ctl & BIOS_OFF);
  if (!in_bios && sms.mem_ctl & CART_OFF) return 0xff;
  const uint8_t *mem = in_bios ? bios : rom;
  size_t size = in_bios ? bios_size : rom_size;
  if (!mem) return 0xff;
  if (!in_bios && sg) {
    // RAM extra dos cartuchos: 8000-BFFF (até 32 KB de ROM) ou 2000-3FFF (Taiwan, ativada na 1ª escrita)
    if (a >= 0x8000 && size <= 0x8000) return sms.cart_ram[a & 0x1fff];
    if (sms.sg_ram_2000 && a >= 0x2000 && a < 0x4000) return sms.cart_ram[0x2000 | (a & 0x1fff)];
    return (size_t)a < size ? mem[a] : 0xff;
  }
  int slot = a >> 14, off = a & 0x3fff;
  if (!in_bios && codemasters) return mem[(sms.cm_bank[slot] * 0x4000 + off) % size];
  if (a < 0x400) return (size_t)a < size ? mem[a] : 0xff;
  if (slot == 2 && !in_bios && sms.map_ctl & 8) return sms.cart_ram[off | (sms.map_ctl & 4 ? 0x4000 : 0)];
  return mem[(sms.bank[slot] * 0x4000 + off) % size];
}

void bus_write(int a, int v) {
  if (a >= 0xc000) {
    sms.ram[a & 0x1fff] = v;
    if (sg && sms.mem_ctl & BIOS_OFF) return;
    if (a == 0xfffc) sms.map_ctl = v;
    else if (a > 0xfffc) sms.bank[a - 0xfffd] = v;
    return;
  }
  if (!(sms.mem_ctl & BIOS_OFF) || sms.mem_ctl & CART_OFF) return;
  if (sg) {
    if (a >= 0x8000 && rom_size <= 0x8000) sms.cart_ram[a & 0x1fff] = v;
    else if (a >= 0x2000 && a < 0x4000) { sms.sg_ram_2000 = true; sms.cart_ram[0x2000 | (a & 0x1fff)] = v; }
    return;
  }
  if (codemasters) { if ((a & 0x3fff) == 0) sms.cm_bank[a >> 14] = v; return; }
  if (a >= 0x8000 && sms.map_ctl & 8) sms.cart_ram[(a & 0x3fff) | (sms.map_ctl & 4 ? 0x4000 : 0)] = v;
}

int bus_in(int p) {
  int v, c = sms.io_ctl;
  switch (p & 0xc1) {
    case 0x40: return vdp_read_v();
    case 0x41: return 0;  // contador H: só importa para pistola
    case 0x80: return vdp_read_data();
    case 0x81: v = vdp_read_status(); sms.cpu.irq_line = vdp_irq(); return v;
    case 0xc0:
      if (sms.mem_ctl & IO_OFF) return 0xff;
      v = ~(sms_pad[0] | (sms_pad[1] & 3) << 6) & 0xff;
      if (!(c & 1)) v = (v & ~0x20) | (c & 0x10) << 1;
      return v;
    case 0xc1:
      if (sms.mem_ctl & IO_OFF) return 0xff;
      v = (~(sms_pad[1] >> 2) & 0x0f) | 0xf0;
      if (!(c & 4)) v = (v & ~0x08) | (c & 0x40) >> 3;
      if (!(c & 2)) v = (v & ~0x40) | (c & 0x20) << 1;  // console de exportação: TH sem inverter
      if (!(c & 8)) v = (v & ~0x80) | (c & 0x80);
      return v;
    default: return 0xff;
  }
}

void bus_out(int p, int v) {
  switch (p & 0xc1) {
    case 0x00:
      if (sms.opening && v & BIOS_OFF && !(v & CART_OFF)) sms.handoff = true;
      sms.mem_ctl = v; break;
    case 0x01: sms.io_ctl = v; break;
    case 0x40: case 0x41: psg_write(v, sms.cpu.cycles); break;
    case 0x80: vdp_write_data(v); break;
    case 0x81: vdp_write_control(v); sms.cpu.irq_line = vdp_irq(); break;
  }
}

void sms_frame(void) {
  sms_audio_len = 0;
  for (int line = 0; line < SMS_LINES; line++) {
    vdp_start_line(line);
    sms.cpu.irq_line = vdp_irq();
    sms.cycle_target += SMS_CYCLES_PER_LINE;
    while (sms.cpu.cycles < sms.cycle_target) z80_step();
  }
  psg_run(sms.cpu.cycles);
  if (sms.handoff) sms_power_on(true);
}
