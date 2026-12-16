// PSG SN76489 integrado ao VDP (3 tons + ruído).
const VOL = Float32Array.from({ length: 16 }, (_, i) => (i === 15 ? 0 : 0.2 * 10 ** (-i / 10)));

export class PSG {
  constructor(clock, rate) {
    this.ticksPerSample = clock / 16 / rate;
    this.buf = new Float32Array(8192);
    this.reset();
  }
  reset() {
    this.tone = [0, 0, 0]; this.noise = 0; this.vol = [15, 15, 15, 15];
    this.cnt = [0, 0, 0, 0]; this.out = [1, 1, 1, 1];
    this.lfsr = 0x8000; this.latch = 0; this.time = 0;
    this.acc = 0; this.n = 0; this.phase = 0; this.len = 0;
    this.lastIn = 0; this.lastOut = 0;
  }
  write(v, now) {
    this.run(now);
    if (v & 0x80) this.latch = (v >> 4) & 7;
    const ch = this.latch >> 1;
    if (this.latch & 1) this.vol[ch] = v & 15;
    else if (ch === 3) { this.noise = v & 7; this.lfsr = 0x8000; }
    else if (v & 0x80) this.tone[ch] = (this.tone[ch] & 0x3f0) | (v & 15);
    else this.tone[ch] = (this.tone[ch] & 15) | ((v & 0x3f) << 4);
  }
  // Avança até o ciclo `now` da CPU.
  run(now) {
    const { tone, cnt, out, vol } = this;
    while (this.time + 16 <= now) {
      this.time += 16;
      let s = 0;
      for (let i = 0; i < 3; i++) {
        if (tone[i] < 2) out[i] = 1;   // nível constante: usado para voz digitalizada
        else if (--cnt[i] <= 0) { cnt[i] = tone[i]; out[i] ^= 1; }
        if (out[i]) s += VOL[vol[i]];
      }
      if (--cnt[3] <= 0) {
        const m = this.noise & 3;
        cnt[3] = m === 3 ? tone[2] || 1 : 16 << m;
        out[3] ^= 1;
        if (out[3]) {
          const l = this.lfsr, fb = this.noise & 4 ? (l ^ (l >> 3)) & 1 : l & 1;
          this.lfsr = (l >> 1) | (fb << 15);
        }
      }
      if (this.lfsr & 1) s += VOL[vol[3]];
      this.acc += s; this.n++;
      if (++this.phase >= this.ticksPerSample) {
        this.phase -= this.ticksPerSample;
        const x = this.acc / this.n; this.acc = 0; this.n = 0;
        this.lastOut = x - this.lastIn + 0.996 * this.lastOut; this.lastIn = x; // remove o nível DC
        if (this.len < this.buf.length) this.buf[this.len++] = this.lastOut;
      }
    }
  }
  take() { const s = this.buf.slice(0, this.len); this.len = 0; return s; }
}
