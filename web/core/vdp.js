// VDP do Master System: modo 4 e os modos herdados do TMS9918. NTSC, 262 linhas.
export const LINES = 262;

const level = (n) => (n & 3) * 85;
const rgb = (v) => (0xff000000 | (level(v >> 4) << 16) | (level(v >> 2) << 8) | level(v)) >>> 0;
// Paleta fixa usada pelos modos herdados
const TMS_COLORS = Uint32Array.from([0, 0, 8, 12, 16, 48, 1, 60, 2, 3, 5, 15, 4, 51, 21, 63], rgb);

export class VDP {
  constructor() {
    this.vram = new Uint8Array(0x4000);
    this.cram = new Uint8Array(32);
    this.colors = new Uint32Array(32);
    this.reg = new Uint8Array(16);
    this.fb = new Uint32Array(256 * 240);
    this.bgLine = new Uint8Array(256);  // índice de cor
    this.prio = new Uint8Array(256);    // tile à frente dos sprites
    this.used = new Uint8Array(256);    // pixel já ocupado por sprite
    this.reset();
  }

  reset() {
    this.vram.fill(0); this.cram.fill(0); this.colors.fill(0xff000000);
    this.reg.fill(0); this.reg[2] = 0xff; this.reg[5] = 0xff; this.reg[6] = 0xfb; this.reg[10] = 0xff;
    this.fb.fill(0xff000000);
    this.addr = 0; this.code = 0; this.second = false; this.buffer = 0;
    this.status = 0; this.lineIrq = false; this.counter = 0xff;
    this.vscroll = 0; this.line = 0;
  }

  get height() {
    if ((this.reg[0] & 6) !== 6) return 192;
    const m = this.reg[1] & 0x18;
    return m === 0x10 ? 224 : m === 0x08 ? 240 : 192;
  }
  get irq() {
    return ((this.status & 0x80) !== 0 && (this.reg[1] & 0x20) !== 0) || (this.lineIrq && (this.reg[0] & 0x10) !== 0);
  }

  readData() {
    this.second = false;
    const v = this.buffer;
    this.buffer = this.vram[this.addr];
    this.addr = (this.addr + 1) & 0x3fff;
    return v;
  }
  writeData(v) {
    this.second = false;
    if (this.code === 3) {
      this.cram[this.addr & 31] = v;
      this.colors[this.addr & 31] = rgb(v);
    } else this.vram[this.addr] = v;
    this.buffer = v;
    this.addr = (this.addr + 1) & 0x3fff;
  }
  readStatus() {
    this.second = false;
    const v = this.status | 0x1f;
    this.status = 0; this.lineIrq = false;
    return v;
  }
  writeControl(v) {
    if (!this.second) { this.second = true; this.addr = (this.addr & 0x3f00) | v; return; }
    this.second = false;
    this.code = v >> 6;
    this.addr = ((v & 0x3f) << 8) | (this.addr & 0xff);
    if (this.code === 0) { this.buffer = this.vram[this.addr]; this.addr = (this.addr + 1) & 0x3fff; }
    else if (this.code === 2) this.reg[v & 15] = this.addr & 0xff;
  }
  readV() {
    const l = this.line, h = this.height;
    if (h === 192) return l <= 0xda ? l : l - 6;
    if (h === 224) return l <= 0xea ? l : l - 6;
    return l & 0xff;
  }

  // Início de uma linha: desenha e atualiza os contadores de interrupção.
  startLine(line) {
    this.line = line;
    const h = this.height;
    if (line === 0) this.vscroll = this.reg[9];
    if (line < h) this.render(line);
    if (line <= h) {
      if (this.counter === 0) { this.counter = this.reg[10]; this.lineIrq = true; }
      else this.counter--;
    } else this.counter = this.reg[10];
    if (line === h + 1) this.status |= 0x80;
  }

  render(line) {
    const { reg, fb, colors, bgLine } = this;
    const out = line * 256, backdrop = 16 + (reg[7] & 15);
    if (!(reg[0] & 4)) {
      bgLine.fill(reg[7] & 15);
      if (reg[1] & 0x40) this.legacy(line);
      for (let x = 0; x < 256; x++) fb[out + x] = TMS_COLORS[bgLine[x]];
      return;
    }
    if (!(reg[1] & 0x40)) { fb.fill(colors[backdrop], out, out + 256); return; }
    this.background(line);
    this.sprites(line);
    if (reg[0] & 0x20) bgLine.fill(backdrop, 0, 8);
    for (let x = 0; x < 256; x++) fb[out + x] = colors[bgLine[x]];
  }

