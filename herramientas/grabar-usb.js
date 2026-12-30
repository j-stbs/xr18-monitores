#!/usr/bin/env node
// Graba la XR18 por USB en el Mac, un WAV por canal, tomado DESPUÉS DE LA EQ. Prepara el ruteo USB de la consola
// (canales 1-16 en USB 1-16 «después de la EQ», Main L/R en 17/18), graba y al terminar deja el ruteo como estaba.
//   npm run grabar                          graba hasta que pulses Ctrl+C
//   npm run grabar -- --minutos 90          se para solo
//   npm run grabar -- --canales 3-11,main   solo esos canales (1-16, main)
//   npm run grabar -- --configurar          solo prepara la consola (para grabar con otro programa)
//   npm run grabar -- --restaurar           devuelve el ruteo USB que había antes
//   npm run grabar -- --dejar               no devuelve el ruteo al terminar
//   npm run grabar -- --sin-consola         graba sin tocar el ruteo (si el Mac no está en la red de la consola)
//   npm run grabar -- --ip 192.168.1.1      si no encuentra la consola sola
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');
const { spawn, spawnSync } = require('child_process');
const { oscMessage, parseOsc } = require('../osc');
const UN = require('../public/ultranet.js');

const RAIZ = path.join(__dirname, '..');
const BASE = process.env.XR_GRABACIONES || path.join(RAIZ, 'grabaciones');
const PENDIENTE = path.join(BASE, 'ruteo-usb-anterior.json'); // existe mientras la consola tiene el ruteo de grabar
const PUERTO = 10024, POST_EQ = 6;
const DISPOSITIVO = process.env.XR_AUDIO || 'XR18';
const pad2 = (n) => String(n).padStart(2, '0');
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const salir = (t) => { console.error('\n❌ ' + t); process.exit(1); };

// ---------------------------------------------------------------- Opciones
const A = { canales: null, minutos: 0 };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--minutos') { A.minutos = Number(String(argv[++i]).replace(',', '.')); if (!(A.minutos > 0)) salir('--minutos necesita un número mayor que 0.'); }
  else if (a === '--canales') A.canales = String(argv[++i]);
  else if (a === '--ip') { A.ip = argv[++i]; if (!/^\d+(\.\d+){3}$/.test(A.ip || '')) salir('--ip necesita una dirección, por ejemplo 192.168.1.1.'); }
  else if (['--configurar', '--restaurar', '--dejar', '--sin-consola'].includes(a)) A[a.slice(2)] = true;
  else salir(`No conozco la opción ${a}. Opciones: --minutos, --canales, --configurar, --restaurar, --dejar, --sin-consola, --ip.`);
}
if (A['sin-consola'] && (A.configurar || A.restaurar)) salir('--sin-consola no se puede usar con --configurar ni --restaurar.');
const elegidos = new Set();
for (const p of (A.canales || '1-16,main').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(p);
  if (p === 'main') { elegidos.add(17); elegidos.add(18); } else if (m && +m[1] >= 1 && +(m[2] || m[1]) <= 16 && +m[1] <= +(m[2] || m[1])) for (let c = +m[1]; c <= +(m[2] || m[1]); c++) elegidos.add(c);
  else salir(`No entiendo «${p}» en --canales. Ejemplo: --canales 3-11,15,main`);
}
if (!elegidos.size) salir('--canales está vacío.');

