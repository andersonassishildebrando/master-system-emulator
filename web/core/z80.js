// CPU Zilog Z80. Registradores em r[]: B C D E H L F A, IXh IXl, IYh IYl.
const B = 0, C = 1, D = 2, E = 3, H = 4, L = 5, F = 6, A = 7;
const SF = 0x80, ZF = 0x40, YF = 0x20, HF = 0x10, XF = 0x08, PF = 0x04, NF = 0x02, CF = 0x01;
const YX = YF | XF;

const SZ = new Uint8Array(256);   // S, Z, Y, X
const SZP = new Uint8Array(256);  // S, Z, Y, X, paridade
for (let i = 0; i < 256; i++) {
  let p = i ^ (i >> 4); p ^= p >> 2; p ^= p >> 1;
  SZ[i] = (i & (SF | YX)) | (i ? 0 : ZF);
  SZP[i] = SZ[i] | (p & 1 ? 0 : PF);
}

const r8 = [4, 4, 4, 4, 4, 4, 7, 4];
const CYC = new Uint8Array([
  4, 10, 7, 6, 4, 4, 7, 4, 4, 11, 7, 6, 4, 4, 7, 4,
  8, 10, 7, 6, 4, 4, 7, 4, 7, 11, 7, 6, 4, 4, 7, 4,
  7, 10, 16, 6, 4, 4, 7, 4, 7, 11, 16, 6, 4, 4, 7, 4,
  7, 10, 13, 6, 11, 11, 10, 4, 7, 11, 13, 6, 4, 4, 7, 4,
  ...r8, ...r8, ...r8, ...r8, ...r8, ...r8,
  7, 7, 7, 7, 7, 7, 4, 7, ...r8,
  ...r8, ...r8, ...r8, ...r8, ...r8, ...r8, ...r8, ...r8,
  5, 10, 10, 10, 10, 11, 7, 11, 5, 10, 10, 0, 10, 17, 7, 11,
  5, 10, 10, 11, 10, 11, 7, 11, 5, 4, 10, 11, 10, 0, 7, 11,
  5, 10, 10, 19, 10, 11, 7, 11, 5, 4, 10, 4, 10, 0, 7, 11,
  5, 10, 10, 4, 10, 11, 7, 11, 5, 6, 10, 4, 10, 0, 7, 11,
]);

export class Z80 {
  // bus: { read(addr), write(addr, v), in(port), out(port, v) }
  constructor(bus) {
    this.bus = bus;
    this.r = new Uint8Array(12);
    this.alt = new Uint8Array(8);
    this.irqLine = false;
    this.reset();
  }

  reset() {
    this.r.fill(0xff); this.alt.fill(0xff);
    this.pc = 0; this.sp = 0xdff0; this.wz = 0;
    this.i = 0; this.rl = 0; this.rh = 0;
    this.iff1 = this.iff2 = false; this.im = 0;
    this.halted = false; this.eiDelay = false; this.nmiPending = false;
    this.ix = 0;      // deslocamento de H/L: 0 = HL, 4 = IX, 6 = IY
    this.cycles = 0;  // total desde o reset
  }

  nmi() { this.nmiPending = true; }

  // Executa uma instrução (ou aceita uma interrupção) e soma os ciclos.
  step() {
    if (this.nmiPending) {
      this.nmiPending = false; this.halted = false; this.iff1 = false;
      this.rl++; this.push(this.pc); this.pc = this.wz = 0x66; this.cycles += 11;
      return;
    }
    if (this.irqLine && this.iff1 && !this.eiDelay) {
      this.halted = false; this.iff1 = this.iff2 = false; this.rl++;
      this.push(this.pc);
      if (this.im === 2) { this.pc = this.rd16((this.i << 8) | 0xff); this.cycles += 19; }
      else { this.pc = 0x38; this.cycles += 13; }
      this.wz = this.pc;
      return;
    }
    this.eiDelay = false;
    if (this.halted) { this.rl++; this.cycles += 4; return; }
    let op = this.fetch(); this.rl++;
    this.ix = 0;
    while (op === 0xdd || op === 0xfd) {
      this.ix = op === 0xdd ? 4 : 6;
      this.cycles += 4; op = this.fetch(); this.rl++;
    }
    if (op === 0xcb) this.execCB();
    else if (op === 0xed) { this.ix = 0; this.execED(); }
    else this.exec(op);
  }

