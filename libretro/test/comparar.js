// Compara o núcleo libretro com a versão web em todas as ROMs de uma pasta.
// uso: node comparar.js <frontend.exe> <nucleo.dll> <pasta system> <pasta de ROMs> [quadros]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SMS } from '../../web/core/sms.js';

const [exe, core, sys, dir, frames = '2000'] = process.argv.slice(2);
const bios = new Uint8Array(fs.readFileSync(path.join(sys, 'SMS_us_1.3.sms')));
let equal = 0, different = 0, fps = [];
for (const name of fs.readdirSync(dir).filter((n) => /\.(sms|sg)$/i.test(n))) {
  const rom = path.join(dir, name), s = new SMS({ bios, sampleRate: 44100 });
  let hv = 2166136261, ha = 2166136261;
  s.insert(new Uint8Array(fs.readFileSync(rom)), null, { sg: /\.sg$/i.test(name) });
  for (let f = 1; f <= +frames; f++) {
    s.pad[0] = f > 700 && f % 120 < 8 ? 16 : 0;
    s.frame();
    const h = s.vdp.height, fb = s.vdp.fb;
    hv = Math.imul(hv ^ h, 16777619);
    for (let i = 0; i < h * 256; i++) { const c = fb[i]; hv = Math.imul(hv ^ ((c & 255) << 16 | (c & 0xff00) | (c >> 16) & 255), 16777619); }
    for (const x of s.psg.take()) ha = Math.imul(ha ^ (Math.trunc(Math.fround(x * 32767)) & 0xffff), 16777619);
  }
  const hex = (v) => (v >>> 0).toString(16).padStart(8, '0');
  const out = execFileSync(exe, [core, sys, rom, frames]).toString().trim();
  const [cv, ca] = out.split(' ');
  fps.push(+out.split('fps=')[1]);
  const okV = cv === hex(hv), okA = ca === hex(ha);
  if (okV && okA) equal++; else { different++; console.log(`${name}: imagem ${okV ? 'igual' : 'DIFERENTE'}, som ${okA ? 'igual' : 'DIFERENTE'} (${out})`); }
}
console.log(`${equal} iguais, ${different} diferentes, velocidade mínima do núcleo ${Math.min(...fps)} quadros/s`);
