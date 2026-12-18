// Roda todas as ROMs de uma pasta passando pela BIOS e grava um mosaico das telas.
// uso: node test/batch.js <pasta> <saida.png> [quadros]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SMS } from '../web/core/sms.js';

const bios = new Uint8Array(fs.readFileSync(new URL('../bios/SMS_us_1.3.sms', import.meta.url)));
const [dir, out, frames = '1500'] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => /\.(sms|sg)$/i.test(f)).sort();
const cols = 8, rows = Math.ceil(files.length / cols), W = cols * 256, HH = rows * 192;
const img = new Uint32Array(W * HH);

files.forEach((name, n) => {
  const sms = new SMS({ bios });
  sms.insert(new Uint8Array(fs.readFileSync(path.join(dir, name))), null, { sg: /\.sg$/i.test(name) });
  let handoff = 0, peak = 0, err = '';
  try {
    for (let f = 1; f <= +frames; f++) {
      sms.pad[0] = f > 700 && f % 120 < 8 ? 16 : 0;
      sms.frame();
      for (const x of sms.psg.take()) if (handoff) peak = Math.max(peak, Math.abs(x));
      if (!handoff && !sms.inBios) handoff = f;
    }
  } catch (e) { err = e.message; }
  const ox = (n % cols) * 256, oy = Math.floor(n / cols) * 192;
  for (let y = 0; y < 192; y++) img.set(sms.vdp.fb.subarray(y * 256, y * 256 + 256), (oy + y) * W + ox);
  const nCores = new Set(sms.vdp.fb).size;
  console.log(`${String(n).padStart(2)} ${name.padEnd(30)} entrega=${handoff || 'NAO'} cores=${nCores} audio=${peak.toFixed(2)} ${err}`);
});

const chunk = (type, d) => {
  const body = Buffer.concat([Buffer.from(type), d]), o = Buffer.alloc(body.length + 8);
  o.writeUInt32BE(d.length); body.copy(o, 4); o.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return o;
};
const ih = Buffer.alloc(13); ih.writeUInt32BE(W); ih.writeUInt32BE(HH, 4); ih[8] = 8; ih[9] = 6;
const raw = Buffer.alloc(HH * (W * 4 + 1)), src = Buffer.from(img.buffer);
for (let y = 0; y < HH; y++) src.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