  fetch() { const v = this.bus.read(this.pc); this.pc = (this.pc + 1) & 0xffff; return v; }
  fetch16() { const l = this.fetch(); return l | (this.fetch() << 8); }
  rd16(a) { return this.bus.read(a) | (this.bus.read((a + 1) & 0xffff) << 8); }
  wr16(a, v) { this.bus.write(a, v & 0xff); this.bus.write((a + 1) & 0xffff, v >> 8); }
  push(v) {
    this.sp = (this.sp - 1) & 0xffff; this.bus.write(this.sp, v >> 8);
    this.sp = (this.sp - 1) & 0xffff; this.bus.write(this.sp, v & 0xff);
  }
  pop() { const v = this.rd16(this.sp); this.sp = (this.sp + 2) & 0xffff; return v; }

  pair(i) { return (this.r[i] << 8) | this.r[i + 1]; }
  setPair(i, v) { this.r[i] = v >> 8; this.r[i + 1] = v; }
  hl() { return this.pair(H + this.ix); }
  // p: 0=BC 1=DE 2=HL/IX/IY 3=SP
  getRP(p) { return p === 3 ? this.sp : p === 2 ? this.hl() : this.pair(p * 2); }
  setRP(p, v) {
    if (p === 3) this.sp = v & 0xffff;
    else this.setPair(p === 2 ? H + this.ix : p * 2, v);
  }
  reg(i) { return i === H || i === L ? i + this.ix : i; }

  // Endereço do operando (HL) / (IX+d)
  ea(extra) {
    if (!this.ix) return this.pair(H);
    const d = (this.fetch() << 24) >> 24;
    this.cycles += extra;
    return (this.wz = (this.hl() + d) & 0xffff);
  }

  cond(y) {
    const f = this.r[F];
    switch (y) {
      case 0: return !(f & ZF); case 1: return !!(f & ZF);
      case 2: return !(f & CF); case 3: return !!(f & CF);
      case 4: return !(f & PF); case 5: return !!(f & PF);
      case 6: return !(f & SF); default: return !!(f & SF);
    }
  }

  alu(y, v) {
    const r = this.r, a = r[A]; let t;
    switch (y) {
      case 0: case 1:
        t = a + v + (y === 1 ? r[F] & CF : 0);
        r[F] = SZ[t & 0xff] | ((a ^ v ^ t) & HF) | (((a ^ ~v) & (a ^ t) & 0x80) >> 5) | (t >> 8);
        r[A] = t; break;
      case 2: case 3: case 7:
        t = a - v - (y === 3 ? r[F] & CF : 0);
        r[F] = SZ[t & 0xff] | ((a ^ v ^ t) & HF) | (((a ^ v) & (a ^ t) & 0x80) >> 5) | NF | ((t >> 8) & CF);
        if (y === 7) r[F] = (r[F] & ~YX) | (v & YX);
        else r[A] = t;
        break;
      case 4: r[A] = a & v; r[F] = SZP[r[A]] | HF; break;
      case 5: r[A] = a ^ v; r[F] = SZP[r[A]]; break;
      case 6: r[A] = a | v; r[F] = SZP[r[A]]; break;
    }
  }
  inc(v) {
    const t = (v + 1) & 0xff;
    this.r[F] = (this.r[F] & CF) | SZ[t] | ((v & 15) === 15 ? HF : 0) | (v === 0x7f ? PF : 0);
    return t;
  }
  dec(v) {
    const t = (v - 1) & 0xff;
    this.r[F] = (this.r[F] & CF) | NF | SZ[t] | ((v & 15) === 0 ? HF : 0) | (v === 0x80 ? PF : 0);
    return t;
  }
  rot(y, v) {
    const c = this.r[F] & CF; let t, o;
    switch (y) {
      case 0: o = v >> 7; t = (v << 1) | o; break;
      case 1: o = v & 1; t = (v >> 1) | (o << 7); break;
      case 2: o = v >> 7; t = (v << 1) | c; break;
      case 3: o = v & 1; t = (v >> 1) | (c << 7); break;
      case 4: o = v >> 7; t = v << 1; break;
      case 5: o = v & 1; t = (v >> 1) | (v & 0x80); break;
      case 6: o = v >> 7; t = (v << 1) | 1; break;
      default: o = v & 1; t = v >> 1;
    }
    t &= 0xff; this.r[F] = SZP[t] | o;
    return t;
  }
  daa() {
    const r = this.r, a = r[A], f = r[F]; let fix = 0, c = f & CF;
    if ((f & HF) || (a & 15) > 9) fix = 6;
    if (c || a > 0x99) { fix |= 0x60; c = CF; }
    const t = (f & NF ? a - fix : a + fix) & 0xff;
    r[F] = SZP[t] | (f & NF) | c | ((a ^ t) & HF);
    r[A] = t;
  }

