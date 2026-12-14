// Graba docs/video/index.html (animación 1920×1080) en docs/video/intro.mp4, fotograma a fotograma.
//   node herramientas/grabar-video.mjs            → video completo (30 fps)
//   node herramientas/grabar-video.mjs 3 20 47.5  → solo esos instantes como PNG (para revisar)
// Necesita Google Chrome y macOS (codifica con AVFoundation: herramientas/codificar.swift; la música la
// sintetiza herramientas/musica-video.mjs y la une herramientas/unir-audio.swift).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DOCS = path.join(RAIZ, 'docs');
const FPS = 30;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'video-'));
const instantes = process.argv.slice(2).map(Number);

// Servidor estático de docs/ (las imágenes se cargan por http).
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => {
  const f = path.join(DOCS, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!f.startsWith(DOCS)) return r.writeHead(403).end();
  fs.readFile(f, (e, d) => (e ? r.writeHead(404).end() : r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }).end(d)));
}).listen(0);
const PUERTO = srv.address().port;

const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-color-profile=srgb', '--remote-debugging-port=9334',
  `--user-data-dir=${path.join(tmp, 'perfil')}`, 'about:blank'], { stdio: 'ignore' });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
let destino;
for (let i = 0; i < 50 && !destino; i++) {
  await dormir(200);
  try { destino = (await (await fetch('http://127.0.0.1:9334/json/list')).json()).find((t) => t.type === 'page'); } catch { /* arrancando */ }
}
const ws = new WebSocket(destino.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0; const pend = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result); pend.delete(d.id); } };
const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const ev = (expression) => cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

await cmd('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await cmd('Page.navigate', { url: `http://127.0.0.1:${PUERTO}/video/index.html?grabar` });
await dormir(1500);
await ev('Promise.all([...document.images].map((i) => i.decode().catch(() => {})))');
const dur = (await ev('DURACION')).result.value;

try {
  if (instantes.length) {
    const sal = path.join(RAIZ, 'dist', 'video-revision');
    fs.mkdirSync(sal, { recursive: true });
    for (const t of instantes) {
      await ev(`verFotograma(${t})`);
      const r = await cmd('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(sal, `t${String(t).padStart(5, '0')}.png`), Buffer.from(r.data, 'base64'));
    }
    console.log(`Fotogramas en ${sal}`);
  } else {
    const dirF = path.join(tmp, 'fotogramas');
    fs.mkdirSync(dirF);
    const total = Math.round(dur * FPS);
    for (let i = 0; i < total; i++) {
      await ev(`verFotograma(${i / FPS})`);
      const r = await cmd('Page.captureScreenshot', { format: 'jpeg', quality: 94 });
      fs.writeFileSync(path.join(dirF, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(r.data, 'base64'));
      if (i % 150 === 0) process.stdout.write(`\r  ${i}/${total} fotogramas`);
    }
    console.log(`\r  ${total}/${total} fotogramas`);
    // Póster: un fotograma del título.
    await ev('verFotograma(3.2)');
    fs.writeFileSync(path.join(DOCS, 'video', 'poster.jpg'), Buffer.from((await cmd('Page.captureScreenshot', { format: 'jpeg', quality: 88 })).data, 'base64'));
    // Video sin sonido, luego la banda sonora (herramientas/musica-video.mjs) en AAC, y se unen sin recodificar.
    const mudo = path.join(tmp, 'mudo.mp4'), wav = path.join(tmp, 'musica.wav'), m4a = path.join(tmp, 'musica.m4a');
    execFileSync('swift', [path.join(RAIZ, 'herramientas', 'codificar.swift'), dirF, String(FPS), mudo, '2500000'], { stdio: 'inherit' });
    execFileSync('node', [path.join(RAIZ, 'herramientas', 'musica-video.mjs'), wav, String(total / FPS)], { stdio: 'inherit' });
    execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '160000', wav, m4a]);
    execFileSync('swift', [path.join(RAIZ, 'herramientas', 'unir-audio.swift'), mudo, m4a, path.join(DOCS, 'video', 'intro.mp4')], { stdio: 'inherit' });
  }
} finally {
  ws.close(); srv.close();
  const fuera = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await fuera;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
