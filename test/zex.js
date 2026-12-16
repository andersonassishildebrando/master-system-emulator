// Roda o teste de instruções Z80 (zexdoc/zexall, formato CP/M) no núcleo.
import fs from 'node:fs';
import { Z80 } from '../web/core/z80.js';

const mem = new Uint8Array(65536);
mem.set(fs.readFileSync(process.argv[2]), 0x100);
mem[5] = 0xc9; mem[6] = 0x00; mem[7] = 0xf0;
const cpu = new Z80({ read: (a) => mem[a], write: (a, v) => { mem[a] = v; }, in: () => 0xff, out: () => {} });
cpu.pc = 0x100; cpu.sp = 0xf000;
while (cpu.pc !== 0) {
  if (cpu.pc === 5) {
    const fn = cpu.r[1];
    if (fn === 2) process.stdout.write(String.fromCharCode(cpu.r[3]));
    else if (fn === 9) for (let a = cpu.pair(2); mem[a] !== 0x24; a++) process.stdout.write(String.fromCharCode(mem[a]));
  }
  cpu.step();
}
console.log();
