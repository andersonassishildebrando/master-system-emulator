// CPU Zilog Z80
#include <string.h>
#include "sms.h"

enum { B, C, D, E, H, L, F, A };
enum { SF = 0x80, ZF = 0x40, YF = 0x20, HF = 0x10, XF = 0x08, PF = 0x04, NF = 0x02, CF = 0x01, YX = YF | XF };

static uint8_t SZ[256], SZP[256];

#define R8 4, 4, 4, 4, 4, 4, 7, 4
static const uint8_t CYC[256] = {
  4, 10, 7, 6, 4, 4, 7, 4, 4, 11, 7, 6, 4, 4, 7, 4,
  8, 10, 7, 6, 4, 4, 7, 4, 7, 11, 7, 6, 4, 4, 7, 4,
  7, 10, 16, 6, 4, 4, 7, 4, 7, 11, 16, 6, 4, 4, 7, 4,
  7, 10, 13, 6, 11, 11, 10, 4, 7, 11, 13, 6, 4, 4, 7, 4,
  R8, R8, R8, R8, R8, R8,
  7, 7, 7, 7, 7, 7, 4, 7, R8,
  R8, R8, R8, R8, R8, R8, R8, R8,
  5, 10, 10, 10, 10, 11, 7, 11, 5, 10, 10, 0, 10, 17, 7, 11,
  5, 10, 10, 11, 10, 11, 7, 11, 5, 4, 10, 11, 10, 0, 7, 11,
  5, 10, 10, 19, 10, 11, 7, 11, 5, 4, 10, 4, 10, 0, 7, 11,
  5, 10, 10, 4, 10, 11, 7, 11, 5, 6, 10, 4, 10, 0, 7, 11,
};

#define cpu (sms.cpu)
#define r (cpu.r)

void z80_init(void) {
  for (int i = 0; i < 256; i++) {
    int p = i ^ (i >> 4); p ^= p >> 2; p ^= p >> 1;
    SZ[i] = (i & (SF | YX)) | (i ? 0 : ZF);
    SZP[i] = SZ[i] | (p & 1 ? 0 : PF);
  }
}

void z80_reset(void) {
  memset(&cpu, 0, sizeof cpu);
  memset(r, 0xff, sizeof r);
  memset(cpu.alt, 0xff, sizeof cpu.alt);
  cpu.sp = 0xdff0;
}

static int fetch(void) { int v = bus_read(cpu.pc); cpu.pc = (cpu.pc + 1) & 0xffff; return v; }
static int fetch16(void) { int l = fetch(); return l | (fetch() << 8); }
static int rd16(int a) { int l = bus_read(a); return l | (bus_read((a + 1) & 0xffff) << 8); }
static void wr16(int a, int v) { bus_write(a, v & 0xff); bus_write((a + 1) & 0xffff, v >> 8); }
static void push(int v) {
  cpu.sp = (cpu.sp - 1) & 0xffff; bus_write(cpu.sp, v >> 8);
  cpu.sp = (cpu.sp - 1) & 0xffff; bus_write(cpu.sp, v & 0xff);
}
static int pop(void) { int v = rd16(cpu.sp); cpu.sp = (cpu.sp + 2) & 0xffff; return v; }

static int pair(int i) { return (r[i] << 8) | r[i + 1]; }
static void set_pair(int i, int v) { r[i] = v >> 8; r[i + 1] = v; }
static int hl(void) { return pair(H + cpu.ix); }
// p: 0=BC 1=DE 2=HL/IX/IY 3=SP
static int get_rp(int p) { return p == 3 ? cpu.sp : p == 2 ? hl() : pair(p * 2); }
static void set_rp(int p, int v) {
  if (p == 3) cpu.sp = v & 0xffff;
  else set_pair(p == 2 ? H + cpu.ix : p * 2, v);
}
static int reg(int i) { return i == H || i == L ? i + cpu.ix : i; }

// Endereço do operando (HL) / (IX+d)
static int ea(int extra) {
  if (!cpu.ix) return pair(H);
  int d = (int8_t)fetch();
  cpu.cycles += extra;
  return cpu.wz = (hl() + d) & 0xffff;
}