  exec(op) {
    const r = this.r, bus = this.bus;
    this.cycles += CYC[op];
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;

    if (x === 1) {
      if (op === 0x76) this.halted = true;
      else if (z === 6) r[y] = bus.read(this.ea(8));
      else if (y === 6) bus.write(this.ea(8), r[z]);
      else r[this.reg(y)] = r[this.reg(z)];
      return;
    }
    if (x === 2) { this.alu(y, z === 6 ? bus.read(this.ea(8)) : r[this.reg(z)]); return; }

    if (x === 0) {
      const p = y >> 1;
      switch (z) {
        case 0: {
          if (y === 0) return;
          if (y === 1) {
            const a = r[A], f = r[F];
            r[A] = this.alt[A]; r[F] = this.alt[F]; this.alt[A] = a; this.alt[F] = f;
            return;
          }
          const d = (this.fetch() << 24) >> 24;
          let go = true;
          if (y === 2) go = --r[B] !== 0; else if (y > 3) go = this.cond(y - 4);
          if (go) { this.pc = this.wz = (this.pc + d) & 0xffff; this.cycles += 5; }
          return;
        }
        case 1: {
          if (!(y & 1)) { this.setRP(p, this.fetch16()); return; }
          const a = this.hl(), b = this.getRP(p), t = a + b;
          this.wz = (a + 1) & 0xffff;
          r[F] = (r[F] & (SF | ZF | PF)) | (((a ^ b ^ t) >> 8) & HF) | (t >> 16) | ((t >> 8) & YX);
          this.setRP(2, t & 0xffff);
          return;
        }
        case 2: {
          if (y < 4) {
            const a = this.pair(p * 2);
            if (y & 1) { r[A] = bus.read(a); this.wz = (a + 1) & 0xffff; }
            else { bus.write(a, r[A]); this.wz = (r[A] << 8) | ((a + 1) & 0xff); }
            return;
          }
          const a = this.fetch16(); this.wz = (a + 1) & 0xffff;
          if (y === 4) this.wr16(a, this.hl());
          else if (y === 5) this.setRP(2, this.rd16(a));
          else if (y === 6) { bus.write(a, r[A]); this.wz = (r[A] << 8) | (this.wz & 0xff); }
          else r[A] = bus.read(a);
          return;
        }
        case 3: this.setRP(p, (this.getRP(p) + (y & 1 ? -1 : 1)) & 0xffff); return;
        case 4: case 5:
          if (y === 6) { const a = this.ea(8), v = bus.read(a); bus.write(a, z === 4 ? this.inc(v) : this.dec(v)); }
          else { const i = this.reg(y); r[i] = z === 4 ? this.inc(r[i]) : this.dec(r[i]); }
          return;
        case 6:
          if (y === 6) { const a = this.ea(5); bus.write(a, this.fetch()); }
          else r[this.reg(y)] = this.fetch();
          return;
        default: {
          const a = r[A], f = r[F];
          switch (y) {
            case 0: case 1: case 2: case 3:
              r[A] = this.rot(y, a);
              r[F] = (f & (SF | ZF | PF)) | (r[F] & CF) | (r[A] & YX); return;
            case 4: this.daa(); return;
            case 5: r[A] = ~a; r[F] = (f & (SF | ZF | PF | CF)) | HF | NF | (r[A] & YX); return;
            case 6: r[F] = (f & (SF | ZF | PF)) | CF | (a & YX); return;
            default: r[F] = (f & (SF | ZF | PF)) | (f & CF ? HF : CF) | (a & YX); return;
          }
        }
      }
    }

    // x === 3
    switch (z) {
      case 0: if (this.cond(y)) { this.pc = this.wz = this.pop(); this.cycles += 6; } return;
      case 1:
        if (!(y & 1)) {
          const v = this.pop();
          if (y === 6) { r[A] = v >> 8; r[F] = v; } else this.setRP(y >> 1, v);
        } else if (y === 1) this.pc = this.wz = this.pop();
        else if (y === 3) for (let i = 0; i < 6; i++) { const t = r[i]; r[i] = this.alt[i]; this.alt[i] = t; }
        else if (y === 5) this.pc = this.hl();
        else this.sp = this.hl();
        return;
      case 2: { const a = this.wz = this.fetch16(); if (this.cond(y)) this.pc = a; return; }
      case 3:
        switch (y) {
          case 0: this.pc = this.wz = this.fetch16(); return;
          case 2: { const n = this.fetch(); bus.out(n, r[A]); this.wz = (r[A] << 8) | ((n + 1) & 0xff); return; }
          case 3: { const n = this.fetch(); this.wz = ((r[A] << 8) + n + 1) & 0xffff; r[A] = bus.in(n); return; }
          case 4: { const v = this.rd16(this.sp); this.wr16(this.sp, this.hl()); this.setRP(2, v); this.wz = v; return; }
          case 5: { const h = r[H], l = r[L]; r[H] = r[D]; r[L] = r[E]; r[D] = h; r[E] = l; return; }
          case 6: this.iff1 = this.iff2 = false; return;
          default: this.iff1 = this.iff2 = true; this.eiDelay = true; return;
        }
      case 4: { const a = this.wz = this.fetch16(); if (this.cond(y)) { this.push(this.pc); this.pc = a; this.cycles += 7; } return; }
      case 5: {
        if (!(y & 1)) { this.push(y === 6 ? (r[A] << 8) | r[F] : this.getRP(y >> 1)); return; }
        const a = this.wz = this.fetch16(); this.push(this.pc); this.pc = a;
        return;
      }
      case 6: this.alu(y, this.fetch()); return;
      default: this.push(this.pc); this.pc = this.wz = y * 8;
    }
  }

