// Servidor local de teste, com a mesma estrutura de URLs do nginx.
// uso: node test/serve.js [porta] [pasta de ROMs]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = fileURLToPath(new URL('..', import.meta.url));
const port = +(process.argv[2] || 8092), romDir = path.resolve(process.argv[3] || path.join(base, 'roms'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const [root, rel] = url.startsWith('/roms/') ? [romDir, url.slice(6)]
    : url.startsWith('/bios/') ? [path.join(base, 'bios'), url.slice(6)]
    : [path.join(base, 'web'), url === '/' ? 'index.html' : url.slice(1)];
  const file = path.resolve(root, rel);
  if (file !== root && !file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  if (fs.statSync(file).isDirectory()) {
    const list = fs.readdirSync(file, { withFileTypes: true }).map((e) => ({
      name: e.name, type: e.isDirectory() ? 'directory' : 'file', size: e.isFile() ? fs.statSync(path.join(file, e.name)).size : undefined,
    }));
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list));
  } else res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