static bool cond(int y) {
  static const uint8_t mask[4] = { ZF, CF, PF, SF };
  return ((r[F] & mask[y >> 1]) != 0) == (y & 1);
}

static void alu(int y, int v) {
  int a = r[A], t;
  switch (y) {
    case 0: case 1:
      t = a + v + (y == 1 ? r[F] & CF : 0);
      r[F] = SZ[t & 0xff] | ((a ^ v ^ t) & HF) | (((a ^ ~v) & (a ^ t) & 0x80) >> 5) | (t >> 8);
      r[A] = t; break;
    case 2: case 3: case 7:
      t = a - v - (y == 3 ? r[F] & CF : 0);
      r[F] = SZ[t & 0xff] | ((a ^ v ^ t) & HF) | (((a ^ v) & (a ^ t) & 0x80) >> 5) | NF | ((t >> 8) & CF);
      if (y == 7) r[F] = (r[F] & ~YX) | (v & YX);
      else r[A] = t;
      break;
    case 4: r[A] = a & v; r[F] = SZP[r[A]] | HF; break;
    case 5: r[A] = a ^ v; r[F] = SZP[r[A]]; break;
    case 6: r[A] = a | v; r[F] = SZP[r[A]]; break;
  }
}
static int inc(int v) {
  int t = (v + 1) & 0xff;
  r[F] = (r[F] & CF) | SZ[t] | ((v & 15) == 15 ? HF : 0) | (v == 0x7f ? PF : 0);
  return t;
}
static int dec(int v) {
  int t = (v - 1) & 0xff;
  r[F] = (r[F] & CF) | NF | SZ[t] | ((v & 15) == 0 ? HF : 0) | (v == 0x80 ? PF : 0);
  return t;
}
static int rot(int y, int v) {
  int c = r[F] & CF, t, o = y & 1 ? v & 1 : v >> 7;
  switch (y) {
    case 0: t = (v << 1) | o; break;
    case 1: t = (v >> 1) | (o << 7); break;
    case 2: t = (v << 1) | c; break;
    case 3: t = (v >> 1) | (c << 7); break;
    case 4: t = v << 1; break;
    case 5: t = (v >> 1) | (v & 0x80); break;
    case 6: t = (v << 1) | 1; break;
    default: t = v >> 1;
  }
  t &= 0xff; r[F] = SZP[t] | o;
  return t;
}
static void daa(void) {
  int a = r[A], f = r[F], fix = 0, c = f & CF;
  if ((f & HF) || (a & 15) > 9) fix = 6;
  if (c || a > 0x99) { fix |= 0x60; c = CF; }
  int t = (f & NF ? a - fix : a + fix) & 0xff;
  r[F] = SZP[t] | (f & NF) | c | ((a ^ t) & HF);
  r[A] = t;
}
static void swap_alt(int from, int to) {
  for (int i = from; i < to; i++) { uint8_t t = r[i]; r[i] = cpu.alt[i]; cpu.alt[i] = t; }
}

