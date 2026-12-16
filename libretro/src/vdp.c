// VDP: modo 4 e os modos herdados do TMS9918. NTSC, 262 linhas.
#include <string.h>
#include "sms.h"

#define vdp (sms.vdp)
#define reg (vdp.reg)
#define vram (vdp.vram)

uint32_t sms_fb[256 * 240];
static uint8_t px_line[256], prio[256], used[256];

static uint32_t rgb(int v) {
  return ((v & 3) * 85) << 16 | (((v >> 2) & 3) * 85) << 8 | ((v >> 4) & 3) * 85;
}
// Paleta fixa usada pelos modos herdados (valores no formato da CRAM)
static const uint8_t TMS_COLORS[16] = { 0, 0, 8, 12, 16, 48, 1, 60, 2, 3, 5, 15, 4, 51, 21, 63 };

void vdp_reset(void) {
  memset(&vdp, 0, sizeof vdp);
  reg[2] = reg[5] = reg[10] = 0xff; reg[6] = 0xfb;
  vdp.counter = 0xff;
  memset(sms_fb, 0, sizeof sms_fb);
}

int vdp_height(void) {
  if ((reg[0] & 6) != 6) return 192;
  int m = reg[1] & 0x18;
  return m == 0x10 ? 224 : m == 0x08 ? 240 : 192;
}
bool vdp_irq(void) {
  return ((vdp.status & 0x80) && (reg[1] & 0x20)) || (vdp.line_irq && (reg[0] & 0x10));
}

int vdp_read_data(void) {
  vdp.second = false;
  int v = vdp.buffer;
  vdp.buffer = vram[vdp.addr];
  vdp.addr = (vdp.addr + 1) & 0x3fff;
  return v;
}
void vdp_write_data(int v) {
  vdp.second = false;
  if (vdp.code == 3) vdp.colors[vdp.addr & 31] = rgb(v);
  else vram[vdp.addr] = v;
  vdp.buffer = v;
  vdp.addr = (vdp.addr + 1) & 0x3fff;
}
int vdp_read_status(void) {
  int v = vdp.status | 0x1f;
  vdp.second = vdp.line_irq = false;
  vdp.status = 0;
  return v;
}
void vdp_write_control(int v) {
  if (!vdp.second) { vdp.second = true; vdp.addr = (vdp.addr & 0x3f00) | v; return; }
  vdp.second = false;
  vdp.code = v >> 6;
  vdp.addr = ((v & 0x3f) << 8) | (vdp.addr & 0xff);
  if (vdp.code == 0) { vdp.buffer = vram[vdp.addr]; vdp.addr = (vdp.addr + 1) & 0x3fff; }
  else if (vdp.code == 2) reg[v & 15] = vdp.addr & 0xff;
}
int vdp_read_v(void) {
  int l = vdp.line, h = vdp_height();
  if (h == 192) return l <= 0xda ? l : l - 6;
  if (h == 224) return (l <= 0xea ? l : l - 6) & 0xff;
  return l & 0xff;
}

// Modos herdados: texto, Graphics I e Graphics II
static void legacy(int line) {
  int row = line >> 3, ty = line & 7, names = (reg[2] & 15) << 10, back = reg[7] & 15;
  if (reg[1] & 0x10) {
    int gen = (reg[4] & 7) << 11, ink = reg[7] >> 4 ? reg[7] >> 4 : back;
    for (int x = 0; x < 240; x++) {
      int p = vram[gen + vram[(names + row * 40 + x / 6) & 0x3fff] * 8 + ty];
      if ((p << (x % 6)) & 0x80) px_line[x + 8] = ink;
    }
    return;
  }
  for (int col = 0; col < 32; col++) {
    int n = vram[(names + row * 32 + col) & 0x3fff], p, c;
    if (reg[0] & 2) {
      int i = ((line >> 6) << 11) | (n << 3) | ty;
      p = vram[((reg[4] & 4) << 11) | (i & (((reg[4] & 3) << 11) | 0x7ff))];
      c = vram[((reg[3] & 0x80) << 6) | (i & (((reg[3] & 0x7f) << 6) | 0x3f))];
    } else {
      p = vram[((reg[4] & 7) << 11) + n * 8 + ty];
      c = vram[((reg[3] << 6) + (n >> 3)) & 0x3fff];
    }
    for (int i = 0; i < 8; i++) {
      int ink = (p << i) & 0x80 ? c >> 4 : c & 15;
      px_line[col * 8 + i] = ink ? ink : back;
    }
  }
  int sat = (reg[5] & 0x7f) << 7, gen = (reg[6] & 7) << 11;
  int size = reg[1] & 2 ? 16 : 8, zoom = reg[1] & 1, count = 0;
  memset(used, 0, sizeof used);
  for (int a = sat; a < sat + 128; a += 4) {
    int y = vram[a];
    if (y == 208) break;
    y++; if (y > 225) y -= 256;
    if (line < y || line >= y + (size << zoom)) continue;
    if (++count > 4) { vdp.status |= 0x40; break; }
    int color = vram[a + 3] & 15, sx = vram[a + 1] - (vram[a + 3] & 0x80 ? 32 : 0);
    int t = gen + (size == 16 ? vram[a + 2] & 0xfc : vram[a + 2]) * 8 + ((line - y) >> zoom);
    int bits = (vram[t & 0x3fff] << 8) | (size == 16 ? vram[(t + 16) & 0x3fff] : 0);
    for (int i = 0; i < size << zoom; i++) {
      int x = sx + i;
      if (x < 0 || x > 255 || !((bits << (i >> zoom)) & 0x8000)) continue;
      if (used[x]) vdp.status |= 0x20;
      else { used[x] = 1; if (color) px_line[x] = color; }
    }
  }
}

