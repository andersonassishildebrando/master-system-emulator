// Lista e carrega as ROMs a partir do índice JSON do servidor (nginx autoindex_format json).
const ROOT = 'roms/';
const encode = (p) => p.split('/').map(encodeURIComponent).join('/');

export async function listRoms(dir = '', depth = 0) {
  const res = await fetch(ROOT + encode(dir), { cache: 'no-store' });
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status} ao listar a pasta de ROMs.`);
  const found = [];
  for (const e of await res.json()) {
    if (e.type === 'directory') { if (depth < 4) found.push(...await listRoms(`${dir}${e.name}/`, depth + 1)); }
    else if (/\.(sms|sg|bin|zip)$/i.test(e.name)) {
      found.push({ path: dir + e.name, folder: dir.slice(0, -1), name: e.name.replace(/\.[^.]+$/, ''), size: e.size });
    }
  }
  return depth ? found : found.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

export async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Não foi possível baixar ${url} (erro ${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function loadRom(path) {
  const data = await fetchBytes(ROOT + encode(path));
  return /\.zip$/i.test(path) ? unzipRom(data) : { data, name: path };
}

// Extrai a primeira ROM de um .zip usando o descompressor do navegador.
async function unzipRom(z) {
  const v = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let end = z.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('O arquivo .zip está corrompido.');
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(z.subarray(p + 46, p + 46 + nameLen));
    if (/\.(sms|sg|bin)$/i.test(name)) {
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const body = z.subarray(start, start + size);
      if (method === 0) return { data: body, name };
      if (method !== 8) throw new Error('O .zip usa uma compressão não suportada.');
      const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return { data: new Uint8Array(await new Response(stream).arrayBuffer()), name };
    }
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  throw new Error('O .zip não contém nenhuma ROM .sms.');
}