static void exec_low(int y, int z) {
  int p = y >> 1;
  switch (z) {
    case 0: {
      if (y == 0) return;
      if (y == 1) { swap_alt(F, A + 1); return; }
      int d = (int8_t)fetch();
      bool go = true;
      if (y == 2) go = --r[B] != 0; else if (y > 3) go = cond(y - 4);
      if (go) { cpu.pc = cpu.wz = (cpu.pc + d) & 0xffff; cpu.cycles += 5; }
      return;
    }
    case 1: {
      if (!(y & 1)) { set_rp(p, fetch16()); return; }
      int a = hl(), b = get_rp(p), t = a + b;
      cpu.wz = (a + 1) & 0xffff;
      r[F] = (r[F] & (SF | ZF | PF)) | (((a ^ b ^ t) >> 8) & HF) | (t >> 16) | ((t >> 8) & YX);
      set_rp(2, t & 0xffff);
      return;
    }
    case 2: {
      if (y < 4) {
        int a = pair(p * 2);
        if (y & 1) { r[A] = bus_read(a); cpu.wz = (a + 1) & 0xffff; }
        else { bus_write(a, r[A]); cpu.wz = (r[A] << 8) | ((a + 1) & 0xff); }
        return;
      }
      int a = fetch16(); cpu.wz = (a + 1) & 0xffff;
      if (y == 4) wr16(a, hl());
      else if (y == 5) set_rp(2, rd16(a));
      else if (y == 6) { bus_write(a, r[A]); cpu.wz = (r[A] << 8) | (cpu.wz & 0xff); }
      else r[A] = bus_read(a);
      return;
    }
    case 3: set_rp(p, (get_rp(p) + (y & 1 ? -1 : 1)) & 0xffff); return;
    case 4: case 5:
      if (y == 6) { int a = ea(8), v = bus_read(a); bus_write(a, z == 4 ? inc(v) : dec(v)); }
      else { int i = reg(y); r[i] = z == 4 ? inc(r[i]) : dec(r[i]); }
      return;
    case 6:
      if (y == 6) { int a = ea(5); bus_write(a, fetch()); }
      else { int v = fetch(); r[reg(y)] = v; }
      return;
    default: {
      int a = r[A], f = r[F];
      switch (y) {
        case 0: case 1: case 2: case 3:
          r[A] = rot(y, a);
          r[F] = (f & (SF | ZF | PF)) | (r[F] & CF) | (r[A] & YX); return;
        case 4: daa(); return;
        case 5: r[A] = ~a; r[F] = (f & (SF | ZF | PF | CF)) | HF | NF | (r[A] & YX); return;
        case 6: r[F] = (f & (SF | ZF | PF)) | CF | (a & YX); return;
        default: r[F] = (f & (SF | ZF | PF)) | (f & CF ? HF : CF) | (a & YX); return;
      }
    }
  }
}

static void exec(int op) {
  cpu.cycles += CYC[op];
  int x = op >> 6, y = (op >> 3) & 7, z = op & 7;
  if (x == 0) { exec_low(y, z); return; }
  if (x == 1) {
    if (op == 0x76) cpu.halted = true;
    else if (z == 6) { int v = bus_read(ea(8)); r[y] = v; }
    else if (y == 6) { int a = ea(8); bus_write(a, r[z]); }
    else r[reg(y)] = r[reg(z)];
    return;
  }
  if (x == 2) { alu(y, z == 6 ? bus_read(ea(8)) : r[reg(z)]); return; }

  switch (z) {
    case 0: if (cond(y)) { cpu.pc = cpu.wz = pop(); cpu.cycles += 6; } return;
    case 1:
      if (!(y & 1)) {
        int v = pop();
        if (y == 6) { r[A] = v >> 8; r[F] = v; } else set_rp(y >> 1, v);
      } else if (y == 1) cpu.pc = cpu.wz = pop();
      else if (y == 3) swap_alt(B, L + 1);
      else if (y == 5) cpu.pc = hl();
      else cpu.sp = hl();
      return;
    case 2: { int a = cpu.wz = fetch16(); if (cond(y)) cpu.pc = a; return; }
    case 3:
      switch (y) {
        case 0: cpu.pc = cpu.wz = fetch16(); return;
        case 2: { int n = fetch(); bus_out(n, r[A]); cpu.wz = (r[A] << 8) | ((n + 1) & 0xff); return; }
        case 3: { int n = fetch(); cpu.wz = ((r[A] << 8) + n + 1) & 0xffff; r[A] = bus_in(n); return; }
        case 4: { int v = rd16(cpu.sp); wr16(cpu.sp, hl()); set_rp(2, v); cpu.wz = v; return; }
        case 5: { int t = pair(H); set_pair(H, pair(D)); set_pair(D, t); return; }
        case 6: cpu.iff1 = cpu.iff2 = false; return;
        default: cpu.iff1 = cpu.iff2 = cpu.ei_delay = true; return;
      }
    case 4: { int a = cpu.wz = fetch16(); if (cond(y)) { push(cpu.pc); cpu.pc = a; cpu.cycles += 7; } return; }
    case 5: {
      if (!(y & 1)) { push(y == 6 ? (r[A] << 8) | r[F] : get_rp(y >> 1)); return; }
      int a = cpu.wz = fetch16(); push(cpu.pc); cpu.pc = a;
      return;
    }
    case 6: alu(y, fetch()); return;
    default: push(cpu.pc); cpu.pc = cpu.wz = y * 8;
  }
}