static int pixel(const uint8_t *t, int bit) {
  return ((t[0] >> bit) & 1) | ((t[1] >> bit) & 1) << 1 | ((t[2] >> bit) & 1) << 2 | ((t[3] >> bit) & 1) << 3;
}

static void background(int line) {
  bool tall = vdp_height() != 192;
  int rows = tall ? 256 : 224;
  int base = tall ? ((reg[2] & 0x0c) << 10) | 0x700 : (reg[2] & 0x0e) << 10;
  int hs = (reg[0] & 0x40) && line < 16 ? 0 : reg[8];
  for (int x = 0; x < 256; x++) {
    int sx = (x - hs) & 0xff;
    // A trava vertical vale para as colunas da tela, deslocadas pelo scroll fino.
    bool locked = (reg[0] & 0x80) && x >= 192 + (hs & 7);
    int sy = locked ? line : (line + vdp.vscroll) % rows;
    int e = base + (sy >> 3) * 64 + (sx >> 3) * 2;
    int lo = vram[e & 0x3fff], hi = vram[(e + 1) & 0x3fff];
    int ty = hi & 4 ? 7 - (sy & 7) : sy & 7, bit = hi & 2 ? sx & 7 : 7 - (sx & 7);
    int c = pixel(&vram[(((hi & 1) << 8) | lo) * 32 + ty * 4], bit);
    px_line[x] = c | (hi & 8 ? 16 : 0);
    prio[x] = (hi & 16) && c;
  }
}

static void sprites(int line) {
  int sat = (reg[5] & 0x7e) << 7, zoom = reg[1] & 1, size = reg[1] & 2 ? 16 : 8;
  int tall = size << zoom, pat = (reg[6] & 4) << 11, shift = reg[0] & 8 ? 8 : 0, count = 0;
  bool stop = vdp_height() == 192;
  memset(used, 0, sizeof used);
  for (int i = 0; i < 64; i++) {
    int y = vram[sat + i];
    if (stop && y == 208) break;
    y++; if (y > 240) y -= 256;
    if (line < y || line >= y + tall) continue;
    if (++count > 8) { vdp.status |= 0x40; break; }
    int sx = vram[sat + 128 + i * 2] - shift, tile = vram[sat + 129 + i * 2];
    if (size == 16) tile &= 0xfe;
    const uint8_t *t = &vram[pat + tile * 32 + ((line - y) >> zoom) * 4];
    for (int k = 0; k < 8 << zoom; k++) {
      int x = sx + k;
      if (x < 0 || x > 255) continue;
      int c = pixel(t, 7 - (k >> zoom));
      if (!c) continue;
      if (used[x]) { vdp.status |= 0x20; continue; }
      used[x] = 1;
      if (!prio[x]) px_line[x] = 16 + c;
    }
  }
}

static void render(int line) {
  uint32_t *out = &sms_fb[line * 256];
  if (!(reg[0] & 4)) {
    memset(px_line, reg[7] & 15, sizeof px_line);
    if (reg[1] & 0x40) legacy(line);
    for (int x = 0; x < 256; x++) out[x] = rgb(TMS_COLORS[px_line[x]]);
    return;
  }
  int backdrop = 16 + (reg[7] & 15);
  if (reg[1] & 0x40) {
    background(line);
    sprites(line);
    if (reg[0] & 0x20) memset(px_line, backdrop, 8);
  } else memset(px_line, backdrop, sizeof px_line);
  for (int x = 0; x < 256; x++) out[x] = vdp.colors[px_line[x]];
}

// Início de uma linha: desenha e atualiza os contadores de interrupção.
void vdp_start_line(int line) {
  int h = vdp_height();
  vdp.line = line;
  if (line == 0) vdp.vscroll = reg[9];
  if (line < h) render(line);
  if (line <= h) {
    if (vdp.counter == 0) { vdp.counter = reg[10]; vdp.line_irq = true; }
    else vdp.counter--;
  } else vdp.counter = reg[10];
  if (line == h + 1) vdp.status |= 0x80;
}