  execCB() {
    const r = this.r, bus = this.bus;
    const mem = this.ix !== 0;
    let a = 0;
    if (mem) a = this.ea(0);
    const op = this.fetch();
    if (!mem) this.rl++;
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    const isMem = mem || z === 6;
    if (!mem && z === 6) a = this.pair(H);
    const v = isMem ? bus.read(a) : r[z];
    if (x === 1) {
      const t = v & (1 << y);
      r[F] = (r[F] & CF) | HF | (t ? 0 : ZF | PF) | (t & SF) | ((isMem ? this.wz >> 8 : v) & YX);
      this.cycles += mem ? 16 : isMem ? 12 : 8;
      return;
    }
    const n = x === 0 ? this.rot(y, v) : x === 2 ? v & ~(1 << y) : v | (1 << y);
    if (isMem) { bus.write(a, n); if (mem && z !== 6) r[z] = n; }
    else r[z] = n;
    this.cycles += mem ? 19 : isMem ? 15 : 8;
  }

  execED() {
    const r = this.r, bus = this.bus;
    const op = this.fetch(); this.rl++;
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1;
    if (x === 2 && y >= 4 && z < 4) { this.block(y, z); return; }
    if (x !== 1) { this.cycles += 8; return; }
    switch (z) {
      case 0: {
        const v = bus.in(r[C]); this.wz = (this.pair(B) + 1) & 0xffff;
        if (y !== 6) r[y] = v;
        r[F] = (r[F] & CF) | SZP[v]; this.cycles += 12; return;
      }
      case 1: bus.out(r[C], y === 6 ? 0 : r[y]); this.wz = (this.pair(B) + 1) & 0xffff; this.cycles += 12; return;
      case 2: {
        const a = this.pair(H), b = this.getRP(p), c = r[F] & CF, add = y & 1;
        const t = add ? a + b + c : a - b - c, t16 = t & 0xffff;
        const ov = (add ? (a ^ ~b) & (a ^ t) : (a ^ b) & (a ^ t)) & 0x8000;
        this.wz = (a + 1) & 0xffff;
        r[F] = ((t16 >> 8) & (SF | YX)) | (t16 ? 0 : ZF) | (((a ^ b ^ t) >> 8) & HF) | (ov >> 13) | (add ? 0 : NF) | ((t >> 16) & CF);
        this.setPair(H, t16); this.cycles += 15; return;
      }
      case 3: {
        const a = this.fetch16(); this.wz = (a + 1) & 0xffff;
        if (y & 1) this.setRP(p, this.rd16(a)); else this.wr16(a, this.getRP(p));
        this.cycles += 20; return;
      }
      case 4: { const v = r[A]; r[A] = 0; this.alu(2, v); this.cycles += 8; return; }
      case 5: this.pc = this.wz = this.pop(); this.iff1 = this.iff2; this.cycles += 14; return;
      case 6: this.im = [0, 0, 1, 2][y & 3]; this.cycles += 8; return;
      default:
        switch (y) {
          case 0: this.i = r[A]; this.cycles += 9; return;
          case 1: this.rl = r[A]; this.rh = r[A] & 0x80; this.cycles += 9; return;
          case 2: case 3:
            r[A] = y === 2 ? this.i : (this.rl & 0x7f) | this.rh;
            r[F] = (r[F] & CF) | SZ[r[A]] | (this.iff2 ? PF : 0); this.cycles += 9; return;
          case 4: case 5: {
            const a = this.pair(H), v = bus.read(a), acc = r[A];
            if (y === 4) { bus.write(a, (v >> 4) | ((acc & 15) << 4)); r[A] = (acc & 0xf0) | (v & 15); }
            else { bus.write(a, ((v << 4) & 0xff) | (acc & 15)); r[A] = (acc & 0xf0) | (v >> 4); }
            this.wz = (a + 1) & 0xffff;
            r[F] = (r[F] & CF) | SZP[r[A]]; this.cycles += 18; return;
          }
          default: this.cycles += 8;
        }
    }
  }

