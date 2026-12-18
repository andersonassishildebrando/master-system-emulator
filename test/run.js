// Roda o emulador sem tela e grava capturas PNG.
// uso: node test/run.js <rom|-> <quadros> <capturas> <pasta> [quadro:botões,...]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { SMS } from '../web/core/sms.js';

const bios = new Uint8Array(fs.readFileSync(new URL('../bios/SMS_us_1.3.sms', import.meta.url)));
const [rom, frames = '600', shots = '', dir = '.', keys = ''] = process.argv.slice(2);

function png(fb, w, h) {
  const chunk = (type, d) => {
    const body = Buffer.concat([Buffer.from(type), d]), o = Buffer.alloc(body.length + 8);
    o.writeUInt32BE(d.length); body.copy(o, 4); o.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return o;
  };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1)), src = Buffer.from(fb.buffer);
  for (let y = 0; y < h; y++) src.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const sms = new SMS({ bios });
sms.insert(rom && rom !== '-' ? new Uint8Array(fs.readFileSync(rom)) : null, null, { sg: /\.sg$/i.test(rom || '') });
const want = new Set(shots.split(',').map(Number));
const press = new Map(keys.split(',').filter(Boolean).map((k) => k.split(':').map(Number)));
let inBios = true, peak = 0;
const t = performance.now();
for (let f = 1; f <= +frames; f++) {
  if (press.has(f)) sms.pad[0] = press.get(f);
  sms.frame();
  for (const x of sms.psg.take()) peak = Math.max(peak, Math.abs(x));
  if (inBios !== sms.inBios) { inBios = sms.inBios; console.log(`quadro ${f}: ${inBios ? 'BIOS' : 'CARTUCHO'}`); }
  if (want.has(f)) fs.writeFileSync(`${dir}/f${f}.png`, png(sms.vdp.fb, 256, 240));
}
console.log({ inBios, pc: sms.cpu.pc.toString(16), picoAudio: peak, fps: Math.round(+frames / (performance.now() - t) * 1000) });