// ---------------------------------------------------------------- Consola (OSC)
const sock = dgram.createSocket('udp4');
let IP = null;
const V = {}, visto = {}, consolas = new Map();
sock.on('error', () => {});
sock.on('message', (b, r) => {
  const m = parseOsc(b);
  if (!m) return;
  if (m.address === '/xinfo') { consolas.set(r.address, m.args.map((a) => a.value)); return; }
  if (r.address === IP && m.args[0]) { V[m.address] = m.args[0].value; visto[m.address] = Date.now(); }
});
const enviar = (a, args, ip = IP) => sock.send(oscMessage(a, args), PUERTO, ip, () => {});
async function buscar() {
  await new Promise((ok) => sock.bind(0, ok));
  sock.setBroadcast(true);
  const destinos = new Set(['255.255.255.255', '192.168.1.1', ...(A.ip ? [A.ip] : [])]);
  for (const l of Object.values(os.networkInterfaces())) for (const i of l) {
    if (i.family !== 'IPv4' || i.internal) continue;
    const ip = i.address.split('.').map(Number), m = i.netmask.split('.').map(Number);
    destinos.add(ip.map((o, k) => o | (~m[k] & 255)).join('.'));
  }
  const listo = () => (A.ip ? consolas.has(A.ip) : consolas.size);
  for (let k = 0; k < 10 && !listo(); k++) { for (const d of destinos) enviar('/xinfo', [], d); await esperar(600); }
  if (!listo()) return false;
  if (!A.ip && consolas.size > 1) salir(`Responden varias consolas (${[...consolas.keys()].join(', ')}): elige una con --ip.`);
  IP = A.ip || [...consolas.keys()][0];
  return true;
}
// Lee de seis en seis, repitiendo lo que se pierda. Devuelve las que no respondieron.
async function leer(lista) {
  const t0 = Date.now();
  let faltan = lista;
  for (let k = 0; k < 8 && faltan.length; k++) {
    for (let i = 0; i < faltan.length; i += 6) { for (const a of faltan.slice(i, i + 6)) enviar(a); await esperar(30); }
    await esperar(150);
    faltan = lista.filter((a) => !(visto[a] >= t0));
  }
  return faltan;
}
// Escribe y comprueba leyendo. Devuelve las que no quedaron bien.
async function escribir(valores) {
  let mal = Object.keys(valores);
  for (let k = 0; k < 4 && mal.length; k++) {
    for (let i = 0; i < mal.length; i += 6) { for (const a of mal.slice(i, i + 6)) enviar(a, [{ type: 'i', value: valores[a] }]); await esperar(30); }
    await esperar(150);
    const no = await leer(mal);
    mal = mal.filter((a) => no.includes(a) || V[a] !== valores[a]);
  }
  return mal;
}
const usb = UN.RUTEO.usb;
const DIRS = Array.from({ length: usb.n }, (_, i) => [usb.dir(i + 1, 'src'), usb.dir(i + 1, 'pos')]).flat();
const objetivo = {};
for (let k = 1; k <= 16; k++) { objetivo[usb.dir(k, 'src')] = k - 1; objetivo[usb.dir(k, 'pos')] = POST_EQ; }
[[17, 36], [18, 37]].forEach(([k, s]) => { objetivo[usb.dir(k, 'src')] = s; objetivo[usb.dir(k, 'pos')] = UN.POST; });

async function restaurar() {
  let p;
  try { p = JSON.parse(fs.readFileSync(PENDIENTE, 'utf8')); } catch { return null; }
  const mal = await escribir(p.valores);
  if (mal.length) { console.error(`⚠️  No se pudo devolver todo el ruteo USB (${mal.length} valores). Con la consola en la red: npm run grabar -- --restaurar`); return false; }
  fs.unlinkSync(PENDIENTE);
  console.log('✅ Ruteo USB de la consola: como estaba antes de grabar.');
  return true;
}
async function configurar() {
  const no = await leer(DIRS);
  if (no.length) salir(`La consola no respondió a ${no.length} direcciones del ruteo USB; no he cambiado nada. Prueba otra vez.`);
  // Si una grabación anterior se cortó sin devolver el ruteo, el original es el guardado, no el de ahora.
  if (!fs.existsSync(PENDIENTE)) fs.writeFileSync(PENDIENTE, JSON.stringify({ fecha: new Date().toISOString(), valores: Object.fromEntries(DIRS.map((a) => [a, V[a]])) }, null, 1));
  const mal = await escribir(objetivo);
  if (mal.length) { await restaurar(); salir(`La consola no aceptó ${mal.length} valores del ruteo USB (${mal.slice(0, 3).join(', ')}).`); }
  console.log('✅ Consola preparada: canales 1–16 después de la EQ en USB 1–16, Main L/R en USB 17/18.');
}

