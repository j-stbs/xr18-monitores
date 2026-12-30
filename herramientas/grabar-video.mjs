// Graba docs/video/index.html (animación 3D 1920×1080) en docs/video/intro.mp4 e intro-en.mp4, fotograma a fotograma.
//   node herramientas/grabar-video.mjs                    → los dos idiomas (30 fps)
//   node herramientas/grabar-video.mjs --lang en          → solo ese idioma
//   node herramientas/grabar-video.mjs [--lang en] 3 20   → solo esos instantes como JPG (dist/video-revision/)
// Necesita Google Chrome, internet (three.js) y macOS (codifica con AVFoundation: herramientas/codificar.swift; la música la
// sintetiza herramientas/musica-video.mjs y la une herramientas/unir-audio.swift).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DOCS = path.join(RAIZ, 'docs');
const FPS = 30, VENTANAS = 4, BITRATE = '3200000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const args = process.argv.slice(2), il = args.indexOf('--lang'), idiomas = il >= 0 ? [args.splice(il, 2)[1]] : ['es', 'en'];
const instantes = args.map(Number), nombre = (l) => (l === 'en' ? '-en' : '');
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'video-'));
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// Servidor estático de docs/ (las imágenes se cargan por http).
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => {
  const f = path.join(DOCS, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (!f.startsWith(DOCS)) return r.writeHead(403).end();
  fs.readFile(f, (e, d) => (e ? r.writeHead(404).end() : r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }).end(d)));
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const PUERTO = srv.address().port;

// Un Chrome por ventana: las pestañas que no están delante no se dibujan.
const abiertos = [];
async function navegador() {
  const perfil = fs.mkdtempSync(path.join(tmp, 'perfil-'));
  const ch = spawn(CHROME, ['--headless=new', '--use-angle=metal', '--ignore-gpu-blocklist', '--hide-scrollbars', '--force-color-profile=srgb', '--remote-debugging-port=0',
    `--user-data-dir=${perfil}`, 'about:blank'], { stdio: 'ignore' });
  abiertos.push(ch);
  for (let i = 0; i < 80; i++) {
    await dormir(150);
    try { const d = (await (await fetch(`http://127.0.0.1:${fs.readFileSync(path.join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0]}/json/list`)).json()).find((x) => x.type === 'page'); if (d) return { ch, d }; } catch { /* arrancando */ }
  }
  throw new Error('Chrome no arranca');
}
const cierra = async (ch) => { if (ch.exitCode !== null || ch.signalCode) return; const fuera = new Promise((r) => ch.once('exit', r)); ch.kill(); await fuera; };

async function ventana(lang) {
  const { ch, d } = await navegador();
  const ws = new WebSocket(d.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let n = 0; const pend = new Map();
  ws.onmessage = (m) => { const x = JSON.parse(m.data); if (x.method === 'Runtime.exceptionThrown') console.error('Error en la página:', x.params.exceptionDetails.exception?.description || x.params.exceptionDetails.text); if (x.id && pend.has(x.id)) { pend.get(x.id)(x.result); pend.delete(x.id); } };
  const cmd = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => { const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'error en la página'); return r?.result?.value; };
  await cmd('Runtime.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await cmd('Page.navigate', { url: `http://127.0.0.1:${PUERTO}/video/index.html?grabar&lang=${lang}` });
  for (let i = 0; i < 60 && !(await ev('typeof verFotograma === "function"').catch(() => false)); i++) await dormir(200);
  await ev('listo.then(() => 1)'); await ev('verFotograma(13)');
  const foto = async (t, quality = 95) => { await ev(`verFotograma(${t})`); return Buffer.from((await cmd('Page.captureScreenshot', { format: 'jpeg', quality })).data, 'base64'); };
  return { ev, foto, cerrar: async () => { ws.close(); await cierra(ch); } };
}

try {
  for (const lang of idiomas) {
    if (instantes.length) {
      const sal = path.join(RAIZ, 'dist', 'video-revision'); fs.mkdirSync(sal, { recursive: true });
      const v = await ventana(lang);
      for (const t of instantes) fs.writeFileSync(path.join(sal, `${lang}-${t.toFixed(2).padStart(5, '0')}.jpg`), await v.foto(t, 85));
      await v.cerrar(); console.log(`Fotogramas en ${sal}`); continue;
    }
    const dirF = path.join(tmp, 'fotogramas-' + lang), t0 = Date.now(); fs.mkdirSync(dirF);
    const vs = await Promise.all(Array.from({ length: VENTANAS }, () => ventana(lang)));
    const total = Math.round((await vs[0].ev('DURACION')) * FPS); let sig = 0;
    await Promise.all(vs.map(async (v) => { while (sig < total) { const i = sig++; fs.writeFileSync(path.join(dirF, `f${String(i).padStart(5, '0')}.jpg`), await v.foto(i / FPS)); if (i % 150 === 0) console.log(`  ${lang} ${i}/${total} · ${((Date.now() - t0) / 1000).toFixed(0)} s`); } }));
    fs.writeFileSync(path.join(DOCS, 'video', `poster${nombre(lang)}.jpg`), await vs[0].foto(9.6, 86));
    await Promise.all(vs.map((v) => v.cerrar()));
    // Video sin sonido y banda sonora en AAC; se unen sin recodificar.
    const mudo = path.join(tmp, `mudo-${lang}.mp4`), wav = path.join(tmp, 'musica.wav'), m4a = path.join(tmp, 'musica.m4a');
    if (!fs.existsSync(m4a)) { execFileSync('node', [path.join(RAIZ, 'herramientas', 'musica-video.mjs'), wav, String(total / FPS)], { stdio: 'inherit' }); execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '160000', wav, m4a]); }
    execFileSync('swift', [path.join(RAIZ, 'herramientas', 'codificar.swift'), dirF, String(FPS), mudo, BITRATE], { stdio: 'inherit' });
    execFileSync('swift', [path.join(RAIZ, 'herramientas', 'unir-audio.swift'), mudo, m4a, path.join(DOCS, 'video', `intro${nombre(lang)}.mp4`)], { stdio: 'inherit' });
    fs.rmSync(dirF, { recursive: true, force: true });
  }
} finally {
  srv.close();
  await Promise.all(abiertos.map(cierra));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
