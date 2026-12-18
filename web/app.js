import { SMS, BTN, FPS } from './core/sms.js';
import { listRoms, loadRom, fetchBytes } from './library.js';

const $ = (id) => document.getElementById(id);
const BIOS_URL = 'bios/SMS_us_1.3.sms';
const canvas = $('screen'), ctx = canvas.getContext('2d');
let roms = [], current = null, sms = null, biosData = null, loading = 0;

// ---------- Som ----------
let audio = null;
async function startAudio() {
  if (!audio) {
    const ac = new AudioContext({ latencyHint: 'interactive' });
    audio = { ac, node: null, gain: ac.createGain(), fill: 0 };
    audio.gain.connect(ac.destination);
    setVolume();
    if (ac.audioWorklet) {
      // Baixado com fetch porque o pedido direto do worklet pode ir sem a senha do site.
      const code = new Blob([await fetchBytes('audio-worklet.js')], { type: 'text/javascript' });
      const url = URL.createObjectURL(code);
      await ac.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      audio.node = new AudioWorkletNode(ac, 'player', { numberOfInputs: 0, outputChannelCount: [1] });
      audio.node.port.onmessage = (e) => { audio.fill = e.data; };
      audio.node.connect(audio.gain);
    }
  }
  audio.ac.resume();
}
function setVolume() { if (audio) audio.gain.gain.value = ($('volume').value / 100) ** 2; }
$('volume').value = localStorage.getItem('sms:volume') ?? 70;
$('volume').oninput = () => { localStorage.setItem('sms:volume', $('volume').value); setVolume(); };

function sendAudio() {
  const samples = sms.psg.take();
  if (!audio?.node) return;
  const rate = audio.ac.sampleRate, target = rate * 0.05;
  if (audio.fill < rate * 0.15) audio.node.port.postMessage(samples, [samples.buffer]);
  // Pequeno ajuste de velocidade para o som não atrasar nem faltar.
  const drift = Math.max(-1, Math.min(1, (audio.fill - target) / target));
  sms.psg.ticksPerSample = (3579545 / 16 / rate) * (1 + drift * 0.005);
}

// ---------- Biblioteca ----------
async function refresh() {
  $('count').textContent = 'Lendo a pasta do servidor…';
  try { roms = await listRoms(); draw(); }
  catch (e) { roms = []; draw(); $('count').textContent = e.message; }
}
// Pastas abertas na lista (sobrevive aos redesenhos); a busca abre todas as pastas com resultado.
const openFolders = new Set();
function draw() {
  const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const q = fold($('search').value.trim());
  const shown = roms.filter((r) => fold(r.path).includes(q));
  $('count').textContent = roms.length === 0 ? 'Nenhuma ROM na pasta do servidor ainda.'
    : q ? `${shown.length} de ${roms.length} jogos` : `${roms.length} ${roms.length === 1 ? 'jogo' : 'jogos'}`;

  const groups = new Map();
  for (const r of shown) (groups.get(r.folder) ?? groups.set(r.folder, []).get(r.folder)).push(r);
  const folders = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

  const romItem = (r) => {
    const li = document.createElement('li'), b = document.createElement('button'), s = document.createElement('small');
    b.textContent = r.name;
    s.textContent = `${Math.max(1, Math.round(r.size / 1024))} KB`;
    b.setAttribute('aria-current', current?.path === r.path);
    b.append(s); b.onclick = () => play(r);
    li.append(b); return li;
  };

  $('roms').replaceChildren(...folders.map((folder) => {
    const list = groups.get(folder);
    if (!folder) { // ROMs soltas na raiz de roms/ ficam sem pasta
      const ul = document.createElement('ul'); ul.className = 'root';
      ul.append(...list.map(romItem)); const li = document.createElement('li'); li.append(ul); return li;
    }
    const li = document.createElement('li'), d = document.createElement('details');
    const sum = document.createElement('summary'), n = document.createElement('span');
    sum.textContent = folder.split('/').join(' › ');
    n.textContent = list.length; n.className = 'n'; sum.append(n);
    d.open = !!q || openFolders.has(folder) || list.some((r) => r.path === current?.path);
    d.ontoggle = () => { if (q) return; d.open ? openFolders.add(folder) : openFolders.delete(folder); };
    const ul = document.createElement('ul'); ul.append(...list.map(romItem));
    d.append(sum, ul); li.append(d); return li;
  }));
}
$('search').oninput = draw;
$('refresh').onclick = refresh;

// ---------- Progresso salvo na bateria do cartucho ----------
const saveKey = (r) => `sms:save:${r.path}`;
function storeSave() {
  if (!sms?.saveDirty || !current) return;
  let s = ''; for (const b of sms.cartRam) s += String.fromCharCode(b);
  try { localStorage.setItem(saveKey(current), btoa(s)); sms.saveDirty = false; }
  catch { /* armazenamento cheio: tenta de novo no próximo ciclo */ }
}
function readSave(r) {
  const s = localStorage.getItem(saveKey(r));
  return s ? Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) : null;
}
setInterval(storeSave, 2000);
addEventListener('pagehide', storeSave);

// ---------- Ligar ----------
function message(text) { $('message').hidden = !text; $('message').firstElementChild.textContent = text || ''; }

