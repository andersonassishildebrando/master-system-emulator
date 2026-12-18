// Master System em C: mesma lógica de web/core, em um único estado sem ponteiros,
// para que salvar o estado seja uma cópia de memória.
#ifndef SMS_H
#define SMS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define SMS_CPU_CLOCK 3579545
#define SMS_CYCLES_PER_LINE 228
#define SMS_LINES 262
#define SMS_SAMPLE_RATE 44100
#define SMS_FPS ((double)SMS_CPU_CLOCK / (SMS_CYCLES_PER_LINE * SMS_LINES))
#define SMS_MAX_SAMPLES 2048

enum { PAD_UP = 1, PAD_DOWN = 2, PAD_LEFT = 4, PAD_RIGHT = 8, PAD_B1 = 16, PAD_B2 = 32 };

typedef struct {
  uint8_t r[12], alt[8];  // B C D E H L F A, IXh IXl, IYh IYl
  int pc, sp, wz, i, rl, rh, im;
  int ix;                 // deslocamento de H/L: 0 = HL, 4 = IX, 6 = IY
  bool iff1, iff2, halted, ei_delay, nmi_pending, irq_line;
  int64_t cycles;
} Z80;

typedef struct {
  uint8_t vram[0x4000], reg[16];
  uint32_t colors[32];
  int addr, code, buffer, status, counter, vscroll, line;
  bool second, line_irq;
} VDP;

typedef struct {
  int tone[3], noise, vol[4], cnt[4], out[4], lfsr, latch, n;
  int64_t time;
  double acc, phase, last_in, last_out;
} PSG;

typedef struct {
  Z80 cpu;
  VDP vdp;
  PSG psg;
  uint8_t ram[0x2000], cart_ram[0x8000];
  int bank[3], cm_bank[3], map_ctl, mem_ctl, io_ctl;
  int64_t cycle_target;
  bool opening, handoff, sg_ram_2000;
} SMS;

extern SMS sms;
extern uint32_t sms_fb[256 * 240];         // XRGB8888
extern float sms_audio[SMS_MAX_SAMPLES];   // mono, -1..1
extern int sms_audio_len;
extern uint8_t sms_pad[2];

// Os dados precisam continuar válidos enquanto o cartucho estiver inserido.
// sg: cartucho de SG-1000/SC-3000, sem mapeador de bancos.
void sms_insert(const uint8_t *rom, size_t rom_size, const uint8_t *bios, size_t bios_size, bool sg);
void sms_power_on(bool skip_bios);
void sms_frame(void);

void z80_init(void);
void z80_reset(void);
void z80_step(void);

void vdp_reset(void);
int vdp_height(void);
bool vdp_irq(void);
int vdp_read_data(void);
void vdp_write_data(int v);
int vdp_read_status(void);
void vdp_write_control(int v);
int vdp_read_v(void);
void vdp_start_line(int line);

void psg_init(void);
void psg_reset(void);
void psg_write(int v, int64_t now);
void psg_run(int64_t now);

// Barramento visto pela CPU
int bus_read(int a);
void bus_write(int a, int v);
int bus_in(int p);
void bus_out(int p, int v);

#endif