  // Modos herdados: texto, Graphics I e Graphics II
  legacy(line) {
    const { reg, vram, bgLine, used } = this;
    const row = line >> 3, ty = line & 7, names = (reg[2] & 15) << 10;
    const back = reg[7] & 15;
    if (reg[1] & 0x10) {
      const gen = (reg[4] & 7) << 11, ink = reg[7] >> 4 || back;
      for (let x = 0; x < 240; x++) {
        const p = vram[gen + vram[(names + row * 40 + ((x / 6) | 0)) & 0x3fff] * 8 + ty];
        if ((p << (x % 6)) & 0x80) bgLine[x + 8] = ink;
      }
      return;
    }
    const g2 = reg[0] & 2;
    for (let col = 0; col < 32; col++) {
      const n = vram[names + row * 32 + col];
      let p, c;
      if (g2) {
        const i = ((line >> 6) << 11) | (n << 3) | ty;
        p = vram[((reg[4] & 4) << 11) | (i & (((reg[4] & 3) << 11) | 0x7ff))];
        c = vram[((reg[3] & 0x80) << 6) | (i & (((reg[3] & 0x7f) << 6) | 0x3f))];
      } else {
        p = vram[((reg[4] & 7) << 11) + n * 8 + ty];
        c = vram[((reg[3] << 6) + (n >> 3)) & 0x3fff];
      }
      for (let i = 0; i < 8; i++) bgLine[col * 8 + i] = ((p << i) & 0x80 ? c >> 4 : c & 15) || back;
    }
    const sat = (reg[5] & 0x7f) << 7, gen = (reg[6] & 7) << 11;
    const size = reg[1] & 2 ? 16 : 8, zoom = reg[1] & 1;
    let count = 0;
    used.fill(0);
    for (let a = sat; a < sat + 128; a += 4) {
      let y = vram[a];
      if (y === 208) break;
      y++; if (y > 225) y -= 256;
      if (line < y || line >= y + (size << zoom)) continue;
      if (++count > 4) { this.status |= 0x40; break; }
      const color = vram[a + 3] & 15, sx = vram[a + 1] - (vram[a + 3] & 0x80 ? 32 : 0);
      const t = gen + (size === 16 ? vram[a + 2] & 0xfc : vram[a + 2]) * 8 + ((line - y) >> zoom);
      const bits = (vram[t & 0x3fff] << 8) | (size === 16 ? vram[(t + 16) & 0x3fff] : 0);
      for (let px = 0; px < size << zoom; px++) {
        const x = sx + px;
        if (x < 0 || x > 255 || !((bits << (px >> zoom)) & 0x8000)) continue;
        if (used[x]) this.status |= 0x20;
        else { used[x] = 1; if (color) bgLine[x] = color; }
      }
    }
  }

  background(line) {
    const { reg, vram, bgLine, prio } = this;
    const tall = this.height !== 192, rows = tall ? 256 : 224;
    const base = tall ? ((reg[2] & 0x0c) << 10) | 0x700 : (reg[2] & 0x0e) << 10;
    const hs = (reg[0] & 0x40) && line < 16 ? 0 : reg[8];
    for (let x = 0; x < 256; x++) {
      const sx = (x - hs) & 0xff;
      // A trava vertical vale para as colunas da tela, deslocadas pelo scroll fino.
      const locked = (reg[0] & 0x80) && x >= 192 + (hs & 7);
      const sy = locked ? line : (line + this.vscroll) % rows;
      const e = base + (sy >> 3) * 64 + (sx >> 3) * 2;
      const lo = vram[e & 0x3fff], hi = vram[(e + 1) & 0x3fff];
      const ty = hi & 4 ? 7 - (sy & 7) : sy & 7, bit = hi & 2 ? sx & 7 : 7 - (sx & 7);
      const t = (((hi & 1) << 8) | lo) * 32 + ty * 4;
      const c = ((vram[t] >> bit) & 1) | (((vram[t + 1] >> bit) & 1) << 1)
        | (((vram[t + 2] >> bit) & 1) << 2) | (((vram[t + 3] >> bit) & 1) << 3);
      bgLine[x] = c | (hi & 8 ? 16 : 0);
      prio[x] = hi & 16 && c ? 1 : 0;
    }
  }

  sprites(line) {
    const { reg, vram, bgLine, prio, used } = this;
    const sat = (reg[5] & 0x7e) << 7, zoom = reg[1] & 1, size = reg[1] & 2 ? 16 : 8;
    const tall = size << zoom, stop = this.height === 192, pat = (reg[6] & 4) << 11;
    const shift = reg[0] & 8 ? 8 : 0;
    let count = 0;
    used.fill(0);
    for (let i = 0; i < 64; i++) {
      let y = vram[sat + i];
      if (stop && y === 208) break;
      y++; if (y > 240) y -= 256;
      if (line < y || line >= y + tall) continue;
      if (++count > 8) { this.status |= 0x40; break; }
      const sx = vram[sat + 128 + i * 2] - shift;
      let tile = vram[sat + 129 + i * 2]; if (size === 16) tile &= 0xfe;
      const t = pat + tile * 32 + ((line - y) >> zoom) * 4;
      const p0 = vram[t], p1 = vram[t + 1], p2 = vram[t + 2], p3 = vram[t + 3];
      for (let px = 0, w = 8 << zoom; px < w; px++) {
        const x = sx + px;
        if (x < 0 || x > 255) continue;
        const b = 7 - (px >> zoom);
        const c = ((p0 >> b) & 1) | (((p1 >> b) & 1) << 1) | (((p2 >> b) & 1) << 2) | (((p3 >> b) & 1) << 3);
        if (!c) continue;
        if (used[x]) { this.status |= 0x20; continue; }
        used[x] = 1;
        if (!prio[x]) bgLine[x] = 16 + c;
      }
    }
  }
}