static void exec_cb(void) {
  bool mem = cpu.ix != 0;
  int a = 0;
  if (mem) a = ea(0);
  int op = fetch();
  if (!mem) cpu.rl++;
  int x = op >> 6, y = (op >> 3) & 7, z = op & 7;
  bool is_mem = mem || z == 6;
  if (!mem && z == 6) a = pair(H);
  int v = is_mem ? bus_read(a) : r[z];
  if (x == 1) {
    int t = v & (1 << y);
    r[F] = (r[F] & CF) | HF | (t ? 0 : ZF | PF) | (t & SF) | ((is_mem ? cpu.wz >> 8 : v) & YX);
    cpu.cycles += mem ? 16 : is_mem ? 12 : 8;
    return;
  }
  int n = x == 0 ? rot(y, v) : x == 2 ? v & ~(1 << y) : v | (1 << y);
  if (is_mem) { bus_write(a, n); if (mem && z != 6) r[z] = n; }
  else r[z] = n;
  cpu.cycles += mem ? 19 : is_mem ? 15 : 8;
}

// LDI/CPI/INI/OUTI e variantes com decremento e repetição
static void block(int y, int z) {
  int dir = y & 1 ? -1 : 1, src = pair(H);
  bool again;
  cpu.cycles += 16;
  if (z == 0) {
    int de = pair(D), v = bus_read(src), bc = (pair(B) - 1) & 0xffff;
    bus_write(de, v);
    set_pair(D, (de + dir) & 0xffff); set_pair(B, bc);
    int n = (v + r[A]) & 0xff;
    r[F] = (r[F] & (SF | ZF | CF)) | (bc ? PF : 0) | (n & XF) | ((n << 4) & YF);
    again = bc != 0;
  } else if (z == 1) {
    int v = bus_read(src), bc = (pair(B) - 1) & 0xffff, t = (r[A] - v) & 0xff;
    int hf = (r[A] ^ v ^ t) & HF, n = (t - (hf ? 1 : 0)) & 0xff;
    set_pair(B, bc); cpu.wz = (cpu.wz + dir) & 0xffff;
    r[F] = (r[F] & CF) | NF | (t & SF) | (t ? 0 : ZF) | hf | (bc ? PF : 0) | (n & XF) | ((n << 4) & YF);
    again = bc != 0 && t != 0;
  } else {
    int v, k;
    if (z == 2) {
      v = bus_in(r[C]); cpu.wz = (pair(B) + dir) & 0xffff;
      bus_write(src, v); r[B]--; k = v + ((r[C] + dir) & 0xff);
    } else {
      v = bus_read(src); r[B]--; cpu.wz = (pair(B) + dir) & 0xffff;
      bus_out(r[C], v); k = v + ((src + dir) & 0xff);
    }
    r[F] = SZ[r[B]] | ((v >> 6) & NF) | (k > 255 ? HF | CF : 0) | (SZP[(k & 7) ^ r[B]] & PF);
    again = r[B] != 0;
  }
  set_pair(H, (src + dir) & 0xffff);
  if (again && y >= 6) {
    cpu.pc = (cpu.pc - 2) & 0xffff;
    if (z < 2) cpu.wz = (cpu.pc + 1) & 0xffff;
    cpu.cycles += 5;
  }
}