// ---------------------------------------------------------------- Grabador (Swift)
function compilar() {
  const src = path.join(__dirname, 'grabador-usb.swift'), bin = path.join(BASE, '.grabador');
  if (fs.existsSync(bin) && fs.statSync(bin).mtimeMs > fs.statSync(src).mtimeMs) return bin;
  console.log('Preparando el grabador (solo la primera vez)…');
  const r = spawnSync('swiftc', ['-O', '-suppress-warnings', src, '-o', bin], { encoding: 'utf8' });
  if (r.error || r.status !== 0) salir('No se pudo preparar el grabador. Si faltan las herramientas de Apple, instálalas con: xcode-select --install\n' + (r.stderr || r.error?.message || '').slice(0, 800));
  return bin;
}
const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const tiempo = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map(pad2).join(':');
const CONSEJOS = {
  permiso: 'Ajustes del sistema → Privacidad y seguridad → Micrófono: activa la app desde la que lanzas esto (Terminal), ciérrala del todo y vuelve a abrirla. Desde la terminal de un editor puede no funcionar: usa Terminal.',
  dispositivo: 'Comprueba el cable USB y que la consola esté encendida (Configuración de Audio MIDI tiene que mostrar «X18/XR18»).',
  canales: 'La interfaz USB de la consola parece estar en modo 2×2. En X AIR Edit → Setup → Audio/MIDI, ponla en 18×18.',
};
async function grabar(nombres, bin) {
  const f = new Date();
  const dir = path.join(BASE, `${f.getFullYear()}${pad2(f.getMonth() + 1)}${pad2(f.getDate())}-${pad2(f.getHours())}${pad2(f.getMinutes())}${pad2(f.getSeconds())}`);
  fs.mkdirSync(dir, { recursive: true });
  const pistas = [...elegidos].sort((a, b) => a - b).map((c) => {
    const n = c === 17 ? 'Main L' : c === 18 ? 'Main R' : nombres[c] || '';
    const limpio = n.normalize('NFC').replace(/[^\p{L}\p{N} _-]/gu, '').trim();
    const base = A['sin-consola'] ? `USB ${pad2(c)}` : c > 16 ? `${c} ${n}` : `${pad2(c)}${limpio ? ' ' + limpio : ''}`;
    return { c, etiqueta: base, archivo: base + '.wav' };
  });
  // detached: Ctrl+C solo llega aquí, y desde aquí se le pide al grabador que cierre bien los archivos.
  const h = spawn(bin, [dir, DISPOSITIVO, String(A.minutos * 60), ...pistas.map((p) => `${p.c}:${p.archivo}`)], { stdio: ['pipe', 'pipe', 'inherit'], detached: true });
  h.stdin.on('error', () => {});
  const despierto = spawn('caffeinate', ['-ims', '-w', String(h.pid)], { stdio: 'ignore' }); // que el Mac no se duerma
  despierto.on('error', () => {});
  let fin = null, error = null, parando = false, mudo = 0, resto = '', frec = 48000;
  const parar = () => { if (parando) return; parando = true; process.stdout.write('\nCerrando los archivos…\n'); h.kill('SIGINT'); };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, parar);
  const linea = (l) => {
    let j; try { j = JSON.parse(l); } catch { return; }
    if (j.fin) fin = j;
    if (j.error) error = j;
    else if (j.aviso === 'permiso') console.log('macOS pregunta si esta app puede usar el micrófono: pulsa Permitir (hace falta para cualquier entrada de audio).');
    else if (j.inicio) console.log(`● Grabando ${pistas.length} canales de ${j.inicio} a ${j.frecuencia / 1000} kHz, 24 bits. ${A.minutos ? `Se para solo a los ${A.minutos} min` : 'Ctrl+C para terminar'}.\n  Carpeta: ${dir}`);
    else if (j.t !== undefined && !parando) {
      const con = j.pico.map((v, i) => [pistas[i].etiqueta, dB(v)]).filter(([, v]) => v > -50).sort((a, b) => b[1] - a[1]);
      mudo = j.pico.every((v) => v === 0) ? mudo + 1 : 0;
      const horas = j.libre / (frec * 3 * pistas.length) / 3600;
      const txt = `  ${tiempo(j.t)} · ${con.length ? `${con.length} con señal: ${con.slice(0, 3).map(([n, v]) => `${n} ${Math.round(v)}`).join(', ')} dB` : 'sin señal'}${j.huecos ? ` · ⚠️ ${j.huecos} cortes` : ''} · espacio para ${horas.toFixed(0)} h`;
      if (process.stdout.isTTY) process.stdout.write(`\r\x1b[2K${txt.slice(0, (process.stdout.columns || 120) - 1)}`); else console.log(txt);
      if (mudo === 5) console.log('\n⚠️  Llega silencio absoluto por todos los canales: revisa el permiso de micrófono y el ruteo USB.');
    }
    if (j.frecuencia) frec = j.frecuencia;
  };
  h.stdout.on('data', (d) => { resto += d; const l = resto.split('\n'); resto = l.pop(); l.forEach(linea); });
  await new Promise((ok) => { h.on('close', ok); h.on('error', (e) => { error = { error: 'grabador', texto: e.message }; ok(); }); });
  if (!fin) { try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* da igual */ } }
  console.log('');
  if (error) console.error(`❌ ${error.texto}.${CONSEJOS[error.error] ? '\n   ' + CONSEJOS[error.error] : ''}`);
  else if (!fin) console.error('❌ El grabador se cerró sin avisar; los archivos pueden estar incompletos.');
  if (fin) {
    if (fin.fin !== 'ok') console.error(`❌ La grabación se paró sola: ${fin.fin}. Lo grabado hasta ahí está guardado.`);
    else if (!error) console.log(`✅ ${tiempo(fin.segundos)} grabados en ${dir}`);
    if (fin.huecos) console.log(`⚠️  ${fin.huecos} cortes (${(fin.perdidas / frec * 1000).toFixed(0)} ms en total), rellenados con silencio para no perder la sincronía.`);
    const sat = pistas.filter((p, i) => fin.saturadas[i] > 0).map((p) => p.etiqueta), sin = pistas.filter((p, i) => dB(fin.picos[i]) < -70).map((p) => p.etiqueta);
    if (sat.length) console.log(`⚠️  Llegaron al máximo (posible distorsión): ${sat.join(', ')}.`);
    if (sin.length) console.log(`   Sin señal: ${sin.join(', ')}.`);
    fs.writeFileSync(path.join(dir, 'grabacion.json'), JSON.stringify({ fecha: f.toISOString(), punto: A['sin-consola'] ? 'el que tuviera la consola' : 'después de la EQ (Main: después del fader)', frecuencia: frec, segundos: fin.segundos, cortes: fin.huecos, pistas: pistas.map((p, i) => ({ usb: p.c, archivo: p.archivo, picoDb: Number.isFinite(dB(fin.picos[i])) ? Math.round(dB(fin.picos[i]) * 10) / 10 : null, saturadas: fin.saturadas[i] })) }, null, 1));
  }
  return !!fin && fin.fin === 'ok' && !error;
}

