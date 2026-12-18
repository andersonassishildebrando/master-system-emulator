// Console: memória, mapeadores, portas de E/S e laço de quadro.
import { Z80 } from './z80.js';
import { VDP, LINES } from './vdp.js';
import { PSG } from './psg.js';

export const CPU_CLOCK = 3579545;
export const CYCLES_PER_LINE = 228;
export const FPS = CPU_CLOCK / (CYCLES_PER_LINE * LINES);

// Bits dos controles (ativos em 1 aqui; o console lê invertido).
export const BTN = { UP: 1, DOWN: 2, LEFT: 4, RIGHT: 8, B1: 16, B2: 32 };

const BIOS_OFF = 0x08, CART_OFF = 0x40, IO_OFF = 0x04;

function cleanRom(data) {
  // Alguns gravadores acrescentam um cabeçalho de 512 bytes.
  return data.length % 0x4000 === 512 ? data.subarray(512) : data;
}

function isCodemasters(rom) {
  if (rom.length < 0x8000) return false;
  const w = (a) => rom[a] | (rom[a + 1] << 8);
  return w(0x7fe6) !== 0 && ((w(0x7fe6) + w(0x7fe8)) & 0xffff) === 0;
}

export class SMS {
  constructor({ bios, sampleRate = 48000 }) {
    this.bios = bios;
    this.rom = null;
    this.ram = new Uint8Array(0x2000);
    this.cartRam = new Uint8Array(0x8000);
    this.vdp = new VDP();
    this.psg = new PSG(CPU_CLOCK, sampleRate);
    this.cpu = new Z80(this);
    this.pad = [0, 0];
    this.resetButton = false;
    this.powerOn();
  }

  // sg: cartucho de SG-1000/SC-3000, sem mapeador de bancos. Alguns trazem RAM extra: em 8000-BFFF
  // (até 32 KB de ROM) ou em 2000-3FFF (cartuchos de Taiwan), ativada na primeira escrita.
  insert(rom, save, { sg = false } = {}) {
    this.rom = rom ? cleanRom(rom) : null;
    this.sg = sg && !!this.rom;
    this.codemasters = !this.sg && !!this.rom && isCodemasters(this.rom);
    this.cartRam.fill(0);
    if (save) this.cartRam.set(save.subarray(0, 0x8000));
    this.saveDirty = false;
    this.powerOn();
  }

  // Liga o console pela BIOS. Terminada a abertura, ela desliga a si mesma para examinar o
  // cartucho; nesse ponto o jogo começa direto, sem a checagem que pode exibir telas de erro.
  powerOn({ skipBios = false } = {}) {
    this.ram.fill(0);
    this.cpu.reset(); this.vdp.reset(); this.psg.reset();
    this.bank = [0, 1, 2]; this.mapCtl = 0;
    this.cmBank = [0, 1, 0];
    this.ioCtl = 0xff;
    this.memCtl = skipBios ? 0xa8 : 0xe0;
    this.ram[0] = this.memCtl;
    this.cycleTarget = 0;
    this.sgRam2000 = false;
    this.opening = !skipBios; // abertura da BIOS em andamento
    this.handoff = false;
    if (skipBios) { // registradores como a BIOS os deixa
      this.vdp.reg[0] = 0x36; this.vdp.reg[1] = 0xa0;
      this.cpu.im = 1;
    }
  }

  get inBios() { return !(this.memCtl & BIOS_OFF); }