async function play(rom) {
  const ticket = ++loading;
  storeSave();
  const audioReady = startAudio().catch(() => {});  // precisa começar dentro do clique
  message('Carregando…');
  try {
    const { data, name } = await loadRom(rom.path);
    biosData ??= await fetchBytes(BIOS_URL);
    await Promise.race([audioReady, new Promise((r) => setTimeout(r, 3000))]); // sem som, o jogo abre mesmo assim
    if (ticket !== loading) return;
    const next = new SMS({ bios: biosData, sampleRate: audio.ac.sampleRate });
    next.insert(data, readSave(rom), { sg: /\.sg$/i.test(name) });
    sms = next; current = rom;
    $('title').textContent = rom.name;
    for (const id of ['pause', 'power', 'full']) $(id).disabled = false;
    audio.node?.port.postMessage('clear');
    document.activeElement?.blur();
    message(''); draw();
    if (matchMedia('(max-width: 800px)').matches) scrollTo({ top: 0 });
  } catch (e) { if (ticket === loading) { sms = null; message(e.message); } }
}
const act = (id, fn) => { $(id).onclick = (e) => { fn(); e.currentTarget.blur(); }; };
act('power', () => sms?.powerOn());
act('skip', () => sms?.powerOn({ skipBios: true }));
act('pause', () => sms?.pause());
// Formato da imagem: 16:9 (esticada) ou 4:3 (original). A escolha fica salva no navegador.
function setWide(on) {
  document.body.classList.toggle('wide', on);
  $('wide').setAttribute('aria-pressed', on);
  $('wide').firstElementChild.textContent = on ? '16:9' : '4:3';
  localStorage.setItem('sms:wide', on ? '1' : '0');
}
setWide(localStorage.getItem('sms:wide') !== '0');
act('wide', () => setWide(!document.body.classList.contains('wide')));
act('full', () => (document.fullscreenElement ? document.exitFullscreen() : $('stage').requestFullscreen?.()));

// ---------- Controles ----------
const KEYS = {
  ArrowUp: BTN.UP, ArrowDown: BTN.DOWN, ArrowLeft: BTN.LEFT, ArrowRight: BTN.RIGHT,
  KeyZ: BTN.B1, KeyX: BTN.B2,
};
let keyPad = 0, touchPad = 0, padStart = false;
const typing = (e) => e.target.matches?.('input[type=search], input[type=range]');
addEventListener('keydown', (e) => {
  if (!sms || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (KEYS[e.code]) { keyPad |= KEYS[e.code]; e.preventDefault(); }
  else if (e.code === 'Enter' && !e.target.closest('button')) { if (!e.repeat) sms.pause(); e.preventDefault(); }
});
addEventListener('keyup', (e) => { if (KEYS[e.code]) keyPad &= ~KEYS[e.code]; });
addEventListener('blur', () => { keyPad = 0; });

function readGamepads() {
  const pads = [0, 0]; let n = 0, start = false;
  for (const g of navigator.getGamepads?.() ?? []) {
    if (!g?.connected || n > 1) continue;
    const on = (i) => g.buttons[i]?.pressed, [x = 0, y = 0] = g.axes;
    pads[n++] = (on(12) || y < -0.5 ? BTN.UP : 0) | (on(13) || y > 0.5 ? BTN.DOWN : 0)
      | (on(14) || x < -0.5 ? BTN.LEFT : 0) | (on(15) || x > 0.5 ? BTN.RIGHT : 0)
      | (on(0) || on(2) ? BTN.B1 : 0) | (on(1) || on(3) ? BTN.B2 : 0);
    start ||= on(9);
  }
  if (start && !padStart) sms.pause();
  padStart = start;
  return pads;
}

const touches = new Map();
function touchUpdate() {
  touchPad = 0; for (const b of touches.values()) touchPad |= b;
  for (const s of $('buttons').children) s.classList.toggle('on', !!(touchPad & s.dataset.btn));
}
function dpadBits(e) {
  const r = $('dpad').getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5, d = 0.14;
  return (y < -d ? BTN.UP : 0) | (y > d ? BTN.DOWN : 0) | (x < -d ? BTN.LEFT : 0) | (x > d ? BTN.RIGHT : 0);
}
$('touch').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.target === $('dpad')) { $('dpad').setPointerCapture(e.pointerId); touches.set(e.pointerId, dpadBits(e)); }
  else if (e.target.dataset.btn) touches.set(e.pointerId, +e.target.dataset.btn);
  touchUpdate();
});
$('dpad').addEventListener('pointermove', (e) => { if (touches.has(e.pointerId)) { touches.set(e.pointerId, dpadBits(e)); touchUpdate(); } });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (touches.delete(e.pointerId)) touchUpdate(); });

// ---------- Laço principal ----------
let last = 0, owed = 0;
function present() {
  const h = sms.vdp.height;
  if (canvas.height !== h) canvas.height = h;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(sms.vdp.fb.buffer, 0, 256 * h * 4), 256, h), 0, 0);
}
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(now - last, 100); last = now;
  if (!sms) { owed = 0; return; }
  owed += (dt * FPS) / 1000;
  if (owed < 1) return;
  const pads = readGamepads();
  sms.pad[0] = pads[0] | keyPad | touchPad; sms.pad[1] = pads[1];
  while (owed >= 1) { owed--; sms.frame(); sendAudio(); }
  present();
  $('skip').hidden = !sms.inBios;
}
requestAnimationFrame(loop);

// Abertura: mostra o progresso real (BIOS e lista de ROMs) e some quando tudo estiver pronto.
async function start() {
  const shownAt = performance.now();
  const step = (pct, text) => { $('load-bar').style.width = pct + '%'; $('load-text').textContent = text; };
  step(35, 'Ligando o console…');
  try { biosData = await fetchBytes(BIOS_URL); } catch { /* tenta de novo ao abrir um jogo */ }
  step(65, 'Lendo os cartuchos…');
  await refresh();
  step(100, 'Pronto');
  await new Promise((r) => setTimeout(r, Math.max(400, 1400 - (performance.now() - shownAt))));
  $('splash').classList.add('gone');
  $('splash').addEventListener('transitionend', () => $('splash').remove(), { once: true });
  setTimeout(() => $('splash')?.remove(), 1000);
}
start();