(async () => {
  if (process.platform !== 'darwin' && !A.configurar && !A.restaurar) salir('Este grabador solo funciona en macOS. Con --configurar puedes preparar la consola y grabar con otro programa.');
  fs.mkdirSync(BASE, { recursive: true });
  const nombres = {};
  const bin = A.configurar || A.restaurar ? null : compilar(); // antes de tocar la consola
  if (!A['sin-consola']) {
    console.log('Buscando la consola…');
    if (!(await buscar())) salir('No encuentro la consola en la red. El Mac tiene que estar en su red (además del cable USB) para preparar el ruteo.\n   Para grabar con el ruteo que tenga ahora: npm run grabar -- --sin-consola');
    console.log(`Consola: ${consolas.get(IP)?.[1] || 'XR18'} · ${IP}`);
    if (A.restaurar) { const r = await restaurar(); if (r === null) console.log('No hay ningún ruteo pendiente de devolver.'); process.exit(r === false ? 1 : 0); }
    const dn = Array.from({ length: 16 }, (_, i) => `/ch/${pad2(i + 1)}/config/name`);
    await leer(dn);
    dn.forEach((a, i) => { nombres[i + 1] = V[a] || ''; });
    await configurar();
    if (A.configurar) { console.log('   Elige «X18/XR18» como entrada en tu programa. Para devolver el ruteo: npm run grabar -- --restaurar'); process.exit(0); }
  }
  const bien = await grabar(nombres, bin);
  if (!A['sin-consola']) { if (A.dejar) console.log('   El ruteo de grabar sigue puesto. Para devolverlo: npm run grabar -- --restaurar'); else await restaurar(); }
  process.exit(bien ? 0 : 1);
})();