  read(a) {
    if (a >= 0xc000) return this.ram[a & 0x1fff];
    const bios = !(this.memCtl & BIOS_OFF);
    const mem = bios ? this.bios : this.memCtl & CART_OFF ? null : this.rom;
    if (!mem) return 0xff;
    if (!bios && this.sg) {
      if (a >= 0x8000 && mem.length <= 0x8000) return this.cartRam[a & 0x1fff];
      if (this.sgRam2000 && a >= 0x2000 && a < 0x4000) return this.cartRam[0x2000 | (a & 0x1fff)];
      return a < mem.length ? mem[a] : 0xff;
    }
    const slot = a >> 14;
    if (!bios && this.codemasters) return mem[(this.cmBank[slot] * 0x4000 + (a & 0x3fff)) % mem.length];
    if (a < 0x400) return mem[a];
    if (slot === 2 && !bios && this.mapCtl & 8) return this.cartRam[(a & 0x3fff) | (this.mapCtl & 4 ? 0x4000 : 0)];
    return mem[(this.bank[slot] * 0x4000 + (a & 0x3fff)) % mem.length];
  }

  write(a, v) {
    if (a >= 0xc000) {
      this.ram[a & 0x1fff] = v;
      if (this.sg && !this.inBios) return;
      if (a === 0xfffc) this.mapCtl = v;
      else if (a > 0xfffc) this.bank[a - 0xfffd] = v;
      return;
    }
    if (this.inBios || this.memCtl & CART_OFF) return;
    if (this.sg) {
      if (a >= 0x8000 && this.rom.length <= 0x8000) { this.cartRam[a & 0x1fff] = v; this.saveDirty = true; }
      else if (a >= 0x2000 && a < 0x4000) { this.sgRam2000 = true; this.cartRam[0x2000 | (a & 0x1fff)] = v; }
      return;
    }
    if (this.codemasters) { if ((a & 0x3fff) === 0) this.cmBank[a >> 14] = v; return; }
    if (a >= 0x8000 && this.mapCtl & 8) {
      this.cartRam[(a & 0x3fff) | (this.mapCtl & 4 ? 0x4000 : 0)] = v;
      this.saveDirty = true;
    }
  }

  in(p) {
    switch (p & 0xc1) {
      case 0x40: return this.vdp.readV();
      case 0x41: return 0; // contador H: só importa para pistola
      case 0x80: return this.vdp.readData();
      case 0x81: { const v = this.vdp.readStatus(); this.cpu.irqLine = this.vdp.irq; return v; }
      case 0xc0: {
        if (this.memCtl & IO_OFF) return 0xff;
        let v = ~(this.pad[0] | ((this.pad[1] & 3) << 6)) & 0xff;
        if (!(this.ioCtl & 1)) v = (v & ~0x20) | ((this.ioCtl & 0x10) << 1);
        return v;
      }
      case 0xc1: {
        if (this.memCtl & IO_OFF) return 0xff;
        let v = (~(this.pad[1] >> 2) & 0x0f) | 0xe0 | (this.resetButton ? 0 : 0x10);
        const c = this.ioCtl;
        if (!(c & 4)) v = (v & ~0x08) | ((c & 0x40) >> 3);
        if (!(c & 2)) v = (v & ~0x40) | ((c & 0x20) << 1); // console de exportação: TH sem inverter
        if (!(c & 8)) v = (v & ~0x80) | (c & 0x80);
        return v;
      }
      default: return 0xff;
    }
  }

  out(p, v) {
    switch (p & 0xc1) {
      case 0x00:
        if (this.opening && this.rom && v & BIOS_OFF && !(v & CART_OFF)) this.handoff = true;
        this.memCtl = v; break;
      case 0x01: this.ioCtl = v; break;
      case 0x40: case 0x41: this.psg.write(v, this.cpu.cycles); break;
      case 0x80: this.vdp.writeData(v); break;
      case 0x81: this.vdp.writeControl(v); this.cpu.irqLine = this.vdp.irq; break;
    }
  }

  pause() { this.cpu.nmi(); }

  frame() {
    const { cpu, vdp } = this;
    for (let line = 0; line < LINES; line++) {
      vdp.startLine(line);
      cpu.irqLine = vdp.irq;
      this.cycleTarget += CYCLES_PER_LINE;
      while (cpu.cycles < this.cycleTarget) cpu.step();
    }
    this.psg.run(cpu.cycles);
    if (this.handoff) this.powerOn({ skipBios: true });
  }
}
