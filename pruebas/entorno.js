'use strict';
// Entorno de las pruebas: el simulador y el servidor en este equipo (127.0.0.1), con datos en una carpeta temporal.
// No toca config.json ni datos.json, ni busca la consola real en la red.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), dgram = require('dgram');
const { spawn } = require('child_process');
const RAIZ = path.join(__dirname, '..'), PIN = '246813';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(que, ms = 10000, cada = 100) {
  const fin = Date.now() + ms;
  for (;;) { const v = await que(); if (v) return v; if (Date.now() > fin) return v; await espera(cada); }
}
const libre = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const udpLibre = (p) => new Promise((ok) => { const s = dgram.createSocket('udp4'); s.on('error', () => ok(false)); s.bind(p, '127.0.0.1', () => s.close(() => ok(true))); });

async function levantar() {
  if (!await udpLibre(10024)) throw new Error('El puerto UDP 10024 está ocupado (¿otro simulador en marcha?). Ciérralo y repite.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xr18-pruebas-')), puerto = await libre(), url = `http://127.0.0.1:${puerto}/`;
  const cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'config.ejemplo.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ ...cfg, pinTecnico: PIN, puertoWeb: puerto, nombreRed: '', ipMezcladora: '127.0.0.1' }));
  const lanza = (archivo, env) => {
    const p = spawn(process.execPath, [path.join(RAIZ, archivo)], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.texto = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (p.texto += d));
    return p;
  };
  const sim = lanza('simulador.js', { SIM_HOST: '127.0.0.1' });
  const srv = lanza('server.js', { PORT: String(puerto), XR_IP: '127.0.0.1', XR_CONFIG: path.join(dir, 'config.json'), XR_DATOS: path.join(dir, 'datos.json'), XR_ESCENAS: path.join(dir, 'escenas'), XR_DIR_DATOS: dir, XR_AUDIO: 'SIMULADO' });
  const cerrar = async () => {
    for (const p of [srv, sim]) if (p.exitCode === null) { p.kill(); await hasta(() => p.exitCode !== null || p.signalCode !== null, 3000, 30); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const e = { url, dir, srv, sim, cerrar };
  // Orden del técnico (con PIN) y lectura del estado que ve cualquier pantalla.
  e.post = (ruta, cuerpo, cab = { 'X-Pin': PIN }) => fetch(url + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cab }, body: JSON.stringify(cuerpo) });
  e.pantalla = async (q = '') => { // abre /api/events como un navegador; .init es el primer mensaje
    const ac = new AbortController(), r = await fetch(`${url}api/events?${q || 'cid=lector&d=' + 'l'.repeat(24)}`, { signal: ac.signal });
    const it = r.body.getReader(), dec = new TextDecoder(); let s = '';
    while (!s.includes('\n\n')) s += dec.decode((await it.read()).value, { stream: true });
    return { init: JSON.parse(s.slice(s.indexOf('data: ') + 6, s.indexOf('\n\n'))), cerrar: () => ac.abort() };
  };
  e.estado = async () => { const p = await e.pantalla(); p.cerrar(); return p.init.state; };
  const listo = await hasta(async () => { try { return Object.keys(await e.estado()).length > 2200; } catch { return false; } }, 25000, 300);
  if (!listo) { await cerrar(); throw new Error('El servidor no terminó de leer el simulador:\n' + srv.texto); }
  return e;
}
module.exports = { RAIZ, PIN, espera, hasta, levantar };