static void exec_ed(void) {
  static const uint8_t modes[4] = { 0, 0, 1, 2 };
  int op = fetch(); cpu.rl++;
  int x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1;
  if (x == 2 && y >= 4 && z < 4) { block(y, z); return; }
  if (x != 1) { cpu.cycles += 8; return; }
  switch (z) {
    case 0: {
      int v = bus_in(r[C]); cpu.wz = (pair(B) + 1) & 0xffff;
      if (y != 6) r[y] = v;
      r[F] = (r[F] & CF) | SZP[v]; cpu.cycles += 12; return;
    }
    case 1: bus_out(r[C], y == 6 ? 0 : r[y]); cpu.wz = (pair(B) + 1) & 0xffff; cpu.cycles += 12; return;
    case 2: {
      int a = pair(H), b = get_rp(p), c = r[F] & CF, add = y & 1;
      int t = add ? a + b + c : a - b - c, t16 = t & 0xffff;
      int ov = (add ? (a ^ ~b) & (a ^ t) : (a ^ b) & (a ^ t)) & 0x8000;
      cpu.wz = (a + 1) & 0xffff;
      r[F] = ((t16 >> 8) & (SF | YX)) | (t16 ? 0 : ZF) | (((a ^ b ^ t) >> 8) & HF) | (ov >> 13) | (add ? 0 : NF) | ((t >> 16) & CF);
      set_pair(H, t16); cpu.cycles += 15; return;
    }
    case 3: {
      int a = fetch16(); cpu.wz = (a + 1) & 0xffff;
      if (y & 1) set_rp(p, rd16(a)); else wr16(a, get_rp(p));
      cpu.cycles += 20; return;
    }
    case 4: { int v = r[A]; r[A] = 0; alu(2, v); cpu.cycles += 8; return; }
    case 5: cpu.pc = cpu.wz = pop(); cpu.iff1 = cpu.iff2; cpu.cycles += 14; return;
    case 6: cpu.im = modes[y & 3]; cpu.cycles += 8; return;
    default:
      switch (y) {
        case 0: cpu.i = r[A]; cpu.cycles += 9; return;
        case 1: cpu.rl = r[A]; cpu.rh = r[A] & 0x80; cpu.cycles += 9; return;
        case 2: case 3:
          r[A] = y == 2 ? cpu.i : (cpu.rl & 0x7f) | cpu.rh;
          r[F] = (r[F] & CF) | SZ[r[A]] | (cpu.iff2 ? PF : 0); cpu.cycles += 9; return;
        case 4: case 5: {
          int a = pair(H), v = bus_read(a), acc = r[A];
          if (y == 4) { bus_write(a, (v >> 4) | ((acc & 15) << 4)); r[A] = (acc & 0xf0) | (v & 15); }
          else { bus_write(a, ((v << 4) & 0xff) | (acc & 15)); r[A] = (acc & 0xf0) | (v >> 4); }
          cpu.wz = (a + 1) & 0xffff;
          r[F] = (r[F] & CF) | SZP[r[A]]; cpu.cycles += 18; return;
        }
        default: cpu.cycles += 8;
      }
  }
}

// Executa uma instrução (ou aceita uma interrupção) e soma os ciclos.
void z80_step(void) {
  if (cpu.nmi_pending) {
    cpu.nmi_pending = cpu.halted = cpu.iff1 = false;
    cpu.rl = (cpu.rl + 1) & 0x7f; push(cpu.pc); cpu.pc = cpu.wz = 0x66; cpu.cycles += 11;
    return;
  }
  if (cpu.irq_line && cpu.iff1 && !cpu.ei_delay) {
    cpu.halted = cpu.iff1 = cpu.iff2 = false; cpu.rl = (cpu.rl + 1) & 0x7f;
    push(cpu.pc);
    if (cpu.im == 2) { cpu.pc = rd16((cpu.i << 8) | 0xff); cpu.cycles += 19; }
    else { cpu.pc = 0x38; cpu.cycles += 13; }
    cpu.wz = cpu.pc;
    return;
  }
  cpu.ei_delay = false;
  cpu.rl = (cpu.rl + 1) & 0x7f;
  if (cpu.halted) { cpu.cycles += 4; return; }
  int op = fetch();
  cpu.ix = 0;
  while (op == 0xdd || op == 0xfd) {
    cpu.ix = op == 0xdd ? 4 : 6;
    cpu.cycles += 4; op = fetch(); cpu.rl++;
  }
  if (op == 0xcb) exec_cb();
  else if (op == 0xed) { cpu.ix = 0; exec_ed(); }
  else exec(op);
}