  // LDI/CPI/INI/OUTI e variantes com decremento e repetição
  block(y, z) {
    const r = this.r, bus = this.bus;
    const dir = y & 1 ? -1 : 1, hl = this.pair(H);
    let again = false;
    this.cycles += 16;
    if (z === 0) {
      const de = this.pair(D), v = bus.read(hl), bc = (this.pair(B) - 1) & 0xffff;
      bus.write(de, v);
      this.setPair(D, (de + dir) & 0xffff); this.setPair(B, bc);
      const n = (v + r[A]) & 0xff;
      r[F] = (r[F] & (SF | ZF | CF)) | (bc ? PF : 0) | (n & XF) | ((n << 4) & YF);
      again = bc !== 0;
    } else if (z === 1) {
      const v = bus.read(hl), bc = (this.pair(B) - 1) & 0xffff, t = (r[A] - v) & 0xff;
      const hf = (r[A] ^ v ^ t) & HF, n = (t - (hf ? 1 : 0)) & 0xff;
      this.setPair(B, bc); this.wz = (this.wz + dir) & 0xffff;
      r[F] = (r[F] & CF) | NF | (t & SF) | (t ? 0 : ZF) | hf | (bc ? PF : 0) | (n & XF) | ((n << 4) & YF);
      again = bc !== 0 && t !== 0;
    } else {
      let v, k;
      if (z === 2) {
        v = bus.in(r[C]); this.wz = (this.pair(B) + dir) & 0xffff;
        bus.write(hl, v); r[B]--; k = v + ((r[C] + dir) & 0xff);
      } else {
        v = bus.read(hl); r[B]--; this.wz = (this.pair(B) + dir) & 0xffff;
        bus.out(r[C], v); k = v + ((hl + dir) & 0xff);
      }
      r[F] = SZ[r[B]] | ((v >> 6) & NF) | (k > 255 ? HF | CF : 0) | (SZP[(k & 7) ^ r[B]] & PF);
      again = r[B] !== 0;
    }
    this.setPair(H, (hl + dir) & 0xffff);
    if (again && y >= 6) {
      this.pc = (this.pc - 2) & 0xffff;
      if (z < 2) this.wz = (this.pc + 1) & 0xffff;
      this.cycles += 5;
    }
  }
}
