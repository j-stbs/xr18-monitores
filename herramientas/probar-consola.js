#!/usr/bin/env node
'use strict';
// Pruebas automáticas con la XR18 real. No necesita internet: solo Node.js y la red de la consola.
//
//   node herramientas/probar-consola.js                 pregunta antes de cambiar nada en la consola
//   node herramientas/probar-consola.js --solo-lectura  no cambia nada
//   node herramientas/probar-consola.js --si            todas las pruebas, sin preguntar
//   node herramientas/probar-consola.js --ip 192.168.1.1
//   node herramientas/probar-consola.js --voz 1          con --si, graba también la voz del canal 1 (sala)
//   node herramientas/probar-consola.js --restaurar informes/consola-…/copia-consola.json
//
// Antes de tocar nada guarda una copia de la consola (copia-consola.json, también se puede subir como
// escena desde la app). Todo lo que cambia lo deja como estaba al terminar, también si se corta con Ctrl+C.
// El resultado queda en informes/consola-AAAAMMDD-HHMM/informe.txt.

const dgram = require('dgram');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');
const { oscMessage, parseOsc, parseMeterBlob } = require('../osc');
const UN = require('../public/ultranet.js');
const FX = require('../public/efectos.js');
const FAB = require('../fabrica.js');

const RAIZ = path.join(__dirname, '..');
const PUERTO_XR = 10024;
const NOMBRE_RED = 'mezcla-prueba';
const VERSION_APP = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version;

const argv = process.argv.slice(2);
const opcion = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const ARGS = { ip: opcion('--ip'), soloLectura: argv.includes('--solo-lectura'), si: argv.includes('--si'), restaurar: opcion('--restaurar'), voz: opcion('--voz') };

const pad2 = (n) => String(n).padStart(2, '0');
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const mediana = (a) => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : null; };
const r1 = (v) => (v == null || !Number.isFinite(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1));
const sumaPot = (vals) => 10 * Math.log10(vals.reduce((a, x) => a + Math.pow(10, x / 10), 0) + 1e-30);
const potMedia = (vals) => { const v = vals.filter(Number.isFinite); return v.length ? 10 * Math.log10(v.reduce((a, x) => a + Math.pow(10, x / 10), 0) / v.length) : null; };
// Ley de fader de la X Air (0..1 <-> dB). Sirve también para los envíos.
const dbFader = (f) => (f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f > 0 ? f * 480 - 90 : -Infinity);
const faderDb = (d) => Math.max(0, Math.min(1, d >= -10 ? (d + 30) / 40 : d >= -30 ? (d + 50) / 80 : d >= -60 ? (d + 70) / 160 : (d + 90) / 480));
const familia = (a) => a.replace(/\d+/g, 'N');

// ---------------------------------------------------------------- Informe
const fecha = new Date();
const sello = `${fecha.getFullYear()}${pad2(fecha.getMonth() + 1)}${pad2(fecha.getDate())}-${pad2(fecha.getHours())}${pad2(fecha.getMinutes())}`;
const DIR = path.join(RAIZ, 'informes', `consola-${sello}`);
const lineas = [];
const resultados = [];
const crudo = { app: VERSION_APP, fecha: fecha.toISOString(), node: process.version, sistema: `${os.type()} ${os.release()}`, args: ARGS };
let seccionActual = '';
const ICONO = { ok: '✅', aviso: '⚠️ ', fallo: '❌', omitido: '⏭️ ' };

function out(t = '') { console.log(t); lineas.push(t); }
function seccion(n, titulo) { seccionActual = `${n}. ${titulo}`; out(''); out(`━━ ${seccionActual} ━━`); }
function res(estado, texto, detalle) {
  resultados.push({ seccion: seccionActual, estado, texto });
  out(`${ICONO[estado]} ${texto}`);
  for (const l of [].concat(detalle || [])) out(`     ${l}`);
}
function info(texto) { out(`   ${texto}`); }

function guardarInforme() {
  fs.mkdirSync(DIR, { recursive: true });
  const cuenta = (e) => resultados.filter((r) => r.estado === e).length;
  const resumen = [
    '', '━━ Resumen ━━',
    `✅ ${cuenta('ok')} correctas   ⚠️  ${cuenta('aviso')} avisos   ❌ ${cuenta('fallo')} fallos   ⏭️  ${cuenta('omitido')} omitidas`,
    ...resultados.filter((r) => r.estado === 'fallo' || r.estado === 'aviso').map((r) => `${ICONO[r.estado]} [${r.seccion}] ${r.texto}`),
  ];
  fs.writeFileSync(path.join(DIR, 'informe.txt'), [...lineas, ...resumen, ''].join('\n'));
  fs.writeFileSync(path.join(DIR, 'datos.json'), JSON.stringify({ ...crudo, resultados }, null, 1));
  return resumen;
}

// ---------------------------------------------------------------- OSC con la consola
const sock = dgram.createSocket('udp4');
let IP = null;
const V = {};                // último valor de cada dirección, tal como lo da la consola
const T = {};                // tipo OSC que usa la consola en cada dirección
const respondida = new Map(); // dirección -> hora de la última respuesta
const esperas = new Map();
const oyentes = new Set();   // medidores
const encontradas = new Map();
const misEscrituras = [];    // { t, addr }
const ajenos = [];           // { t, addr, antes, ahora }: cambios que no hizo ni la prueba ni la app (alguien movió algo)
let vigilarAjenos = false;
const originales = new Map(); // dirección -> { tipo, valor } antes de la primera escritura de la prueba

sock.on('message', (buf, r) => {
  const m = parseOsc(buf);
  if (!m) return;
  if (m.address === '/xinfo') {
    encontradas.set(r.address, m.args.map((a) => a.value));
    if (!IP || r.address !== IP) return;
  }
  if (!IP || r.address !== IP) return;
  if (/^\/meters\/[13456]$/.test(m.address) && m.args[0]?.type === 'b') {
    const v = parseMeterBlob(m.args[0].value);
    for (const f of oyentes) f(Number(m.address.slice(-1)), v);
    return;
  }
  const a = m.args[0];
  if (!a || a.type === 'b') return;
  // Lo que la prueba y la app escriben queda apuntado en `originales`; lo demás que cambie lo ha movido otra persona.
  if (vigilarAjenos && V[m.address] !== undefined && !m.address.startsWith('/-') && !originales.has(m.address) && !iguales(V[m.address], a.value)) {
    ajenos.push({ t: Date.now(), hora: new Date().toLocaleTimeString('es'), addr: m.address, antes: V[m.address], ahora: a.value });
  }
  if (m.address !== '/xinfo') { V[m.address] = a.value; T[m.address] = a.type; }
  respondida.set(m.address, Date.now());
  const w = esperas.get(m.address);
  if (w) { esperas.delete(m.address); for (const f of w) f(a); }
});

// Los errores de envío se apuntan (p. ej. EHOSTUNREACH cuando macOS no deja usar la red local).
const erroresEnvio = new Map();
const enviar = (addr, args = [], ip = IP) => sock.send(oscMessage(addr, args), PUERTO_XR, ip, (e) => {
  if (e) erroresEnvio.set(`${ip} ${e.code || e.message}`, (erroresEnvio.get(`${ip} ${e.code || e.message}`) || 0) + 1);
});
sock.on('error', (e) => erroresEnvio.set(`socket ${e.code || e.message}`, 1));
const pedir = (addr) => enviar(addr);
function leer(addr, ms = 500) {
  return new Promise((ok) => {
    const f = (a) => { clearTimeout(t); ok(a); };
    const t = setTimeout(() => { const l = esperas.get(addr); if (l) { const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); } ok(null); }, ms);
    if (!esperas.has(addr)) esperas.set(addr, []);
    esperas.get(addr).push(f);
    pedir(addr);
  });
}
function tipoDe(addr, valor) {
  if (T[addr]) return T[addr];
  if (typeof valor === 'string') return 's';
  return TIPOS_APP[addr] || (Number.isInteger(valor) ? 'i' : 'f');
}
// Escribe directamente en la consola. Recuerda el valor original para dejarlo como estaba.
function escribir(addr, valor, tipo) {
  if (!originales.has(addr) && V0[addr] !== undefined) originales.set(addr, { tipo: T[addr] || tipoDe(addr, V0[addr]), valor: V0[addr] });
  misEscrituras.push({ t: Date.now(), addr });
  enviar(addr, [{ type: tipo || tipoDe(addr, valor), value: valor }]);
}
// La app va a escribir en addr (por su API): se apunta el original igual que en escribir().
function apuntar(addr) {
  if (!originales.has(addr) && V0[addr] !== undefined) originales.set(addr, { tipo: T[addr] || tipoDe(addr, V0[addr]), valor: V0[addr] });
  misEscrituras.push({ t: Date.now(), addr });
}

// Lee una lista como la app: como mucho `ventana` consultas sin respuesta; cada respuesta deja pasar la siguiente.
// Devuelve las que respondieron y el tiempo.
function leerLista(lista, { ventana = 6, espera = 400, max = 15000 } = {}) {
  return new Promise((ok) => {
    const t0 = Date.now(), cola = [...lista], vuelo = new Map();
    let perdidas = 0;
    const tick = () => {
      const now = Date.now();
      for (const [a, t] of vuelo) {
        if ((respondida.get(a) || 0) >= t) vuelo.delete(a);
        else if (now - t > espera) { vuelo.delete(a); perdidas++; }
      }
      while (vuelo.size < ventana && cola.length) { const a = cola.shift(); vuelo.set(a, Date.now()); pedir(a); }
      if ((!cola.length && !vuelo.size) || now - t0 > max) {
        clearInterval(timer);
        const si = lista.filter((a) => (respondida.get(a) || 0) >= t0);
        ok({ si, no: lista.filter((a) => (respondida.get(a) || 0) < t0), ms: Date.now() - t0, perdidas });
      }
    };
    const timer = setInterval(tick, 2);
  });
}
// Ritmo fijo de la versión 1.0.0 (2 mensajes cada 3 ms), solo para medir cuánto se perdía.
function leerRafaga(lista, { porTick = 2, cadaMs = 3, espera = 1200 } = {}) {
  return new Promise((ok) => {
    const t0 = Date.now();
    const cola = [...lista];
    const timer = setInterval(() => {
      for (let k = 0; k < porTick; k++) { const a = cola.shift(); if (a) pedir(a); }
      if (!cola.length) {
        clearInterval(timer);
        const fin = Date.now();
        setTimeout(() => {
          const si = lista.filter((a) => (respondida.get(a) || 0) >= t0);
          const ultima = Math.max(...si.map((a) => respondida.get(a)), fin);
          ok({ si, no: lista.filter((a) => (respondida.get(a) || 0) < t0), ms: ultima - t0, envio: fin - t0 });
        }, espera);
      }
    }, cadaMs);
  });
}

// Medidores: /meters/1 (40 valores: 16 canales, aux L/R, FX 1-4 L/R, buses 1-6, FX sends, LR, monitor) y /meters/4 (RTA).
let renovar = null;
function suscribir() {
  const f = () => {
    enviar('/xremote');
    for (const n of [1, 3, 4, 5, 6]) enviar('/meters', [{ type: 's', value: '/meters/' + n }]); // 3: efectos; 5: salidas (Ultranet); 6: reducción de gates y compresores
  };
  f();
  renovar = setInterval(f, 5000);
}
function medir(ms) {
  return new Promise((ok) => {
    const m1 = [], m3 = [], m4 = [], m5 = [];
    const f = (k, v) => ({ 1: m1, 3: m3, 4: m4, 5: m5 })[k]?.push(v);
    oyentes.add(f);
    setTimeout(() => { oyentes.delete(f); ok({ m1, m3, m4, m5 }); }, ms);
  });
}
const nivel = (frames, i) => potMedia(frames.map((f) => f[i]).filter((x) => x !== undefined));
const nivelRta = (frames) => potMedia(frames.map(sumaPot));

function broadcasts() {
  const out = new Set(['255.255.255.255']);
  for (const i of interfaces()) {
    const a = i.address.split('.').map(Number), m = i.netmask.split('.').map(Number);
    out.add(a.map((x, k) => (x & m[k]) | (~m[k] & 255)).join('.'));
  }
  return [...out];
}
function interfaces() {
  const l = [];
  for (const [nombre, lista] of Object.entries(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) l.push({ nombre, ...i });
  return l;
}
const num = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);
const mismaRed = (a, b, mask) => ((num(a) & num(mask)) >>> 0) === ((num(b) & num(mask)) >>> 0);

// ---------------------------------------------------------------- HTTP con el servidor de prueba
let PUERTO_WEB = 0;
const PIN = String(100000 + Math.floor(Math.random() * 900000));
const DISP = require('node:crypto').randomBytes(16).toString('hex'); // el «móvil» con el que se hacen las pruebas de músico
function api(metodo, ruta, cuerpo, { pin = false, puerto = PUERTO_WEB, timeout = 6000 } = {}) {
  return new Promise((ok) => {
    const datos = cuerpo === undefined ? null : Buffer.from(JSON.stringify(cuerpo));
    const headers = { ...(datos ? { 'Content-Type': 'application/json', 'Content-Length': datos.length } : {}), ...(pin ? { 'X-Pin': PIN } : {}), 'X-Disp': DISP };
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method: metodo, timeout, headers }, (r) => {
      let s = '';
      r.on('data', (d) => (s += d));
      r.on('end', () => { let j = null; try { j = JSON.parse(s); } catch { /* sin cuerpo */ } ok({ status: r.statusCode, json: j }); });
    });
    req.on('timeout', () => req.destroy(new Error('tiempo agotado')));
    req.on('error', (e) => ok({ status: 0, error: e.message }));
    if (datos) req.write(datos);
    req.end();
  });
}
function sse(ruta, alEvento) {
  const req = http.get({ host: '127.0.0.1', port: PUERTO_WEB, path: ruta }, (r) => {
    let buf = '';
    r.setEncoding('utf8');
    r.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const bloque = buf.slice(0, i);
        buf = buf.slice(i + 2);
        let ev = 'message', data = '';
        for (const l of bloque.split('\n')) { if (l.startsWith('event: ')) ev = l.slice(7); else if (l.startsWith('data: ')) data += l.slice(6); }
        if (data) { try { alEvento(ev, JSON.parse(data)); } catch { /* evento incompleto */ } }
      }
    });
  });
  req.on('error', () => {});
  return () => req.destroy();
}

function preguntar(texto, ms = 0) {
  if (!process.stdin.isTTY) return Promise.resolve('');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => {
    let t = null;
    rl.on('SIGINT', () => { rl.close(); cortar('Prueba cortada (Ctrl+C)'); });
    if (ms) t = setTimeout(() => { rl.close(); ok(''); }, ms);
    rl.question(texto, (a) => { clearTimeout(t); rl.close(); ok(a.trim().toLowerCase()); });
  });
}

// ---------------------------------------------------------------- Restaurar (también al cortar)
let servidor = null;
let TMP = null; // datos, escenas y config del servidor de prueba
let V0 = {};
let TIPOS_APP = {};

// Escribe en lotes de 8 y, tras cada lote, espera la respuesta a una consulta (la consola ya lo procesó).
// Luego relee todo y reenvía lo que no coincida (hasta 3 rondas). Devuelve las direcciones que respondieron.
async function escribirComprobando(lista) { // [[addr, tipo, valor]]
  let pendientes = lista, si = [];
  for (let ronda = 0; ronda < 3 && pendientes.length; ronda++) {
    for (let i = 0; i < pendientes.length; i += 6) {
      const lote = pendientes.slice(i, i + 6);
      for (const [a, tipo, v] of lote) enviar(a, [{ type: tipo, value: v }]);
      await leer(lote.at(-1)[0], 400);
    }
    const r = await leerLista(pendientes.map(([a]) => a));
    si = [...new Set([...si, ...r.si])];
    pendientes = pendientes.filter(([a, , v]) => !r.si.includes(a) || !iguales(V[a], v));
  }
  return si;
}

async function restaurarTodo({ comprobar = true } = {}) {
  if (!originales.size) return { total: 0, mal: [] };
  const lista = [...originales];
  const si = await escribirComprobando(lista.map(([a, o]) => [a, o.tipo, o.valor]));
  const mal = [];
  if (comprobar) {
    for (const [addr, o] of lista) {
      if (!si.includes(addr)) { mal.push(`${addr}: sin respuesta`); continue; }
      if (!iguales(V[addr], o.valor)) mal.push(`${addr}: quedó ${fmt(V[addr])}, era ${fmt(o.valor)}`);
    }
  }
  return { total: lista.length, mal };
}
// NaN = NaN: la XR18 responde NaN en los parámetros que el efecto elegido no usa (p. ej. /fx/1/par/07 con 6 ajustes).
// En la app (JSON) ese NaN llega como null: también cuenta como igual.
const sinValor = (x) => x === null || (typeof x === 'number' && Number.isNaN(x));
const iguales = (a, b, tol = 0.002) => (sinValor(a) && sinValor(b)) || (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tol : a === b);
const fmt = (v) => (v === undefined ? 'sin respuesta' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(4)) : JSON.stringify(v));

let cortando = false;
async function cortar(motivo) {
  if (cortando) return;
  cortando = true;
  out('');
  out(`⛔ ${motivo}. Dejando la consola como estaba…`);
  try {
    const r = await Promise.race([restaurarTodo({ comprobar: true }), esperar(8000).then(() => null)]);
    out(r ? `   Restaurados ${r.total} parámetros${r.mal.length ? `; revisa: ${r.mal.join('; ')}` : '.'}` : '   No dio tiempo a comprobar la restauración.');
  } catch (e) { out('   Error al restaurar: ' + e.message); }
  servidor?.kill();
  borrarTmp();
  guardarInforme();
  out(`Informe parcial: ${path.join(DIR, 'informe.txt')}`);
  process.exit(1);
}
process.on('SIGINT', () => cortar('Prueba cortada (Ctrl+C)'));
process.on('uncaughtException', (e) => { crudo.error = e.stack; cortar('Error inesperado: ' + e.message); });
process.on('unhandledRejection', (e) => { crudo.error = String(e?.stack || e); cortar('Error inesperado: ' + (e?.message || e)); });

// ---------------------------------------------------------------- 1. Red y consola
async function buscarConsola() {
  seccion(1, 'Red y consola');
  const ifs = interfaces();
  crudo.interfaces = ifs.map((i) => ({ nombre: i.nombre, ip: i.address, mascara: i.netmask }));
  info('Redes de este equipo: ' + (ifs.map((i) => `${i.nombre} ${i.address}`).join(' · ') || 'ninguna'));
  sock.setBroadcast(true);
  // Con --ip solo se pregunta a esa: nunca se prueba (ni se cambia) otra consola de la red.
  const destinos = new Set(ARGS.ip ? [ARGS.ip] : [...broadcasts(), '192.168.1.1']);
  // Hasta ~10 s: la primera vez macOS puede preguntar si se permite el acceso a la red local.
  for (let k = 0; k < 12 && !encontradas.size; k++) {
    if (k === 3) info('Buscando la consola… (si macOS pregunta por el acceso a la red local, pulsa Permitir)');
    for (const d of destinos) enviar('/xinfo', [], d);
    await esperar(800);
  }
  if (!encontradas.size) {
    res('fallo', ARGS.ip ? `No responde ninguna XR18 en ${ARGS.ip}.` : 'No responde ninguna XR18.');
    diagnosticoRed();
    return false;
  }
  IP = [...encontradas.keys()][0];
  if (encontradas.size > 1) res('aviso', `Responden ${encontradas.size} consolas: ${[...encontradas.keys()].join(', ')}. Uso ${IP} (elige otra con --ip).`);
  const [, nombre, modelo, fw] = encontradas.get(IP);
  crudo.consola = { ip: IP, nombre, modelo, firmware: fw };
  const red = ifs.find((i) => mismaRed(i.address, IP, i.netmask));
  crudo.redMac = red ? { nombre: red.nombre, ip: red.address } : null;
  res('ok', `Consola: ${nombre} (${modelo}) · firmware ${fw} · IP ${IP}`);
  if (fw !== '1.16') res('aviso', `El firmware es ${fw}; la app se comprobó con el 1.16.`);
  info(red ? `El Mac está en esa red por ${red.nombre} (${red.address}).` : 'Ninguna red del Mac está en la misma subred que la consola (pasa por un router).');

  // Latencia: 100 consultas seguidas.
  const tiempos = [];
  let perdidas = 0;
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    const a = await leer('/lr/mix/fader', 400);
    if (a) tiempos.push(Number(process.hrtime.bigint() - t0) / 1e6); else perdidas++;
  }
  tiempos.sort((a, b) => a - b);
  const p = (q) => tiempos[Math.min(tiempos.length - 1, Math.floor(tiempos.length * q))];
  crudo.latencia = { muestras: tiempos.map((t) => Math.round(t * 10) / 10), perdidas };
  const txt = `Latencia (100 consultas): mediana ${r1(p(0.5))} ms · p95 ${r1(p(0.95))} ms · máx ${r1(tiempos.at(-1))} ms · perdidas ${perdidas}`;
  res(perdidas > 2 || p(0.95) > 60 ? 'aviso' : 'ok', txt);
  return true;
}

// Cuando no aparece la consola: ¿es la red, o es macOS que no deja a este programa usar la red local?
function diagnosticoRed() {
  const sh = (cmd, a) => { try { return execFileSync(cmd, a, { timeout: 6000, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return String(e.stdout || ''); } };
  const app = process.env.__CFBundleIdentifier || process.env.TERM_PROGRAM || 'la app del terminal';
  const d = { app, erroresEnvio: Object.fromEntries(erroresEnvio) };
  if (process.platform === 'darwin') {
    d.puertaEnlace = (sh('route', ['-n', 'get', 'default']).match(/gateway: (\S+)/) || [])[1] || '';
    for (const ip of [...new Set([d.puertaEnlace, '192.168.1.1', ARGS.ip].filter(Boolean))]) {
      d['ping ' + ip] = / 0(\.0)?% packet loss/.test(sh('ping', ['-c', '2', '-t', '3', ip])) ? 'responde' : 'no responde';
    }
  }
  crudo.diagnosticoRed = d;
  info(`Puerta de enlace de esta red: ${d.puertaEnlace || '—'}`);
  for (const [k, v] of Object.entries(d)) if (k.startsWith('ping ')) info(`${k}: ${v}`);
  if (erroresEnvio.size) info('Errores al enviar: ' + [...erroresEnvio.keys()].join(', '));
  // 255.255.255.255 da EHOSTUNREACH en macOS aunque todo esté bien: solo cuentan las direcciones de la red.
  const bloqueado = [...erroresEnvio.keys()].some((k) => !k.startsWith('255.255.255.255') && /EHOSTUNREACH|EPERM|EACCES|ENETUNREACH/.test(k));
  const pingConsola = d['ping 192.168.1.1'] === 'responde' || (ARGS.ip && d['ping ' + ARGS.ip] === 'responde');
  const terminal = /antigravity/i.test(app) ? 'Antigravity' : /vscode|code/i.test(app) ? 'el editor' : /apple_terminal|com\.apple\.terminal/i.test(app) ? 'Terminal' : app;
  if (process.platform === 'darwin' && (bloqueado || pingConsola)) {
    res('fallo', `Lo más probable: macOS no deja usar la red local a ${terminal}.`, [
      'Ajustes del Sistema → Privacidad y seguridad → Red local → activa ' + terminal + '.',
      'Después cierra y vuelve a abrir esa app, o ejecuta la prueba desde la app Terminal (y permite el acceso si lo pregunta).',
    ]);
  } else {
    res('fallo', 'El Mac no parece estar en la red de la consola.', [
      'Conéctalo a la WiFi que crea la XR18 (o a la misma red que ella) y repite.',
      'Si la consola está en otra IP: npm run probar -- --ip <IP de la consola>.',
      ...(process.platform === 'darwin' ? [`Si estás seguro de que sí está en esa red, revisa Ajustes del Sistema → Privacidad y seguridad → Red local → ${terminal}.`] : []),
    ]);
  }
}

// ---------------------------------------------------------------- 2. Lectura de todo lo que usa la app
async function leerTodo() {
  seccion(2, 'Lectura de todos los parámetros que usa la app');
  const lista = Object.keys(TIPOS_APP);
  for (const a of ['/-stat/rta/source', '/-prefs/rta/source']) await leer(a, 500); // solo para el informe y para restaurar
  const r0 = await leerRafaga(lista);
  await esperar(500);
  const p1 = await leerLista(lista);
  let faltan = p1.no;
  for (let k = 0; k < 3 && faltan.length; k++) faltan = (await leerLista(faltan, { ventana: 2, espera: 800 })).no;
  crudo.lectura = { total: lista.length, rafagaPerdidas: r0.no.length, ventanaPerdidas: p1.no.length, ventanaMs: p1.ms, sinRespuesta: faltan };
  res('ok', `A ritmo fijo (~650/s, como la versión 1.0.0) se pierden ${r0.no.length} de ${lista.length} respuestas (${(100 * r0.no.length / lista.length).toFixed(1)} %).`);
  res(p1.no.length > lista.length * 0.01 ? 'aviso' : 'ok', `Con control de flujo (como la app ahora): ${p1.no.length} perdidas, todo leído en ${(p1.ms / 1000).toFixed(1)} s.`);
  res(faltan.length ? 'fallo' : 'ok', `Responden ${lista.length - faltan.length} de ${lista.length} direcciones.`);
  if (faltan.length) {
    const g = {};
    for (const a of faltan) (g[familia(a)] ||= []).push(a);
    res('fallo', 'Direcciones sin respuesta (la consola no las conoce o se perdieron):',
      Object.entries(g).map(([f, l]) => `${f}: ${l.length} (${l.slice(0, 3).join(', ')}${l.length > 3 ? '…' : ''})`));
  }
  // Tipos: si la app escribe con otro tipo, la consola puede ignorar el cambio.
  const mal = {};
  // (Los parámetros de efecto dependen del efecto cargado: se comprueban aparte, con la tabla de public/efectos.js.)
  for (const a of Object.keys(TIPOS_APP)) if (T[a] && T[a] !== TIPOS_APP[a] && !a.includes('/par/')) (mal[familia(a)] ||= { consola: T[a], app: TIPOS_APP[a], n: 0 }).n++;
  crudo.tiposDistintos = mal;
  if (Object.keys(mal).length) {
    res('aviso', 'Tipos distintos entre la consola y la app (la app usa el de la consola una vez leído, pero conviene corregirlo):',
      Object.entries(mal).map(([f, x]) => `${f}: consola '${x.consola}', app '${x.app}' (${x.n})`));
  } else res('ok', 'Los tipos (entero, decimal, texto) coinciden con los que usa la app.');

  // Efectos: ¿la tabla de public/efectos.js coincide con la consola para los efectos que tiene cargados?
  crudo.efectos = {};
  for (let f = 1; f <= 4; f++) {
    const t = V[`/fx/${f}/type`], Tt = FX.TIPOS[t];
    if (!Tt) { res('aviso', `FX ${f}: tipo ${t ?? '—'} desconocido para la app.`); continue; }
    const dist = Tt.p.map((p, k) => [k + 1, p, T[`/fx/${f}/par/${pad2(k + 1)}`]]).filter(([, p, tc]) => tc && tc !== p[5]);
    crudo.efectos[f] = { tipo: t, id: Tt.id, distintos: dist.map(([k, p, tc]) => [k, p[0], p[5], tc]) };
    res(dist.length ? 'aviso' : 'ok', `FX ${f} (${Tt.n}): ${dist.length ? `${dist.length} de ${Tt.p.length} parámetros con otro tipo en la consola` : `los ${Tt.p.length} parámetros tienen el tipo que espera la app`}.`,
      dist.slice(0, 6).map(([k, p, tc]) => `par/${pad2(k)} ${p[0]}: app '${p[5]}', consola '${tc}'`));
  }

  V0 = {};
  for (const a of [...lista, '/-stat/rta/source']) if (V[a] !== undefined) V0[a] = V[a];
  crudo.valores = V0;
  crudo.tipos = Object.fromEntries(Object.keys(V0).map((a) => [a, T[a]]));
  // Copia en formato de escena de la app: sirve para --restaurar y se puede subir en Escenas.
  fs.mkdirSync(DIR, { recursive: true });
  const valores = Object.fromEntries(Object.entries(V0).filter(([a]) => !a.startsWith('/-')));
  fs.writeFileSync(path.join(DIR, 'copia-consola.json'), JSON.stringify({
    formato: 'xr18-web-escena', version: 1, nombre: 'Copia antes de las pruebas', fecha: new Date().toISOString(),
    consola: crudo.consola.nombre, valores, tipos: Object.fromEntries(Object.keys(valores).map((a) => [a, T[a]])),
  }, null, 1));
  info(`Copia de la consola guardada (${Object.keys(valores).length} parámetros): ${path.join(DIR, 'copia-consola.json')}`);

  // Resumen legible de DCA y grupos de mute (para revisar que la app los entiende).
  const dca = [1, 2, 3, 4].map((d) => {
    const miembros = [];
    for (let c = 1; c <= 16; c++) if ((V0[`/ch/${pad2(c)}/grp/dca`] ?? 0) & (1 << (d - 1))) miembros.push(c);
    return `DCA ${d} "${V0[`/dca/${d}/config/name`] ?? '?'}": ${V0[`/dca/${d}/on`] === 0 ? 'mute' : 'on'}, fader ${r1(dbFader(V0[`/dca/${d}/fader`] ?? 0))} dB, canales ${miembros.join(',') || '—'}`;
  });
  const mute = [1, 2, 3, 4].map((g) => {
    const miembros = [];
    for (let c = 1; c <= 16; c++) if ((V0[`/ch/${pad2(c)}/grp/mute`] ?? 0) & (1 << (g - 1))) miembros.push(c);
    return `Grupo de mute ${g}: ${V0[`/config/mute/${g}`] ? 'ACTIVO' : 'inactivo'}, canales ${miembros.join(',') || '—'}`;
  });
  info('Así ve la app los DCA y grupos de mute (compáralo con la consola):');
  for (const l of [...dca, ...mute]) info('  ' + l);
  info('Enlaces de mezclas: ' + ['1-2', '3-4', '5-6'].map((p) => `${p} ${V0['/config/buslink/' + p] ? 'enlazadas' : 'separadas'}`).join(' · '));
  info(`Fuente del RTA ahora: /-stat/rta/source = ${fmt(V0['/-stat/rta/source'])} · /-prefs/rta/source = ${fmt(V0['/-prefs/rta/source'])}`);
}

// ---------------------------------------------------------------- 3. Medidores y señal
const SENAL = -55, SILENCIO = -80;
let S = null;       // canal (o aux) con señal para las pruebas de audio
let REF = null;     // otro canal con la misma música (p. ej. el otro lado en estéreo): referencia que no cambia
let TC = null;      // canal en silencio para las pruebas de escritura
let niveles = [];

async function medidores() {
  seccion(3, 'Medidores, RTA y señal');
  suscribir();
  await esperar(400);
  const fuentes = new Set();
  const poll = setInterval(() => leer('/-stat/rta/source', 200).then((a) => a && fuentes.add(a.value)), 300);
  const { m1, m3, m4 } = await medir(3000);
  clearInterval(poll);
  const n1 = m1[0]?.length, n4 = m4[0]?.length;
  crudo.medidores = { m1PorSeg: m1.length / 3, m4PorSeg: m4.length / 3, valoresM1: n1, valoresM4: n4 };
  res(m1.length > 20 && n1 >= 38 ? 'ok' : 'fallo', `/meters/1: ${(m1.length / 3).toFixed(1)} por segundo, ${n1 ?? 0} valores (se esperan ~20/s y 40).`);
  res(m4.length > 10 && n4 >= 100 ? 'ok' : 'fallo', `/meters/4 (RTA): ${(m4.length / 3).toFixed(1)} por segundo, ${n4 ?? 0} bandas (se esperan 100).`);
  // /meters/3 (efectos): por FX, 2 de entrada, 10 internos y 2 de salida. El editor de efectos usa entrada y salida;
  // los internos (¿reducción de ganancia?) se guardan para ver qué significan con cada efecto.
  const n3 = m3[0]?.length;
  res(m3.length > 10 && n3 >= 56 ? 'ok' : 'fallo', `/meters/3 (efectos): ${(m3.length / 3).toFixed(1)} por segundo, ${n3 ?? 0} valores (se esperan 56: 4 efectos × 14).`);
  if (n3 >= 56) {
    crudo.medidoresEfectos = [1, 2, 3, 4].map((f) => {
      const o = (f - 1) * 14, l = (i) => Math.round(nivel(m3, o + i) * 10) / 10;
      return { fx: f, tipo: FX.nombre(V0[`/fx/${f}/type`]), entrada: [l(0), l(1)], internos: Array.from({ length: 10 }, (_, i) => l(2 + i)), salida: [l(12), l(13)] };
    });
    const activos = crudo.medidoresEfectos.filter((e) => Math.max(...e.entrada) > SENAL);
    info(`Medidores de efectos: ${activos.length ? activos.map((e) => `FX ${e.fx} (${e.tipo}) entrada ${Math.max(...e.entrada)} dB, salida ${Math.max(...e.salida)} dB`).join(' · ') : 'ningún efecto recibe señal ahora (es normal si no hay envíos a los FX)'}.`);
  }
  if (fuentes.size > 1) res('aviso', `La fuente del RTA cambió sola durante la medida (${[...fuentes].join(', ')}): otro programa la está moviendo (¿el servidor normal con el detector de acoples, X AIR Edit, la MIX-APP?). Ciérralo y repite.`);

  niveles = (m1[0] || []).map((_, i) => nivel(m1, i));
  crudo.niveles = niveles.map((v) => Math.round(v * 10) / 10);
  const nombre = (c) => V0[`/ch/${pad2(c)}/config/name`] || '';
  const conSenal = [];
  for (let c = 1; c <= 16; c++) if (niveles[c - 1] > SENAL) conSenal.push(c);
  const auxSenal = Math.max(niveles[16] ?? -200, niveles[17] ?? -200) > SENAL;
  info('Canales con señal: ' + (conSenal.map((c) => `${c}${nombre(c) ? ' ' + nombre(c) : ''} (${r1(niveles[c - 1])} dB)`).join(', ') || 'ninguno') + (auxSenal ? ` · Aux (${r1(niveles[16])} dB)` : ''));
  info('Mezclas: ' + [1, 2, 3, 4, 5, 6].map((b) => `${b}: ${r1(niveles[25 + b])}`).join(' · ') + ` · Main L/R: ${r1(niveles[36])}/${r1(niveles[37])} dB`);
  const serie = (i) => m1.map((f) => f[i]);
  const corr = (a, b) => {
    const n = Math.min(a.length, b.length), ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
    let sab = 0, saa = 0, sbb = 0;
    for (let k = 0; k < n; k++) { sab += (a[k] - ma) * (b[k] - mb); saa += (a[k] - ma) ** 2; sbb += (b[k] - mb) ** 2; }
    return sab / Math.sqrt(saa * sbb + 1e-12);
  };
  // Mejor un par que lleve la misma música (estéreo): el otro canal sirve de referencia que no se toca.
  let par = null;
  for (const a of conSenal) for (const b of conSenal) if (a < b) { const r = corr(serie(a - 1), serie(b - 1)); if (r > 0.9 && (!par || r > par.r)) par = { a, b, r }; }
  if (par) { const c = niveles[par.a - 1] >= niveles[par.b - 1] ? par.a : par.b; conSenal.sort((x, y) => (x === c ? -1 : y === c ? 1 : 0)); }
  else conSenal.sort((a, b) => niveles[b - 1] - niveles[a - 1]);
  if (conSenal.length) {
    const c = conSenal[0];
    S = { canal: c, base: '/ch/' + pad2(c), rta: c - 1, meter: c - 1, nombre: `Canal ${c}${nombre(c) ? ' (' + nombre(c) + ')' : ''}` };
  } else if (auxSenal) S = { canal: 0, base: '/rtn/aux', rta: 16, meter: 16, nombre: 'Aux' };
  res(S ? 'ok' : 'aviso', S ? `Señal para las pruebas de audio: ${S.nombre}.` : 'No hay señal en ningún canal: las pruebas con señal se saltarán (pon música por una entrada y repite).');
  // Referencia: el canal con señal que más se parece a S en el tiempo (la música varía; comparar con una
  // referencia que no se toca cancela esas variaciones).
  if (S) {
    const cands = [...conSenal.map((c) => c - 1), ...(auxSenal ? [16, 17] : [])].filter((i) => i !== S.meter)
      .map((i) => ({ i, r: corr(serie(S.meter), serie(i)) })).sort((a, b) => b.r - a.r);
    crudo.correlaciones = cands.map((x) => [x.i, Math.round(x.r * 100) / 100]);
    if (cands[0]?.r > 0.9) REF = cands[0].i;
    info(REF != null ? `Referencia para medir: ${REF < 16 ? 'canal ' + (REF + 1) : 'Aux'} (se mueve igual que ${S.nombre}, r = ${cands[0].r.toFixed(2)}).`
      : 'Ningún otro canal lleva la misma música: la ganancia se medirá sin referencia (si sale dudoso, pon la música en estéreo en dos canales).');
  }

  for (let c = 16; c >= 1 && !TC; c--) if (niveles[c - 1] < SILENCIO && c !== S?.canal) TC = c;
  info(TC ? `Canal en silencio para las pruebas de escritura: ${TC}${nombre(TC) ? ' (' + nombre(TC) + ')' : ''}.` : 'No hay ningún canal en silencio: solo se probarán cambios inaudibles (nombres, colores, pasos mínimos).');
  crudo.senal = { S, TC, REF };
}

// ---------------------------------------------------------------- 4. La app con la consola
let estadoApp = {};
let vistaApp = null; // qué mezclas se ofrecen y qué tiras ve cada una (lo manda el servidor)
const eventos = { update: 0, asistente: [], acoples: [], analisis: 0 };
let cerrarSse = null;

async function arrancarServidor() {
  seccion(4, 'La app (servidor) con la consola');
  for (const p of [8080, 80]) {
    const r = await api('GET', '/api/servidor', undefined, { puerto: p, timeout: 1000 });
    if (r.status === 200 && r.json?.version) res('aviso', `El servidor normal de la app está en marcha (puerto ${p}). Mejor ciérralo durante la prueba: si su detector de acoples está activo, mueve el RTA.`);
  }
  const tmp = TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xr18-prueba-'));
  let cfg = {};
  for (const f of ['config.json', 'config.ejemplo.json']) { try { cfg = JSON.parse(fs.readFileSync(path.join(RAIZ, f), 'utf8').replace(/^﻿/, '')); break; } catch { /* siguiente */ } }
  cfg = { ...cfg, pinTecnico: PIN, nombreRed: NOMBRE_RED };
  delete cfg.audioUSB;
  const log = fs.createWriteStream(path.join(DIR, 'servidor.log'));
  // Arranca el servidor de prueba: con la IP que encontró esta prueba o, si ipFija es '', buscando la consola
  // solo (autodescubrimiento, como un config.json con "ipMezcladora" vacío). Espera hasta 20 s a que conecte.
  async function lanzar(ipFija) {
    const c = { ...cfg, ipMezcladora: ipFija };
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify(c, null, 2));
    crudo.configPrueba = { ...c, pinTecnico: '(aleatorio)' };
    const env = { ...process.env, XR_CONFIG: path.join(tmp, 'config.json'), XR_DATOS: path.join(tmp, 'datos.json'), XR_ESCENAS: path.join(tmp, 'escenas'), PORT: '80' };
    delete env.XR_IP;
    if (ipFija) env.XR_IP = ipFija;
    log.write(`\n[arranque con ${ipFija ? 'IP fija ' + ipFija : 'autodescubrimiento'}]\n`);
    servidor = spawn(process.execPath, [path.join(RAIZ, 'server.js')], { cwd: RAIZ, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const puerto = new Promise((ok) => {
      const ver = (d) => {
        log.write(d);
        const m = String(d).match(/Servidor: http:\/\/localhost(?::(\d+))?\/servidor/);
        if (m) ok(m[1] ? Number(m[1]) : 80);
      };
      servidor.stdout.on('data', ver);
      servidor.stderr.on('data', ver);
      servidor.on('exit', (code) => { log.write(`\n[salió con código ${code}]\n`); ok(0); });
    });
    PUERTO_WEB = await Promise.race([puerto, esperar(15000).then(() => 0)]);
    if (!PUERTO_WEB) return { arranco: false };
    let st = null;
    for (let i = 0; i < 40; i++) {
      st = (await api('GET', '/api/servidor')).json;
      if (st?.consola?.conectada) break;
      await esperar(500);
    }
    return { arranco: true, st, conecto: !!st?.consola?.conectada };
  }
  async function pararServidor() {
    if (!servidor || servidor.exitCode !== null) return;
    const fin = new Promise((ok) => servidor.once('exit', ok));
    servidor.kill();
    await Promise.race([fin, esperar(3000)]);
  }
  const t0 = Date.now();
  // Primero con la IP fija (lo más directo); si no conecta, como tu servidor normal sin IP configurada.
  const ipFija = ARGS.ip || IP;
  let r = await lanzar(ipFija);
  if (!r.arranco) { res('fallo', 'El servidor de la app no arrancó (mira servidor.log).'); return false; }
  info(`Servidor de prueba en el puerto ${PUERTO_WEB}${PUERTO_WEB === 80 ? '' : ' (el 80 no estaba disponible)'}, nombre ${NOMBRE_RED}.local.`);
  if (!r.conecto) {
    const seg = () => Math.round((Date.now() - t0) / 1000);
    await diagnosticoServidor(r.st, seg());
    // Segundo intento igual que el primero: así se sabe si es cuestión de tiempo o de tener la IP fija.
    info('Se prueba otra vez igual (con la IP fija)…');
    await pararServidor();
    r = await lanzar(ipFija);
    crudo.reintentos = { igual: { conecto: r.conecto, seg: seg() } };
    if (r.conecto) res('aviso', `Con la misma IP fija conectó al segundo intento, a los ${seg()} s: es cuestión de tiempo, no de la configuración.`);
    else if (encontradas.size === 1) {
      await diagnosticoServidor(r.st, seg());
      info('Se prueba buscando la consola sola (autodescubrimiento, como un config.json sin IP)…');
      await pararServidor();
      r = await lanzar('');
      crudo.reintentos.sola = { conecto: r.conecto, seg: seg() };
      if (r.conecto) res('aviso', `Con la IP fija falló dos veces y buscándola sola conectó (a los ${seg()} s): deja "ipMezcladora" vacío en config.json.`);
    }
  }
  const st = r.st;
  if (!r.conecto) { res('fallo', 'El servidor no llegó a conectar con la consola en 20 s.'); return false; }
  res('ok', `El servidor conectó con la consola en ${((Date.now() - t0) / 1000).toFixed(1)} s (firmware que lee: ${st.consola.firmware || '?'}).`);

  // Estado completo: el que llega al abrir la vista del técnico.
  let init = null;
  const clave = (await api('POST', '/api/login', {}, { pin: true })).json?.k || '';
  cerrarSse = sse(`/api/events?tecnico=1&cid=pruebaauto&k=${clave}`, (ev, d) => {
    if (ev === 'init') { init = d; estadoApp = { ...d.state }; if (d.config?.ocultos) vistaApp = { mezclas: d.config.mezclas, ocultos: d.config.ocultos }; }
    if (ev === 'vista') vistaApp = d;
    if (ev === 'update') { eventos.update++; Object.assign(estadoApp, d); }
    if (ev === 'asistente') eventos.asistente.push(d);
    if (ev === 'acoples') eventos.acoples.push(d);
    if (ev === 'analisis') eventos.analisis++;
  });
  const esperadas = Object.keys(TIPOS_APP).filter((a) => V0[a] !== undefined);
  let antes = -1, quieto = 0;
  const t1 = Date.now();
  while (Date.now() - t1 < 25000) {
    await esperar(500);
    const n = esperadas.filter((a) => estadoApp[a] !== undefined).length;
    if (n === esperadas.length) break;
    if (n === antes) { if (++quieto >= 6) break; } else quieto = 0;
    antes = n;
  }
  if (!init) { res('fallo', 'La vista del técnico no recibió el estado inicial (SSE).'); return false; }
  const faltan = esperadas.filter((a) => estadoApp[a] === undefined);
  const distintos = esperadas.filter((a) => estadoApp[a] !== undefined && !iguales(estadoApp[a], V[a], 0.002));
  crudo.estadoApp = { esperadas: esperadas.length, faltan, distintos: distintos.map((a) => [a, estadoApp[a], V[a]]) };
  res(faltan.length ? 'aviso' : 'ok', `La app tiene ${esperadas.length - faltan.length} de ${esperadas.length} parámetros de la consola${faltan.length ? ` (faltan ${faltan.length}: ${faltan.slice(0, 4).join(', ')}${faltan.length > 4 ? '…' : ''})` : ''}.`);
  if (distintos.length) res('aviso', `${distintos.length} valores de la app no coinciden con la consola:`, distintos.slice(0, 6).map((a) => `${a}: app ${fmt(estadoApp[a])}, consola ${fmt(V[a])}`));

  // mDNS (mezcla.local) en esta red.
  const md = st.mdns || {};
  crudo.mdns = { estado: md };
  if (!md.activo) res('fallo', `mDNS no está activo: ${md.error || 'sin motivo'}.`, process.platform === 'darwin' ? ['En el Mac puede chocar con el mDNS del sistema; en Windows es distinto.'] : []);
  else if (process.platform === 'darwin') {
    const ip = await resolverMdns(`${NOMBRE_RED}.local`);
    const mia = crudo.redMac?.ip;
    crudo.mdns.resuelto = ip;
    const st2 = (await api('GET', '/api/servidor')).json;
    crudo.mdns.respuestas = st2?.mdns?.respuestas;
    if (!ip) res('fallo', `${NOMBRE_RED}.local no se resuelve en este Mac (dns-sd).`, [st2?.mdns?.respuestas
      ? `La app sí recibió ${st2.mdns.respuestas} preguntas y respondió: la respuesta no llega (¿cortafuegos del Mac?).`
      : 'La pregunta no llegó a la app: el multicast no pasa o el puerto 5353 lo acapara otro programa.']);
    else res(ip === mia ? 'ok' : 'aviso', `${NOMBRE_RED}.local → ${ip}${ip === mia ? ' (la IP del Mac en la red de la consola)' : ` (se esperaba ${mia || 'la IP en la red de la consola'})`}.`,
      ['Esto se resuelve dentro del propio Mac; la prueba real es con un teléfono (al final).']);
  } else res('omitido', 'Comprobación de mDNS solo en macOS.');

  // Permisos (sin cambiar nada).
  const sinPin = await api('POST', '/api/set', { addr: '/headamp/01/gain', value: V0['/headamp/01/gain'] ?? 0.5 });
  const malPin = await api('POST', '/api/login', {}, { pin: false });
  const conPin = await api('POST', '/api/login', {}, { pin: true });
  const ok = sinPin.status === 403 && malPin.status === 403 && conPin.status === 200 && !!conPin.json?.k;
  res(ok ? 'ok' : 'fallo', `Permisos: músico sin PIN no puede tocar ganancias (${sinPin.status}), login sin PIN ${malPin.status}, con PIN ${conPin.status}.`);
  return true;
}

// El servidor no conecta pero esta prueba sí habla con la consola: ¿por qué? Se compara con una consulta desde
// un socket nuevo de este mismo proceso y desde un proceso aparte (como el servidor), y con lo que cuenta el servidor.
function sondaHija() {
  const codigo = `const d=require('dgram'),{oscMessage:o,parseOsc:p}=require(${JSON.stringify(path.join(RAIZ, 'osc'))});`
    + `const s=d.createSocket('udp4');s.on('message',(b,r)=>{console.log('ok '+r.address+' '+(p(b)||{}).address);process.exit(0)});`
    + `s.on('error',e=>{console.log('error '+(e.code||e.message));process.exit(1)});`
    + `s.bind(0,()=>{for(let i=0;i<3;i++)setTimeout(()=>s.send(o('/xinfo'),${PUERTO_XR},${JSON.stringify(IP)},e=>e&&console.log('error '+(e.code||e.message))),i*400)});`
    + `setTimeout(()=>{console.log('sin respuesta');process.exit(2)},2500);`;
  return new Promise((ok) => {
    let salida = '';
    const h = spawn(process.execPath, ['-e', codigo], { stdio: ['ignore', 'pipe', 'pipe'] });
    h.stdout.on('data', (d) => (salida += d));
    h.stderr.on('data', (d) => (salida += d));
    h.on('exit', () => ok(salida.trim().split('\n')[0] || 'sin salida'));
  });
}
function sondaPropia() {
  return new Promise((ok) => {
    const s2 = dgram.createSocket('udp4');
    let cerrado = false, err = '';
    const fin = (r) => { if (cerrado) return; cerrado = true; clearTimeout(t); try { s2.close(); } catch { /* ya cerrado */ } ok(r); };
    s2.on('message', (b, r) => fin(`ok ${r.address}`));
    s2.on('error', (e) => fin('error ' + (e.code || e.message)));
    s2.bind(0, () => { for (let i = 0; i < 3; i++) setTimeout(() => { if (!cerrado) s2.send(oscMessage('/xinfo'), PUERTO_XR, IP, (e) => { if (e) err = 'error ' + (e.code || e.message); }); }, i * 400); });
    const t = setTimeout(() => fin(err || 'sin respuesta'), 2500);
  });
}
async function diagnosticoServidor(st, seg) {
  const u = st?.consola?.udp;
  // ¿La conexión de esta prueba sigue viva en este mismo momento? Distingue un fallo de la red de uno de los programas nuevos.
  const antes = new Map(erroresEnvio);
  const [viva, m] = await Promise.all([leer('/lr/mix/fader', 1000), medir(1000)]);
  const errPropios = [...erroresEnvio].filter(([k, n]) => n > (antes.get(k) || 0)).map(([k]) => k);
  const propia = await sondaPropia();
  const hija = await sondaHija();
  const orden = (c, a) => { try { return execFileSync(c, a, { timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch (e) { return String(e.stderr || e.message).trim(); } };
  const mac = process.platform === 'darwin';
  const arp = mac ? orden('/usr/sbin/arp', ['-n', IP]) : '', ruta = mac ? orden('/sbin/route', ['-n', 'get', IP]).replace(/\s+/g, ' ') : '';
  const log = (() => { try { return fs.readFileSync(path.join(DIR, 'servidor.log'), 'utf8').split('\n').filter((l) => /UDP|Conectado|Buscando|rror/.test(l)).slice(-6); } catch { return []; } })();
  const sigue = !!viva || m.m1.length > 0;
  (crudo.servidorSinConexion ||= []).push({ seg, ipServidor: st?.consola?.ip, ipPrueba: IP, udp: u, conexionPrueba: { responde: !!viva, medidores: m.m1.length, errores: errPropios }, sondaPropia: propia, sondaHija: hija, arp, ruta, log });
  const lista = (o) => Object.entries(o || {}).map(([k, n]) => `${k} ×${n}`).join(', ');
  const d = [
    `IP que usa el servidor: ${st?.consola?.ip || '—'} · la de la prueba: ${IP} · ${seg} s después de empezar.`,
    u ? `El servidor mandó ${u.enviados} mensajes y recibió ${u.recibidos} de la consola${Object.keys(u.deOtros).length ? `; ignoró los de ${Object.keys(u.deOtros).join(', ')}` : ''}${lista(u.errores) ? `; errores al enviar: ${lista(u.errores)}` : ''}. Broadcast: ${u.broadcast?.enviados ?? '—'} enviados${lista(u.broadcast?.errores) ? `, errores: ${lista(u.broadcast.errores)}` : ''}.` : 'El servidor no informa de sus envíos (versión antigua).',
    `Conexión que ya tenía abierta esta prueba: ${viva ? 'responde' : 'no responde'}, ${m.m1.length} medidores en 1 s${errPropios.length ? `, errores: ${errPropios.join(', ')}` : ''}.`,
    `Conexión nueva en esta prueba: ${propia}. En un programa aparte, como el servidor: ${hija}.`,
    ...(mac ? [`arp: ${arp}`, `ruta: ${ruta}`] : []),
    ...log.map((l) => 'servidor.log: ' + l.trim()),
  ];
  let causa;
  if (u && Object.keys(u.deOtros).length) causa = 'la consola responde desde otra IP que la configurada en el servidor.';
  else if (!sigue) causa = 'la consola tampoco responde a esta prueba: la red (WiFi, router o consola) se ha cortado para todos.';
  else if (propia.startsWith('ok') && hija.startsWith('ok')) causa = 'las consultas sueltas sí llegan: el problema está en el servidor.';
  else if (propia.startsWith('ok')) causa = 'la red va bien, pero los programas nuevos no pueden enviar a la consola. Lo más probable es el permiso «Red local» de macOS (Ajustes del sistema → Privacidad y seguridad → Red local) de la app desde la que lanzas la prueba.';
  else causa = 'la red va bien para la conexión que ya estaba abierta, pero no para las nuevas. No es la WiFi: o macOS las bloquea o la consola no acepta más.';
  res('aviso', 'El servidor no conecta: ' + causa, d);
}

function resolverMdns(nombre) {
  return new Promise((ok) => {
    let s = '', fin = false;
    let p;
    try { p = spawn('dns-sd', ['-G', 'v4', nombre]); } catch { ok(null); return; }
    const terminar = (v) => { if (fin) return; fin = true; try { p.kill(); } catch { /* ya terminó */ } ok(v); };
    p.stdout.on('data', (d) => {
      s += d;
      const m = s.match(new RegExp(nombre.replace(/\./g, '\\.') + '\\.?\\s+(\\d+\\.\\d+\\.\\d+\\.\\d+)'));
      if (m) terminar(m[1]);
    });
    p.on('error', () => terminar(null));
    setTimeout(() => terminar(null), 5000);
  });
}

// ---------------------------------------------------------------- 5. Escrituras desde la app
function casosEscritura() {
  const L = [];
  const add = (addr, nuevo, nota = '') => { if (V0[addr] === undefined || nuevo === undefined || iguales(nuevo, V0[addr], 1e-6)) return; L.push({ addr, nuevo, nota }); };
  const paso = (addr, d = 0.06) => { const o = V0[addr]; if (typeof o === 'number') add(addr, Math.round((o + d <= 1 ? o + d : o - d) * 10000) / 10000); };
  const alterna = (addr) => add(addr, V0[addr] ? 0 : 1);
  const sig = (addr, n) => add(addr, ((V0[addr] ?? 0) + 1) % n);
  const nombre = (addr) => add(addr, V0[addr] === 'PRUEBA' ? 'PRUEBA2' : 'PRUEBA');
  // Inaudibles en cualquier caso: nombres, colores y pasos mínimos.
  for (const b of ['/ch/01', '/rtn/aux', '/rtn/1', '/bus/1', '/fxsend/1']) { nombre(b + '/config/name'); sig(b + '/config/color', 16); }
  nombre('/dca/1/config/name'); sig('/dca/1/config/color', 16);
  for (const a of ['/lr/mix/fader', '/bus/1/mix/fader', '/fxsend/1/mix/fader', '/rtn/aux/mix/01/level', '/rtn/1/mix/01/level', '/rtn/aux/mix/fader']) paso(a, 0.01);
  paso('/lr/mix/pan', 0.02);
  // EQ de salida: frecuencia y Q de una banda a 0 dB no se oyen.
  for (const base of ['/lr', '/bus/1']) {
    const n = [2, 3, 4, 5].find((k) => Math.abs((V0[`${base}/eq/${k}/g`] ?? 0) - 0.5) < 0.005 && [2, 3].includes(V0[`${base}/eq/${k}/type`]));
    if (n) { paso(`${base}/eq/${n}/f`, 0.03); paso(`${base}/eq/${n}/q`, 0.05); add(`${base}/eq/${n}/type`, V0[`${base}/eq/${n}/type`] === 2 ? 3 : 2); }
  }
  // Canal en silencio: todo lo demás que escribe la app.
  if (TC) {
    const c = '/ch/' + pad2(TC);
    alterna(c + '/mix/on'); paso(c + '/mix/fader'); paso(c + '/mix/pan', 0.04); alterna(c + '/mix/lr');
    paso(c + '/mix/01/level'); paso(c + '/mix/01/pan', 0.04); paso(c + '/mix/07/level');
    alterna(c + '/preamp/invert'); alterna(c + '/preamp/hpon'); paso(c + '/preamp/hpf');
    paso(`/headamp/${pad2(TC)}/gain`, 0.03);
    alterna(c + '/gate/on'); sig(c + '/gate/mode', 5); for (const k of ['thr', 'range', 'attack', 'hold', 'release']) paso(`${c}/gate/${k}`);
    alterna(c + '/dyn/on'); sig(c + '/dyn/ratio', 12); alterna(c + '/dyn/auto'); paso(c + '/dyn/knee', 0.2); for (const k of ['thr', 'mgain', 'attack', 'release', 'mix']) paso(`${c}/dyn/${k}`, 0.1);
    alterna(c + '/eq/on'); for (const n of [1, 2, 3, 4]) { sig(`${c}/eq/${n}/type`, 6); paso(`${c}/eq/${n}/f`); paso(`${c}/eq/${n}/g`); paso(`${c}/eq/${n}/q`); }
    add(c + '/grp/dca', (V0[c + '/grp/dca'] ?? 0) ^ 8, 'añade/quita el DCA 4');
    add(c + '/grp/mute', (V0[c + '/grp/mute'] ?? 0) ^ 8, 'añade/quita el grupo de mute 4');
    alterna(`/-stat/solosw/${pad2(TC)}`);
  }
  // DCA y grupos de mute: solo si no afectan a ningún canal con señal.
  const libre = (campo, bit) => { for (let k = 1; k <= 16; k++) if (((V0[`/ch/${pad2(k)}/grp/${campo}`] ?? 0) & (1 << bit)) && niveles[k - 1] > SILENCIO) return false; return true; };
  const d = [1, 2, 3, 4].find((x) => libre('dca', x - 1));
  if (d) { alterna(`/dca/${d}/on`); paso(`/dca/${d}/fader`); }
  const g = [1, 2, 3, 4].find((x) => libre('mute', x - 1));
  if (g) alterna(`/config/mute/${g}`);
  // Salidas: la EQ gráfica no suena mientras la paramétrica está activa; el compresor y la inserción, si están apagados.
  for (const base of ['/lr', '/bus/1']) {
    if (V0[`${base}/eq/mode`] === 0) paso(`${base}/geq/1k`, 0.05);
    if (V0[`${base}/dyn/on`] === 0) {
      for (const k of ['thr', 'hold', 'release', 'filter/f']) paso(`${base}/dyn/${k}`, 0.05);
      paso(`${base}/dyn/knee`, 0.2); // el knee va de 0 a 5 en pasos enteros: 0.05 se redondea al mismo valor
      sig(`${base}/dyn/det`, 2); sig(`${base}/dyn/env`, 2); sig(`${base}/dyn/mode`, 2); sig(`${base}/dyn/keysrc`, 23); sig(`${base}/dyn/filter/type`, 9);
    }
    if (V0[`${base}/insert/on`] === 0) sig(`${base}/insert/sel`, 5);
  }
  if (TC) {
    const c = '/ch/' + pad2(TC);
    sig(c + '/dyn/det', 2); sig(c + '/dyn/env', 2); paso(c + '/dyn/hold'); sig(c + '/dyn/keysrc', 23); paso(c + '/dyn/filter/f');
    if (V0[c + '/insert/on'] === 0) sig(c + '/insert/sel', 9);
  }
  // Efectos: un parámetro decimal y uno entero de un efecto cuyo retorno no suena (el tipo de efecto no se cambia).
  for (let f = 1; f <= 4; f++) {
    const Tt = FX.TIPOS[V0[`/fx/${f}/type`]];
    if (!Tt || Tt.g || Math.max(niveles[16 + 2 * f] ?? -200, niveles[17 + 2 * f] ?? -200) > SILENCIO) continue;
    const kf = Tt.p.findIndex((p) => p[5] === 'f'), ki = Tt.p.findIndex((p) => p[5] === 'i' && p[1] === 0);
    if (kf >= 0) paso(`/fx/${f}/par/${pad2(kf + 1)}`, 0.05);
    if (ki >= 0) { const p = Tt.p[ki]; sig(`/fx/${f}/par/${pad2(ki + 1)}`, p[6] ? FX.OPC[p[6]].length : p[2] + 1); }
    break;
  }
  // Ruteo Ultranet: la salida 16 cambia de fuente y de punto un momento.
  sig(UN.dir(UN.SALIDAS, 'src'), UN.FUENTES.length); sig(UN.dir(UN.SALIDAS, 'pos'), UN.PUNTOS.length);
  return { L, d, g };
}

async function escriturasApp() {
  seccion(5, 'Escrituras desde la app (se deshacen al momento)');
  // /xremote: un cambio hecho por otro cliente tiene que llegar a la app.
  const c1 = '/ch/01/config/name';
  const antes = eventos.update;
  escribir(c1, 'XREMOTE', 's');
  const t0 = Date.now();
  while (Date.now() - t0 < 2500 && estadoApp[c1] !== 'XREMOTE') await esperar(50);
  const llego = estadoApp[c1] === 'XREMOTE';
  escribir(c1, V0[c1] ?? '', 's');
  res(llego ? 'ok' : 'fallo', llego ? `Un cambio hecho desde otro programa llega a la app en ${Date.now() - t0} ms (/xremote).` : `Un cambio hecho desde otro programa no llegó a la app (/xremote). Eventos: ${eventos.update - antes}.`);
  await esperar(300);

  const { L, d, g } = casosEscritura();
  info(`${L.length} escrituras con el PIN del técnico${d ? `, incluido el DCA ${d}` : ''}${g ? ` y el grupo de mute ${g}` : ''}.`);
  const mal = [], bien = [];
  for (const k of L) {
    apuntar(k.addr);
    const r = await api('POST', '/api/set', { addr: k.addr, value: k.nuevo }, { pin: true });
    await esperar(120);
    const a = await leer(k.addr, 500);
    const v = a?.value;
    let ok = r.status === 204 && a;
    if (ok) ok = typeof k.nuevo === 'string' ? v === k.nuevo.slice(0, 12) : !iguales(v, V0[k.addr], 1e-6) && (Number.isInteger(k.nuevo) && T[k.addr] === 'i' ? v === k.nuevo : Math.abs(v - k.nuevo) < 0.035);
    (ok ? bien : mal).push(k.addr);
    if (!ok) mal[mal.length - 1] = `${k.addr} ${k.nota}: API ${r.status}, enviado ${fmt(k.nuevo)} como '${TIPOS_APP[k.addr] || T[k.addr]}', la consola tiene ${a ? fmt(v) : 'sin respuesta'} (antes ${fmt(V0[k.addr])}, tipo '${T[k.addr]}')`;
    escribir(k.addr, V0[k.addr]); // deshacer al momento
    await esperar(30);
  }
  crudo.escrituras = { bien, mal };
  res(mal.length ? 'fallo' : 'ok', `Escrituras del técnico: ${bien.length} de ${L.length} llegan a la consola con el valor correcto.`, mal);
  if (!TC) res('omitido', 'Sin canal en silencio: no se probaron mute, procesado, ganancia, grupos ni solo.');
  if (!d) res('omitido', 'Todos los DCA tienen canales con señal: no se probó su mute ni su fader.');
  if (!g) res('omitido', 'Todos los grupos de mute tienen canales con señal: no se probó activarlos.');
  res('omitido', 'Por seguridad no se prueban el 48V ni los enlaces de mezclas (solo se leen).');

  // Músico (sin PIN): su envío sí; el fader del canal no.
  const cfg = crudo.configPrueba;
  const M = (cfg.mezclas || [1])[0] || 1;
  const envio = `/rtn/aux/mix/${pad2(M)}/level`;
  const fila = [];
  // Cada móvil solo mueve la mezcla que ha elegido: antes de elegirla, no puede.
  if (V0[envio] !== undefined) {
    const antes = await api('POST', '/api/set', { addr: envio, value: V0[envio] });
    fila.push(['envío sin haber elegido mezcla (prohibido)', antes.status === 403, `${antes.status}`]);
  }
  const elige = await api('POST', '/api/mezcla', { accion: 'elegir', mix: M });
  fila.push([`elegir la mezcla ${M}`, elige.status === 200 && elige.json?.ok !== false, `${elige.status}`]);
  if (V0[envio] !== undefined) {
    const nuevo = Math.round((V0[envio] + 0.01 <= 1 ? V0[envio] + 0.01 : V0[envio] - 0.01) * 10000) / 10000;
    apuntar(envio);
    const r = await api('POST', '/api/set', { addr: envio, value: nuevo });
    await esperar(120);
    const a = await leer(envio);
    fila.push([`envío Aux → mezcla ${M}`, r.status === 204 && a && Math.abs(a.value - nuevo) < 0.006, `${r.status}`]);
    escribir(envio, V0[envio]);
  }
  const r2 = await api('POST', '/api/set', { addr: '/ch/01/mix/fader', value: V0['/ch/01/mix/fader'] ?? 0.5 });
  fila.push(['fader del canal 1 (prohibido)', r2.status === 403, `${r2.status}`]);
  const maestro = `/bus/${M}/mix/fader`;
  if (V0[maestro] !== undefined) {
    apuntar(maestro);
    const nuevo = Math.round((V0[maestro] + 0.01 <= 1 ? V0[maestro] + 0.01 : V0[maestro] - 0.01) * 10000) / 10000;
    const r = await api('POST', '/api/set', { addr: maestro, value: nuevo });
    await esperar(150);
    await leer(maestro);
    const esperado = cfg.permitirVolumenGeneral !== false ? 204 : 403;
    fila.push([`volumen general de la mezcla ${M}`, r.status === esperado, `${r.status}`]);
    escribir(maestro, V0[maestro]);
  }
  const malM = fila.filter((f) => !f[1]);
  res(malM.length ? 'fallo' : 'ok', 'Músico sin PIN: ' + fila.map((f) => `${f[0]} ${f[1] ? 'bien' : 'MAL'} (${f[2]})`).join(' · '));
}

// ---------------------------------------------------------------- 5b. Qué ve cada músico
// Solo permisos del servidor: ocultar una tira o dejar de ofrecer una mezcla y comprobar que el músico ya no
// puede mover esos envíos. Lo prohibido no debe llegar a la consola; lo permitido se deshace al momento.
async function vistaMusicos() {
  seccion('5b', 'Qué ve cada músico (permisos; no suena nada)');
  if (!vistaApp) { res('fallo', 'El servidor no mandó qué ve cada músico (evento init sin «ocultos»).'); return; }
  const M = vistaApp.mezclas[0];
  if (!M) { res('omitido', 'No hay ninguna mezcla ofrecida a los músicos: no se puede probar.'); return; }
  const envio = `/rtn/aux/mix/${pad2(M)}/level`, maestro = `/bus/${M}/mix/fader`;
  if (V0[envio] === undefined) { res('omitido', `La consola no respondió ${envio}.`); return; }
  const inicial = [...(vistaApp.ocultos?.[M] || [])];
  const otro = (v) => Math.round((v + 0.01 <= 1 ? v + 0.01 : v - 0.01) * 10000) / 10000;
  const esperarVista = async (cond) => { const t0 = Date.now(); while (Date.now() - t0 < 2500 && !cond()) await esperar(50); return cond(); };
  // El músico (sin PIN) intenta mover addr: devuelve el código y si la consola cambió (y lo deshace).
  const musico = async (addr) => {
    apuntar(addr);
    const r = await api('POST', '/api/set', { addr, value: otro(V0[addr]) });
    await esperar(150);
    const a = await leer(addr);
    const cambio = !!a && !iguales(a.value, V0[addr], 0.002);
    if (cambio) { escribir(addr, V0[addr]); await esperar(60); }
    return { st: r.status, cambio };
  };
  const filas = [];
  await api('POST', '/api/mezcla', { accion: 'elegir', mix: M });
  const sinPin = await api('POST', '/api/vista', { bus: M, ocultos: [...inicial, 'aux'] });
  filas.push(['cambiar la vista sin PIN (prohibido)', sinPin.status === 403, sinPin.status]);

  const r1 = await api('POST', '/api/vista', { bus: M, ocultos: [...new Set([...inicial, 'aux'])] }, { pin: true });
  const aviso1 = await esperarVista(() => vistaApp.ocultos?.[M]?.includes('aux'));
  filas.push([`ocultar Aux en la mezcla ${M}`, r1.status === 204 && aviso1, `${r1.status}${aviso1 ? ', aviso en vivo' : ', SIN aviso en vivo'}`]);
  const m1 = await musico(envio);
  filas.push(['el músico mueve el Aux oculto (prohibido)', m1.st === 403 && !m1.cambio, `${m1.st}${m1.cambio ? ', ¡la consola cambió!' : ''}`]);

  const r2 = await api('POST', '/api/vista', { bus: M, ocultos: inicial.filter((x) => x !== 'aux') }, { pin: true });
  await esperarVista(() => !vistaApp.ocultos?.[M]?.includes('aux'));
  const m2 = await musico(envio);
  filas.push(['el músico mueve el Aux visible', r2.status === 204 && m2.st === 204 && m2.cambio, `${m2.st}${m2.cambio ? '' : ', la consola no cambió'}`]);

  const r3 = await api('POST', '/api/vista', { bus: M, ofrecida: false }, { pin: true });
  const aviso3 = await esperarVista(() => !vistaApp.mezclas.includes(M));
  const m3 = await musico(envio);
  const m4 = V0[maestro] !== undefined ? await musico(maestro) : { st: 403, cambio: false };
  filas.push([`mezcla ${M} sin ofrecer: envío y volumen general (prohibidos)`, r3.status === 204 && aviso3 && m3.st === 403 && m4.st === 403 && !m3.cambio && !m4.cambio, `${m3.st} / ${m4.st}`]);

  await api('POST', '/api/vista', { bus: M, ofrecida: true, ocultos: inicial }, { pin: true });
  const vuelta = await esperarVista(() => vistaApp.mezclas.includes(M) && JSON.stringify(vistaApp.ocultos?.[M] || []) === JSON.stringify(inicial));
  filas.push(['la vista quedó como estaba', vuelta, vuelta ? 'sí' : 'no']);
  crudo.vista = filas;
  const mal = filas.filter((f) => !f[1]);
  res(mal.length ? 'fallo' : 'ok', `Qué ve cada músico: ${filas.length - mal.length} de ${filas.length} comprobaciones bien.`, filas.map((f) => `${f[1] ? 'bien' : 'MAL '} · ${f[0]} (${f[2]})`));
}

// ---------------------------------------------------------------- 5c. Copiar ajustes entre canales
// Como «Copiar a…» con paso alto, EQ y compresor: del canal más distinto al canal en silencio, y Deshacer.
async function copiarAjustes() {
  seccion('5c', 'Copiar ajustes a otro canal (al canal en silencio; se deshace)');
  if (!TC) { res('omitido', 'Sin canal en silencio: no se probó copiar ajustes.'); return; }
  const RE = [/\/preamp\/hp[a-z]*$/, /\/eq\/(on|[1-4]\/[a-z]+)$/, /\/dyn\/([a-z]+|filter\/(on|type|f))$/];
  const dst = '/ch/' + pad2(TC);
  const plan = (c) => {
    const src = '/ch/' + pad2(c);
    return Object.keys(estadoApp).filter((a) => a.startsWith(src + '/') && RE.some((re) => re.test(a)))
      .map((a) => ({ addr: dst + a.slice(src.length), value: estadoApp[a] }))
      .filter((x) => V0[x.addr] !== undefined && typeof x.value === 'number');
  };
  let mejor = null;
  for (let c = 1; c <= 16; c++) {
    if (c === TC) continue;
    const p = plan(c), dif = p.filter((x) => !iguales(x.value, V0[x.addr], 0.002)).length;
    if (!mejor || dif > mejor.dif) mejor = { c, p, dif };
  }
  const { c, p, dif } = mejor;
  if (!p.length) { res('fallo', 'No hay parámetros de paso alto, EQ ni compresor que copiar (¿la app no los leyó?).'); return; }
  info(`Del canal ${c} al canal ${TC}: ${p.length} parámetros, ${dif} distintos de los que tenía.`);
  for (const x of p) apuntar(x.addr);
  const r = await api('POST', '/api/aplicar', { canal: TC, cambios: p }, { pin: true });
  if (r.status !== 204) { res('fallo', `La app rechazó la copia (${r.status}) de ${p.length} parámetros.`); return; }
  await esperar(500);
  await leerLista(p.map((x) => x.addr));
  const mal1 = p.filter((x) => !iguales(V[x.addr], x.value, 0.002));
  res(mal1.length ? 'fallo' : dif ? 'ok' : 'aviso', dif
    ? `Copia: ${p.length - mal1.length} de ${p.length} parámetros del canal ${TC} quedaron como el canal ${c}.`
    : `Todos los canales tienen el mismo paso alto, EQ y compresor que el ${TC}: solo se comprobó que la copia se acepta.`,
  mal1.slice(0, 8).map((x) => `${x.addr}: ${fmt(V[x.addr])} (se copió ${fmt(x.value)})`));
  const d = await api('POST', '/api/deshacer', { canal: TC }, { pin: true });
  await esperar(500);
  await leerLista(p.map((x) => x.addr));
  const mal2 = p.filter((x) => !iguales(V[x.addr], V0[x.addr], 0.002));
  crudo.copia = { de: c, a: TC, parametros: p.length, distintos: dif, malCopia: mal1.map((x) => x.addr), malDeshacer: mal2.map((x) => x.addr) };
  res(d.status === 204 && !mal2.length ? 'ok' : 'fallo', `Deshacer la copia (${d.status}): ${p.length - mal2.length} de ${p.length} parámetros volvieron a su valor.`,
    mal2.slice(0, 8).map((x) => `${x.addr}: ${fmt(V[x.addr])} (era ${fmt(V0[x.addr])})`));
  for (const x of mal2) escribir(x.addr, V0[x.addr]);
  await esperar(200);
}

// Canal a valores de fábrica, en el canal en silencio y deshaciendo. Sin «Ganancia, 48V y entrada»: no se toca el phantom.
async function canalDeFabrica() {
  seccion('5d', 'Canal a valores de fábrica (el canal en silencio; se deshace)');
  const impar = TC && (TC % 2 ? TC : TC - 1);
  if (!TC || V0[`/config/chlink/${impar}-${impar + 1}`] === 1) { res('omitido', TC ? `El canal ${TC} está enlazado en estéreo: no se probó.` : 'Sin canal en silencio: no se probó.'); return; }
  const partes = FAB.PARTES.filter((p) => p !== 'entrada'), lista = FAB.valores(TC, partes).filter(([a]) => V0[a] !== undefined);
  for (const [a] of lista) apuntar(a);
  const mira = async (quiero) => { await esperar(300); await leerLista(lista.map(([a]) => a)); return lista.filter(([a, v]) => !iguales(V[a], quiero(a, v), 0.002)).map(([a, v]) => `${a}: ${fmt(V[a])} (se esperaba ${fmt(quiero(a, v))})`); };
  const r = await api('POST', '/api/fabrica', { canal: TC, partes }, { pin: true, timeout: 30000 });
  const mal = await mira((a, v) => v);
  res(r.status === 200 && !mal.length ? 'ok' : 'fallo', `Canal ${TC} a fábrica (${r.status}): ${lista.length - mal.length} de ${lista.length} valores en la consola.`, mal.slice(0, 8));
  const d = await api('POST', '/api/deshacer', { canal: TC }, { pin: true, timeout: 30000 });
  const mal2 = await mira((a) => V0[a]);
  res(d.status === 204 && !mal2.length ? 'ok' : 'fallo', `Deshacer (${d.status}): ${lista.length - mal2.length} de ${lista.length} valores como antes.`, mal2.slice(0, 8));
  crudo.fabrica = { canal: TC, valores: lista.length, mal, malDeshacer: mal2 };
}

// ---------------------------------------------------------------- 6. Escenas
async function escenas() {
  seccion(6, 'Escenas: guardar y cargar por UDP');
  await esperar(1000); // que la app reciba los últimos cambios antes de guardar
  const g = await api('POST', '/api/escenas', { accion: 'guardar', nombre: 'Prueba automática' }, { pin: true });
  if (g.status !== 200) { res('fallo', `No se pudo guardar la escena (${g.status} ${g.json?.error || ''}).`); return; }
  const e = (await api('GET', '/api/escenas/' + g.json.id, undefined, { pin: true })).json;
  // Los ajustes que el efecto elegido no usa valen NaN: no son valores y la escena no los guarda.
  const esperadas = Object.keys(V0).filter((a) => !a.startsWith('/-') && TIPOS_APP[a] && !sinValor(V0[a]));
  const n = Object.keys(e?.valores || {}).length;
  info('Se carga todo menos ganancias y 48V (por seguridad).');
  res(n >= esperadas.length ? 'ok' : 'aviso', `La escena guarda ${n} de ${esperadas.length} parámetros.`);

  // Se cambian nombres y colores (inaudible) y se carga la escena completa: todo tiene que volver.
  const cambiados = [];
  for (let c = 1; c <= 16; c++) {
    const b = '/ch/' + pad2(c);
    if (V0[b + '/config/name'] !== undefined) { escribir(b + '/config/name', 'ESCENA' + c, 's'); cambiados.push(b + '/config/name'); }
    if (V0[b + '/config/color'] !== undefined) { escribir(b + '/config/color', (V0[b + '/config/color'] + 1) % 16, 'i'); cambiados.push(b + '/config/color'); }
    await esperar(4);
  }
  for (let b = 1; b <= 6; b++) if (V0[`/bus/${b}/config/name`] !== undefined) { escribir(`/bus/${b}/config/name`, 'ESCENA-M' + b, 's'); cambiados.push(`/bus/${b}/config/name`); }
  await esperar(600);
  const t0 = Date.now();
  const c = await api('POST', '/api/escenas', { accion: 'cargar', id: g.json.id, partes: ['nombres', 'main', 'monitores', 'procesado', 'salidas', 'app'] }, { pin: true });
  if (c.status !== 200) { res('fallo', `No se pudo cargar la escena (${c.status} ${c.json?.error || ''}).`); return; }
  const enviados = c.json.enviados;
  // El servidor escribe, vuelve a leer y reenvía lo que falte; se espera a que lo diga en su registro.
  let comprobada = null;
  for (let k = 0; k < 120 && !comprobada; k++) {
    await esperar(250);
    comprobada = ((await api('GET', '/api/servidor')).json?.registro || []).map((x) => x.l).find((l) => l.includes('comprobada en la consola') && l.includes('Prueba automática'));
  }
  if (comprobada) info('Servidor: ' + comprobada);
  else res('aviso', 'El servidor no terminó de comprobar la escena en 30 s.');
  const { si, no } = await leerLista(esperadas.filter((a) => !a.startsWith('/headamp/')));
  const vuelta = cambiados.filter((a) => iguales(V[a], V0[a]));
  // Lo que movió otra persona durante la prueba no es un fallo de la escena, y se respeta (no se vuelve a poner).
  const movidos = new Set(ajenos.map((x) => x.addr));
  const otros = si.filter((a) => !cambiados.includes(a) && !movidos.has(a) && !iguales(V[a], V0[a], 0.002));
  crudo.escena = { enviados, ms: Date.now() - t0, restaurados: vuelta.length, cambiados: cambiados.length, distintos: otros.map((a) => [a, V[a], V0[a]]), sinRespuesta: no };
  res(vuelta.length === cambiados.length ? 'ok' : 'fallo', `Carga de escena (${enviados} parámetros): ${vuelta.length} de ${cambiados.length} cambios deshechos.`,
    cambiados.filter((a) => !iguales(V[a], V0[a])).slice(0, 8).map((a) => `${a}: quedó ${fmt(V[a])}, era ${fmt(V0[a])}`));
  res(otros.length ? 'fallo' : 'ok', otros.length ? `${otros.length} parámetros quedaron distintos tras cargar la escena:` : 'El resto de la consola quedó idéntico tras cargar la escena.',
    otros.slice(0, 10).map((a) => `${a}: ${fmt(V[a])} (era ${fmt(V0[a])}; en la escena guardada ${fmt(e?.valores?.[a])})`));
  for (const a of [...otros, ...cambiados]) if (!iguales(V[a], V0[a], 0.002)) escribir(a, V0[a]); // se deja como estaba
  await esperar(300);
}

// ---------------------------------------------------------------- 7. Analizador de la app
async function analizador() {
  seccion(7, 'Analizador: asistente de canal y detector de acoples');
  apuntar('/-stat/rta/source'); // el asistente y el detector la cambian desde la app
  if (S?.canal) {
    eventos.asistente = [];
    const r = await api('POST', '/api/asistente', { canal: S.canal, perfil: 'voz', segundos: 5 }, { pin: true });
    let fin = null;
    const t0 = Date.now();
    while (r.status === 204 && Date.now() - t0 < 15000 && !fin) { fin = eventos.asistente.find((x) => x.estado === 'listo' || x.estado === 'error'); await esperar(200); }
    crudo.asistente = fin;
    if (!fin) res('fallo', `El asistente no terminó (${r.status}).`);
    else if (fin.estado === 'error') res('aviso', `Asistente con ${S.nombre}: ${fin.error}`);
    else res('ok', `Asistente con ${S.nombre}: propone ${fin.cambios.length} cambios (no se aplican).`, fin.notas);
    info(`Espectros recibidos por la vista del técnico: ${eventos.analisis}.`);
    // Perfiles de instrumentos: uno de golpes (con puerta) y uno sostenido. Solo se proponen, no se aplican.
    for (const perfil of ['bombo', 'bombo-suave', 'bajo']) {
      eventos.asistente = [];
      let ri = null;
      for (let k = 0; k < 10; k++) { ri = await api('POST', '/api/asistente', { canal: S.canal, perfil, segundos: 5 }, { pin: true }); if (ri.status !== 409) break; await esperar(500); }
      let fi = null;
      const t1 = Date.now();
      while (ri.status === 204 && Date.now() - t1 < 15000 && !fi) { fi = eventos.asistente.find((x) => x.estado === 'listo' || x.estado === 'error'); await esperar(200); }
      (crudo.perfiles ||= {})[perfil] = fi;
      if (!fi) { res('fallo', `Perfil «${perfil}»: el asistente no terminó (${ri.status}).`); continue; }
      if (fi.estado === 'error') { res('aviso', `Perfil «${perfil}» con ${S.nombre}: ${fi.error}`); continue; }
      const tiene = (re) => fi.cambios.some((x) => re.test(x.addr));
      const partes = [tiene(/\/preamp\/hpf$/) && 'paso alto', tiene(/\/eq\/[1-4]\//) && 'bandas de EQ', tiene(/\/dyn\/thr$/) && 'compresor', tiene(/\/gate\/on$/) && 'puerta'].filter(Boolean);
      res(tiene(/\/preamp\/hpf$/) ? 'ok' : 'fallo', `Perfil ${fi.perfil} con ${S.nombre} (música, no el instrumento): ${fi.cambios.length} cambios propuestos (${partes.join(', ') || 'ninguno'}); no se aplican.`, fi.notas);
    }
  } else res('omitido', 'Asistente: hace falta señal en un canal 1-16.');

  // Detector de acoples en modo manual (solo propone): ¿recorre todas las salidas con el RTA?
  await esperar(3500); // que caduque el análisis del asistente
  await api('POST', '/api/acoples', { accion: 'config', modo: 'manual' }, { pin: true });
  const ini = await api('POST', '/api/acoples', { accion: 'iniciar' }, { pin: true });
  if (ini.status !== 204) { res('fallo', `No arrancó el detector de acoples (${ini.status}).`); return; }
  const esperadas = [31];
  for (const b of [1, 3, 5]) { esperadas.push(20 + b); if (!V0[`/config/buslink/${b}-${b + 1}`]) esperadas.push(21 + b); }
  // Con un posible acople, el detector se queda más en esa salida: se espera a que pase por todas (máx. 35 s).
  const vistas = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 35000 && !(Date.now() - t0 > 15000 && esperadas.every((x) => vistas.includes(x)))) {
    const a = await leer('/-stat/rta/source', 300);
    if (a && vistas.at(-1) !== a.value) vistas.push(a.value);
    await esperar(150);
  }
  await api('POST', '/api/acoples', { accion: 'parar' }, { pin: true });
  apuntar('/-stat/rta/source');
  const ultimo = eventos.acoples.at(-1);
  const faltan = esperadas.filter((x) => !vistas.includes(x));
  crudo.acoples = { fuentes: vistas, esperadas, lista: ultimo?.lista || [] };
  res(faltan.length ? 'fallo' : 'ok', `Detector de acoples: el RTA pasó por ${[...new Set(vistas)].join(', ')}${faltan.length ? ` · faltan ${faltan.join(', ')}` : ' (todas las salidas)'}.`);
  const det = (ultimo?.lista || []).length;
  res(det ? 'aviso' : 'ok', det ? `Detectó ${det} posibles acoples en ${Math.round((Date.now() - t0) / 1000)} s sin haberlos (con música): ${ultimo.lista.slice(0, 5).map((x) => `${x.salida} ${Math.round(x.f)} Hz`).join(', ')}.` : `Sin falsos avisos de acople durante ${Math.round((Date.now() - t0) / 1000)} s.`);
}

// ---------------------------------------------------------------- 8. Pruebas con señal (medidores y RTA)
// Alterna entre el valor base y el de prueba, mide y devuelve la diferencia (prueba - base) en dB.
// Con ref (índice de /meters/1 que el cambio no afecta), cada nivel se mide respecto a ella.
async function alternar(cambios, { ciclos = 6, ms = 800, indices = [], ref = null } = {}) {
  const dRta = [], dIdx = Object.fromEntries(indices.map((i) => [i, []]));
  const rel = (fr, v) => (ref == null ? v : v - nivel(fr.m1, ref));
  for (let k = 0; k < ciclos; k++) {
    for (const x of cambios) escribir(x.addr, x.base);
    await esperar(250);
    const a = await medir(ms);
    for (const x of cambios) escribir(x.addr, x.prueba);
    await esperar(250);
    const b = await medir(ms);
    dRta.push(rel(b, nivelRta(b.m4)) - rel(a, nivelRta(a.m4)));
    for (const i of indices) dIdx[i].push(rel(b, nivel(b.m1, i)) - rel(a, nivel(a.m1, i)));
  }
  for (const x of cambios) escribir(x.addr, V0[x.addr]);
  await esperar(200);
  return { rta: mediana(dRta), idx: Object.fromEntries(indices.map((i) => [i, mediana(dIdx[i])])), crudo: { dRta, dIdx } };
}
// Velocidad del analizador: al cortar de golpe una señal eléctrica (sin sala), lo que tarda en bajar
// el RTA o un medidor es su propio suavizado. El asistente necesita > 60 dB/s para medir la sala.
async function velocidad(cambios, idx) {
  for (const x of cambios) escribir(x.addr, x.base);
  await esperar(700);
  const serie = [];
  const f = (k, v) => serie.push({ k, t: Date.now(), v: k === 4 ? sumaPot(v) : v[idx] });
  oyentes.add(f);
  await esperar(300);
  const tc = Date.now();
  for (const x of cambios) escribir(x.addr, x.prueba);
  await esperar(900);
  oyentes.delete(f);
  for (const x of cambios) escribir(x.addr, x.base);
  const rapidez = (k) => {
    const s = serie.filter((p) => p.k === k);
    const antes = s.filter((p) => p.t < tc);
    if (!antes.length) return null;
    const l0 = potMedia(antes.map((p) => p.v));
    const fin = Math.min(...s.filter((p) => p.t > tc + 600).map((p) => p.v));
    const caida = Math.min(20, l0 - fin);
    if (!(caida >= 6)) return null;
    const p = s.find((q) => q.t >= tc && q.v <= l0 - caida * 0.9);
    return p ? Math.round((caida * 0.9) / Math.max(0.03, (p.t - tc) / 1000)) : null;
  };
  return { rta: rapidez(4), medidor: rapidez(1) };
}
const rtaFuente = async (n) => { escribir('/-stat/rta/source', n, T['/-stat/rta/source'] || 'i'); await esperar(500); };

async function conSenal() {
  seccion(8, 'Con señal: medidores y fuentes del RTA');
  if (!S) { res('omitido', 'No hay señal en ningún canal: pon música por una entrada (con ganancia normal) y repite.'); return; }
  crudo.conSenal = {};
  info(`Usando ${S.nombre}. Se oirán cortes y cambios de volumen de unos segundos.`);

  // RTA del propio canal.
  await rtaFuente(S.rta);
  const m = await medir(1500);
  const lr = nivelRta(m.m4), lm = nivel(m.m1, S.meter);
  crudo.conSenal.rtaCanal = { rta: lr, medidor: lm };
  res(lr > -90 ? 'ok' : 'fallo', `RTA con la fuente número ${S.rta} (${S.nombre}): ${r1(lr)} dB · medidor ${r1(lm)} dB (diferencia ${r1(lr - lm)} dB).`);

  if (S.canal) {
    // ¿El medidor del canal va después de la ganancia? (lo usa el asistente)
    const ga = `/headamp/${pad2(S.canal)}/gain`;
    const g0 = V0[ga];
    if (typeof g0 === 'number') {
      const g1 = Math.max(0, g0 - 6 / 72);
      const dGan = (g1 - g0) * 72;
      const r = await alternar([{ addr: ga, base: g0, prueba: g1 }], { indices: [S.meter], ref: REF, ciclos: REF != null ? 4 : 8 });
      const dm = r.idx[S.meter];
      crudo.conSenal.ganancia = { dGan, ...r };
      const sigue = (x) => x != null && Math.abs(x - dGan) < 2;
      const quieto = (x) => x != null && Math.abs(x) < 1.5;
      let txt, est;
      if (sigue(dm)) { est = 'ok'; txt = 'el medidor va después de la ganancia (lo que necesita el asistente)'; }
      else if (quieto(dm) && sigue(r.rta)) { est = 'fallo'; txt = 'el medidor NO sigue a la ganancia pero el RTA sí: el asistente mide antes de la ganancia'; }
      else if (quieto(dm) && quieto(r.rta)) { est = 'aviso'; txt = 'ni el medidor ni el RTA cambian: ¿la entrada no usa el previo (USB, línea)?'; }
      else { est = 'aviso'; txt = `resultado dudoso (la música varía demasiado${REF == null ? '; pon la música en estéreo por dos canales y repite' : ''})`; }
      res(est, `Ganancia ${r1(dGan)} dB → medidor ${r1(dm)} dB, RTA ${r1(r.rta)} dB: ${txt}.`);
    }
    // ¿El medidor del canal va antes del fader?
    const fa = S.base + '/mix/fader';
    const f0 = V0[fa];
    if (typeof f0 === 'number' && dbFader(f0) > -40) {
      const f1 = faderDb(dbFader(f0) - 6);
      const r = await alternar([{ addr: fa, base: f0, prueba: f1 }], { indices: [S.meter, 36], ref: REF, ciclos: REF != null ? 4 : 8 });
      crudo.conSenal.fader = r;
      const dm = r.idx[S.meter];
      const claro = dm != null && (Math.abs(dm) < 1.5 || Math.abs(dm + 6) < 2);
      res(claro ? 'ok' : 'aviso', `Fader −6 dB → medidor del canal ${r1(dm)} dB (${dm != null && Math.abs(dm) < 1.5 ? 'antes del fader' : dm != null && Math.abs(dm + 6) < 2 ? 'después del fader' : 'dudoso'}), RTA ${r1(r.rta)} dB (${r.rta != null && Math.abs(r.rta) < 1.5 ? 'antes del fader' : 'después del fader o dudoso'}).`);
    } else res('omitido', `Fader de ${S.nombre} muy bajo: no se prueba si el medidor va antes o después.`);
  }

  // Fuentes del RTA de las mezclas: con la fuente 20+b, cortar el envío a la mezcla b tiene que bajar el RTA.
  // Si la música entra en estéreo, se cortan los dos canales a la vez.
  const baseRef = REF == null ? null : REF < 16 ? '/ch/' + pad2(REF + 1) : '/rtn/aux';
  const bases = [...new Set([S.base, ...(baseRef ? [baseRef] : [])])];
  const filas = [];
  crudo.conSenal.mezclas = {};
  for (let b = 1; b <= 6; b++) {
    const impar = b % 2 ? b : b - 1;
    const enlazada = V0[`/config/buslink/${impar}-${impar + 1}`] === 1;
    const envios = bases.flatMap((bs) => (enlazada ? [impar, impar + 1] : [b]).map((x) => `${bs}/mix/${pad2(x)}/level`)).filter((a) => V0[a] !== undefined);
    if (!envios.length) continue;
    await rtaFuente(20 + b);
    const base = Math.max(...envios.map((a) => V0[a]), faderDb(-6));
    if (!crudo.conSenal.velocidad) {
      const v = await velocidad(envios.map((a) => ({ addr: a, base, prueba: 0 })), 25 + b);
      crudo.conSenal.velocidad = v;
      const ok = (x) => x != null && x >= 60;
      res(v.rta == null ? 'aviso' : ok(v.rta) ? 'ok' : 'aviso', `Velocidad del analizador al cortar una señal: RTA ${v.rta ?? '—'} dB/s, medidor ${v.medidor ?? '—'} dB/s ` +
        (v.rta == null ? '(no se pudo medir).' : ok(v.rta) ? '(rápido: el asistente puede medir la sala).' : '(lento: el asistente no podrá medir la reverberación de la sala).'));
    }
    const r = await alternar(envios.map((a) => ({ addr: a, base, prueba: 0 })), { ciclos: 3, indices: [25 + b], ref: S.meter });
    crudo.conSenal.mezclas[b] = { enlazada, ...r };
    const dR = r.rta, dB = r.idx[25 + b];
    // El RTA tiene su propio suelo: si la mezcla cae 10 dB o más, basta con que el RTA baje 4 dB.
    const ve = dR != null && (dR < -6 || (dR < -4 && dB != null && dB < -10));
    let est = ve ? 'ok' : dB != null && dB < -6 ? 'fallo' : 'aviso';
    const motivo = ve ? 'coincide' : dB != null && dB < -6 ? `NO coincide (la mezcla ${b} sí cambió)`
      : dB != null && dB < -1.5 ? `sin confirmar: la mezcla ${b} bajó poco (otros canales le envían la misma música)`
        : `sin confirmar: la mezcla ${b} no cambió (¿fader o mute del bus, envío pre/post?)`;
    filas.push([est, `Fuente ${20 + b} = Mezcla ${b}${enlazada ? ' (enlazada)' : ''}: RTA ${r1(dR)} dB, medidor de la mezcla ${r1(dB)} dB → ${motivo}`]);
  }
  for (const [est, t] of filas) res(est, t);

  // Main LR = 31: quitar el canal del Main tiene que bajar el RTA.
  const lrA = S.base + '/mix/lr';
  if (V0[lrA] === 1 && V0[S.base + '/mix/on'] === 1 && dbFader(V0['/lr/mix/fader'] ?? 0) > -60 && dbFader(V0[S.base + '/mix/fader'] ?? 0) > -40) {
    await rtaFuente(31);
    const quitar = bases.map((bs) => bs + '/mix/lr').filter((a) => V0[a] === 1);
    const r = await alternar(quitar.map((a) => ({ addr: a, base: 1, prueba: 0 })), { ciclos: 3, indices: [36, 37], ref: S.meter });
    crudo.conSenal.main = r;
    res(r.rta != null && r.rta < -6 ? 'ok' : r.idx[36] < -6 ? 'fallo' : 'aviso', `Fuente 31 = Main LR: RTA ${r1(r.rta)} dB, medidor del Main ${r1(r.idx[36])} dB.`);
  } else res('omitido', `Main LR: ${S.nombre} no suena por el Main (o el fader está abajo).`);

  await ultranet();
}

// Ruteo Ultranet (página de la DN4816-O): con la salida 16 de prueba, el nivel de la salida (/meters/5)
// tiene que seguir al medidor de la fuente elegida. Así se comprueba la tabla de public/ultranet.js.
async function ultranet() {
  const o = UN.SALIDAS, aS = UN.dir(o, 'src'), aP = UN.dir(o, 'pos'), im = UN.MEDIDOR_SALIDA(o);
  crudo.ultranet = {};
  if (V0[aS] === undefined || V0[aP] === undefined) {
    res('fallo', `Ultranet: la consola no respondió a ${aS} / ${aP}; la página de ruteo no funcionará con este firmware.`);
    return;
  }
  info(`Ultranet: las salidas ${o - 1} y ${o} cambian de fuente unos segundos (si hay algo conectado ahí, se oirá).`);
  res('ok', `Ultranet: la consola responde al ruteo (salida ${o}: fuente ${V0[aS]}, punto ${V0[aP]}; tipos ${T[aS]}/${T[aP]}).`);
  const prueba = async (src, pos) => {
    escribir(aS, src, T[aS] || 'i'); escribir(aP, pos, T[aP] || 'i');
    await esperar(700);
    const m = await medir(1500);
    if (!m.m5.length) return null;
    const ref = UN.medidor(src);
    return { salida: nivel(m.m5, im), fuente: ref == null ? null : nivel(m.m1, ref) };
  };
  // Fuentes: el canal con señal, un canal en silencio, una mezcla con señal y Main L.
  const casos = [];
  if (S.canal) casos.push({ src: S.canal - 1, txt: S.nombre, suena: true });
  else casos.push({ src: 16, txt: 'Aux L', suena: true });
  if (TC) casos.push({ src: TC - 1, txt: `Canal ${TC} (en silencio)`, suena: false });
  const m0 = await medir(1200);
  for (let b = 1; b <= 6; b++) if (nivel(m0.m1, 25 + b) > -50) { casos.push({ src: 25 + b, txt: `Mezcla ${b}`, suena: true }); break; }
  if (nivel(m0.m1, 36) > -50) casos.push({ src: 36, txt: 'Main L', suena: true });
  if (!m0.m5.length) { res('fallo', 'Ultranet: la consola no envía los niveles de las salidas (/meters/5).'); return; }
  let bien = 0, mal = 0;
  for (const c of casos) {
    // Los medidores de canales van antes del fader; los de mezclas y Main, después: se usa el mismo punto.
    const r = await prueba(c.src, c.src >= 26 ? UN.POST : 8);
    crudo.ultranet[c.src] = r;
    if (!r) continue;
    const coincide = c.suena ? r.salida > -60 && Math.abs(r.salida - r.fuente) < 6 : r.salida < -70 || r.salida < (r.fuente ?? -128) + 6;
    coincide ? bien++ : mal++;
    res(coincide ? 'ok' : 'fallo', `Ultranet fuente ${c.src} = ${c.txt}: salida ${r1(r.salida)} dB, medidor de la fuente ${r1(r.fuente)} dB → ${coincide ? 'coincide' : 'NO coincide'}.`);
  }
  if (mal) info('La tabla de fuentes de public/ultranet.js no coincide con esta consola: envía el informe.');
  // Punto: el mismo canal por la salida 15 «antes del fader» (8) y por la 16 «después del fader» (10), medidas a la vez:
  // la diferencia tiene que ser la posición del fader del canal (se baja 10 dB para que se note).
  if (S.canal) {
    const fa = S.base + '/mix/fader', f0 = V0[fa], o2 = o - 1, a2S = UN.dir(o2, 'src'), a2P = UN.dir(o2, 'pos');
    if (typeof f0 === 'number' && dbFader(f0) > -30 && V0[a2S] !== undefined) {
      const f1 = faderDb(dbFader(f0) - 10), esperado = dbFader(f1);
      escribir(fa, f1);
      escribir(a2S, S.canal - 1, T[a2S] || 'i'); escribir(a2P, 8, T[a2P] || 'i');
      escribir(aS, S.canal - 1, T[aS] || 'i'); escribir(aP, UN.POST, T[aP] || 'i');
      await esperar(700);
      const m = await medir(2000);
      escribir(fa, f0);
      const pre = nivel(m.m5, UN.MEDIDOR_SALIDA(o2)), post = nivel(m.m5, im);
      const d = post - pre;
      crudo.ultranet.punto = { pre, post, fader: esperado };
      const ok = Number.isFinite(d) && Math.abs(d - esperado) < 3;
      res(ok ? 'ok' : 'aviso', `Ultranet punto: antes del fader ${r1(pre)} dB, después del fader ${r1(post)} dB (fader en ${r1(esperado)} dB) → ${ok ? 'los puntos 8 y 10 son los esperados' : 'sin confirmar'}.`);
    } else res('omitido', `Ultranet punto: el fader de ${S.nombre} está muy bajo para comprobarlo.`);
  }
}

// ---------------------------------------------------------------- 3b. Ruteo (solo lectura)
// La página Ruteo usa direcciones de la documentación de la comunidad: aquí se ve qué responde la consola y con
// qué valores, sin cambiar nada (las de lectura ya se comprobaron en el apartado 2).
async function ruteoLectura() {
  seccion('3b', 'Ruteo: entradas, USB, salidas Aux, Main y auriculares (solo lectura)');
  const R = UN.RUTEO, dirs = UN.direcciones();
  const responde = dirs.filter((a) => V0[a] !== undefined);
  crudo.ruteo = Object.fromEntries(dirs.map((a) => [a, V0[a] ?? null]));
  if (!responde.length) { res('fallo', 'La consola no responde a ninguna dirección del ruteo: la página Ruteo solo podrá usar la pestaña Ultranet.'); return; }
  res(responde.length === dirs.length ? 'ok' : 'aviso', `Ruteo: responden ${responde.length} de ${dirs.length} direcciones.`);
  const noInt = responde.filter((a) => T[a] && T[a] !== 'i');
  if (noInt.length) res('aviso', `Tipos distintos de entero en el ruteo: ${noInt.slice(0, 6).map((a) => `${a} (${T[a]})`).join(', ')}.`);
  // Entradas de los canales: de fábrica, el canal N toma la entrada N (valor N-1).
  const ins = [];
  for (let c = 1; c <= 16; c++) ins.push(V0[R.canal.insrc(c)]);
  const otras = ins.map((v, i) => [i + 1, v]).filter(([c, v]) => v !== undefined && v !== c - 1);
  if (ins.every((v) => v !== undefined)) {
    res('ok', otras.length ? `Entradas: ${16 - otras.length} canales toman su entrada; distintos: ${otras.map(([c, v]) => `canal ${c} ← ${UN.ENTRADAS[v]?.txt ?? 'valor ' + v}`).join(', ')}.`
      : 'Entradas: cada canal toma su entrada (canal N ← valor N-1, como en la tabla de la app).');
  }
  const usb = [];
  for (let c = 1; c <= 16; c++) if (V0[R.canal.rtnsw(c)] === 1) usb.push(`${c} (USB ${(V0[R.canal.rtnsrc(c)] ?? -1) + 1})`);
  info(`Canales con el retorno USB puesto: ${usb.length ? usb.join(', ') : 'ninguno'}. Canal Aux: ${V0[R.aux_rtn.rtnsw] === 1 ? 'retorno ' + (UN.PARES_USB[V0[R.aux_rtn.rtnsrc]] ?? V0[R.aux_rtn.rtnsrc]) : 'entrada Aux'}.`);
  const salidas = (n, dir, que) => Array.from({ length: n }, (_, i) => `${i + 1}: ${UN.FUENTES[V0[dir(i + 1, 'src')]]?.txt ?? V0[dir(i + 1, 'src')] ?? '—'}/${V0[dir(i + 1, 'pos')] ?? '—'}`).join(' · ') + ` (${que})`;
  info('Salidas Aux (fuente/punto): ' + salidas(R.aux.n, R.aux.dir, 'de fábrica Mezcla N, punto 10'));
  info('Envíos USB (fuente/punto): ' + salidas(R.usb.n, R.usb.dir, 'fuente/punto que manda cada canal USB'));
  info(`Main: ${UN.MAIN_FUENTES[V0[R.main.dir(1)]] ?? V0[R.main.dir(1)] ?? '—'} · Auriculares: ${UN.MAIN_FUENTES[V0[R.main.dir(2)]] ?? V0[R.main.dir(2)] ?? '—'}.`);
  // Salidas Aux de fábrica: Mezcla N. Si no, un músico puede no oír lo que ajusta en el móvil.
  const auxOtras = Array.from({ length: R.aux.n }, (_, i) => i + 1).filter((k) => V0[R.aux.dir(k, 'src')] !== undefined && V0[R.aux.dir(k, 'src')] !== 25 + k);
  if (auxOtras.length) res('aviso', `Salidas Aux que no sacan su mezcla: ${auxOtras.map((k) => `Aux ${k} ← ${UN.FUENTES[V0[R.aux.dir(k, 'src')]]?.txt}`).join(', ')}. Compruébalo si algún músico no se oye.`);
  // /meters/5: 6 aux, L/R, 16 Ultranet, 18 USB y auriculares (44). La página Ruteo toma de aquí los niveles.
  // La suscripción se puede perder (la consola pierde mensajes en ráfaga): se pide otra vez si no llega nada.
  let m = await medir(1500);
  for (let k = 0; k < 3 && !m.m5.length; k++) { enviar('/meters', [{ type: 's', value: '/meters/5' }]); m = await medir(1500); }
  const largo = m.m5.length ? Math.max(...m.m5.map((f) => f.length)) : 0;
  crudo.ruteoMedidores = { largo, muestra: m.m5.at(-1)?.map((v) => Math.round(v)) ?? null };
  res(largo >= 44 ? 'ok' : 'aviso', `/meters/5 trae ${largo} valores (la app espera 44: 6 aux, L/R, 16 Ultranet, 18 USB y auriculares).`);
  if (largo >= 44) {
    const main = nivel(m.m1, 36), aux = [0, 1, 2, 3, 4, 5].map((i) => r1(nivel(m.m5, i))).join(' / ');
    info(`Medidores: Aux 1-6 ${aux} dB · L ${r1(nivel(m.m5, 6))} (Main L en /meters/1: ${r1(main)}) · auriculares ${r1(nivel(m.m5, 42))} / ${r1(nivel(m.m5, 43))} dB.`);
  }
}

// Ficha «Canal»: salida al Main, enlace estéreo, ajuste de USB y reducción de ganancia. Estas direcciones salen de la
// documentación y de programas libres: aquí se comprueba que la consola las conoce y qué valores da.
async function fichaCanal(completo) {
  seccion('3c', 'Ficha del canal: Main L/R, enlace estéreo, ajuste de USB y reducción');
  const canales = Array.from({ length: 16 }, (_, i) => i + 1), grupos = {
    'salida al Main de los canales': canales.map((c) => `/ch/${pad2(c)}/mix/lr`),
    'salida al Main de Aux y los retornos de FX': ['aux', 1, 2, 3, 4].map((x) => `/rtn/${x}/mix/lr`),
    'enlace estéreo de canales': [1, 3, 5, 7, 9, 11, 13, 15].map((c) => `/config/chlink/${c}-${c + 1}`),
    'ajuste del retorno USB': canales.map((c) => `/ch/${pad2(c)}/preamp/rtntrim`),
  };
  crudo.ficha = {};
  for (const [que, dirs] of Object.entries(grupos)) {
    const si = dirs.filter((a) => V0[a] !== undefined);
    crudo.ficha[que] = Object.fromEntries(dirs.map((a) => [a, V0[a] ?? null]));
    res(si.length === dirs.length ? 'ok' : 'fallo', `Responden ${si.length} de ${dirs.length}: ${que}.`);
  }
  const nombre = (c) => V0[`/ch/${pad2(c)}/config/name`] || '';
  const sin = canales.filter((c) => V0[`/ch/${pad2(c)}/mix/lr`] === 0);
  info(`Canales que no salen por el Main L/R: ${sin.length ? sin.map((c) => c + (nombre(c) ? ` (${nombre(c)})` : '')).join(', ') : 'ninguno'}.`);
  // /meters/6: 16 gates, 16 compresores, 6 buses y Main LR.
  const gr = [], oye = (n, v) => { if (n === 6) gr.push(Array.from(v)); };
  oyentes.add(oye);
  for (let k = 0; k < 3 && !gr.length; k++) { enviar('/meters', [{ type: 's', value: '/meters/6' }]); await esperar(1500); }
  oyentes.delete(oye);
  const largo = gr.length ? Math.max(...gr.map((f) => f.length)) : 0;
  crudo.ficha.reduccion = { largo, muestras: gr.slice(-8).map((f) => f.map(r1)) };
  res(largo >= 39 ? 'ok' : 'aviso', `/meters/6 (reducción) trae ${largo} valores (la app espera 39).`);
  if (largo) { const t = gr.flat(); info(`Reducción: de ${r1(Math.min(...t))} a ${r1(Math.max(...t))} (la app toma el valor sin signo; 0 = no reduce).`); }
  if (!completo) return;
  if (!TC) { res('omitido', 'Sin canal en silencio: no se probó cambiar la salida al Main ni el ajuste de USB.'); return; }
  for (const [a, nuevo] of [[`/ch/${pad2(TC)}/mix/lr`, V0[`/ch/${pad2(TC)}/mix/lr`] ? 0 : 1], [`/ch/${pad2(TC)}/preamp/rtntrim`, 0.75]]) {
    if (V0[a] === undefined) continue;
    escribir(a, nuevo, T[a]);
    await esperar(300);
    const v = (await leer(a, 800))?.value;
    escribir(a, V0[a], T[a]);
    await esperar(300);
    const vuelta = (await leer(a, 800))?.value;
    res(iguales(v, nuevo, 0.02) && iguales(vuelta, V0[a], 0.002) ? 'ok' : 'fallo', `Canal ${TC} (en silencio), ${a}: escribir ${nuevo} → lee ${fmt(v)}; restaurado ${fmt(vuelta)}.`);
  }
  res('omitido', 'El enlace estéreo de canales solo se lee: enlazar puede copiar los ajustes de un canal al otro.');
}

// Escrituras del ruteo, solo donde no se oye: la entrada del canal en silencio y el envío USB 18 (solo afecta a lo
// que se graba por USB). Se deja todo como estaba.
async function ruteoEscritura() {
  seccion('8a', 'Ruteo: escrituras donde no se oye');
  const R = UN.RUTEO;
  if (TC) {
    const a = R.canal.insrc(TC), v0 = V0[a];
    if (v0 !== undefined) {
      const prueba = async (v) => { escribir(a, v, T[a] || 'i'); await esperar(300); return (await leer(a, 800))?.value; };
      const off = await prueba(18), sobra = await prueba(19), otra = await prueba(v0 === 0 ? 1 : 0);
      escribir(a, v0, T[a] || 'i');
      await esperar(300);
      const vuelta = (await leer(a, 800))?.value;
      const v = (x) => (x == null ? 'sin respuesta' : String(x));
      crudo.ruteoEntrada = { canal: TC, off, sobra, otra, vuelta };
      res(off === 18 && vuelta === v0 ? 'ok' : 'aviso', `Entrada del canal ${TC} (en silencio): escribir 18 → lee ${v(off)}; 19 → ${v(sobra)}; ${v0 === 0 ? 1 : 0} → ${v(otra)}; restaurado ${v(vuelta)} (antes ${v0}).`);
      info(sobra === 18 || sobra === off ? 'El 18 parece el último valor (Apagada), como en la app.' : sobra === 19 ? 'La consola acepta 19: hay más opciones de las que muestra la app (envía el informe).' : 'No se pudo saber cuál es el último valor (envía el informe).');
    }
  } else res('omitido', 'Entrada de un canal: no hay ningún canal en silencio para probarla.');
  // Envío USB 18: con la fuente con señal tiene que seguir a su medidor (comprueba dónde están los USB en /meters/5).
  const aS = R.usb.dir(18, 'src'), aP = R.usb.dir(18, 'pos'), im = R.usb.medidor(18);
  if (!S?.canal || V0[aS] === undefined) { res('omitido', 'Envío USB: hace falta un canal con señal y que la consola responda al ruteo USB.'); return; }
  escribir(aS, S.canal - 1, T[aS] || 'i'); escribir(aP, 8, T[aP] || 'i');
  await esperar(700);
  const m = await medir(1500);
  const sal = nivel(m.m5, im), fu = nivel(m.m1, S.canal - 1);
  let silencio = null;
  if (TC) { escribir(aS, TC - 1, T[aS] || 'i'); await esperar(700); silencio = nivel((await medir(1200)).m5, im); }
  crudo.ruteoUsb = { salida: sal, fuente: fu, silencio };
  const ok = sal > -60 && Math.abs(sal - fu) < 6 && (silencio == null || silencio < sal - 20);
  res(ok ? 'ok' : 'aviso', `Envío USB 18 con ${S.nombre}: ${r1(sal)} dB (medidor del canal ${r1(fu)} dB)${silencio == null ? '' : `; con el canal ${TC} en silencio ${r1(silencio)} dB`} → ${ok ? 'los medidores USB están donde espera la app' : 'sin confirmar (envía el informe)'}.`);
}

// ---------------------------------------------------------------- 8b. Voz real para medir la sala (opcional)
// 20 s de voz hablada por un micrófono con la PA como en un culto. Se guardan los espectros tal como los
// recibe el análisis de la sala (voz-sala.json) para ajustarlo con datos de la sala real.
async function vozSala() {
  seccion('8b', 'Voz real para medir la sala (opcional)');
  const nombre = (c) => V0[`/ch/${pad2(c)}/config/name`] || '';
  const conNombre = Array.from({ length: 16 }, (_, i) => i + 1).filter((c) => nombre(c));
  const sugerido = Number(ARGS.voz) || conNombre.find((c) => /princ|lead|pastor|speech|habla|predic/i.test(nombre(c))) || S?.canal || 1;
  let canal = sugerido;
  if (ARGS.si) {
    if (!ARGS.voz) { res('omitido', 'Grabación de voz no hecha (con --si hace falta --voz <canal>).'); return; }
  } else {
    out('   Sirve para ajustar el análisis de la sala del asistente con tu sala real (no cambia nada).');
    out('   Hace falta: quitar la música, la PA encendida como en un culto y alguien hablando por el micrófono');
    out('   unos 20 segundos, con las pausas normales entre frases (leer un texto en voz alta va bien).');
    const r = await preguntar('\n¿Grabar ahora la voz? [s/N] ');
    if (!['s', 'si', 'sí'].includes(r)) { res('omitido', 'Grabación de voz no hecha.'); return; }
    if (conNombre.length) info('Canales: ' + conNombre.map((c) => `${c} ${nombre(c)}`).join(' · '));
    const c = Number(await preguntar(`   ¿Qué canal? [${sugerido}${nombre(sugerido) ? ' ' + nombre(sugerido) : ''}] `)) || sugerido;
    canal = c >= 1 && c <= 16 ? c : sugerido;
    await preguntar('   Pulsa Enter y empieza a hablar enseguida (se graban 20 s). ');
  }
  apuntar('/-stat/rta/source');
  eventos.asistente = [];
  info(`Grabando el canal ${canal}${nombre(canal) ? ' (' + nombre(canal) + ')' : ''}: habla ahora…`);
  const r = await api('POST', '/api/asistente', { canal, perfil: 'habla', segundos: 20, toma: true }, { pin: true });
  let fin = null, aviso = 0;
  const t0 = Date.now();
  while (r.status === 204 && Date.now() - t0 < 30000 && !fin) {
    fin = eventos.asistente.find((x) => x.estado === 'listo' || x.estado === 'error');
    const s = Math.floor((Date.now() - t0) / 5000) * 5;
    if (!fin && s > aviso && s < 20) { aviso = s; info(`… ${20 - s} s`); }
    await esperar(200);
  }
  if (!fin) { res('fallo', `La grabación no terminó (${r.status}).`); return; }
  if (fin.estado === 'error') { res('aviso', `Grabación de voz: ${fin.error}`); return; }
  const t = fin.toma || { frames: [], tiempos: [] };
  const sa = fin.sala;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'voz-sala.json'), JSON.stringify({
    canal, nombre: nombre(canal), fecha: new Date().toISOString(), fuente: t.fuente,
    sala: sa, notas: fin.notas, cambios: fin.cambios, toma: t,
  }));
  crudo.vozSala = { canal, fotogramas: t.frames.length, sala: sa };
  const fps = t.tiempos.length > 1 ? (t.tiempos.length - 1) / (t.tiempos.at(-1) / 1000) : 0;
  const voz = (t.niveles || []).filter((v) => v > -60).length / Math.max(1, (t.niveles || []).length);
  res(t.frames.length >= 100 ? 'ok' : 'aviso', `Voz grabada: ${t.frames.length} espectros (${r1(fps)} por segundo, ${t.fuente === 'usb' ? 'USB' : 'RTA de la consola'}), con voz el ${Math.round(voz * 100)} % del tiempo. Guardado en voz-sala.json.`);
  if (sa) res(sa.fiable ? 'ok' : 'aviso', `Sala según el asistente: ${sa.estado} · reverberación ${sa.rt ?? '—'} s (graves ${sa.rtGraves ?? '—'} s) · claridad ${sa.claridad ?? '—'} dB · velocidad del analizador ${sa.velocidad} dB/s.`,
    sa.bandas.map((b) => `${b.f} Hz: claridad ${b.claridad} dB, caída ${b.caida ?? '—'} dB/s, T ${b.rt ?? '—'} s`));
  else res('aviso', 'Sala: no hay bastantes espectros para analizarla.');
}

// ---------------------------------------------------------------- 9. Restauración y comprobación final
async function final() {
  seccion(9, 'Dejar la consola como estaba');
  const r = await restaurarTodo();
  res(r.mal.length ? 'fallo' : 'ok', `Restaurados ${r.total} parámetros tocados${r.mal.length ? '; no volvieron:' : '.'}`, r.mal);
  const lista = Object.keys(V0).filter((a) => a !== '/-stat/rta/source' || originales.has(a));
  const { si } = await leerLista(lista);
  const nuestros = new Set(misEscrituras.map((x) => x.addr));
  const distintos = si.filter((a) => !iguales(V[a], V0[a], 0.002));
  const deOtros = distintos.filter((a) => !nuestros.has(a));
  const mios = distintos.filter((a) => nuestros.has(a));
  crudo.ajenos = ajenos;
  crudo.final = { distintos: distintos.map((a) => [a, V[a], V0[a]]) };
  res(mios.length ? 'fallo' : 'ok', mios.length ? `${mios.length} parámetros tocados por la prueba no volvieron a su valor:` : 'Toda la consola está como al empezar.',
    mios.slice(0, 10).map((a) => `${a}: ${fmt(V[a])} (era ${fmt(V0[a])})`));
  if (deOtros.length) res('aviso', `${deOtros.length} parámetros cambiaron durante la prueba sin que la prueba los tocara (alguien movió algo; se deja como lo puso):`,
    deOtros.slice(0, 8).map((a) => `${a}: ${fmt(V[a])} (era ${fmt(V0[a])})${ajenos.some((x) => x.addr === a) ? ' a las ' + ajenos.filter((x) => x.addr === a).at(-1).hora : ''}`));
  if (deOtros.length || mios.length) info(`Si hace falta: node herramientas/probar-consola.js --restaurar ${path.relative(RAIZ, path.join(DIR, 'copia-consola.json'))}`);
}

// ---------------------------------------------------------------- 10. Teléfono (opcional)
async function telefono() {
  seccion(10, 'Desde un teléfono (opcional)');
  const st = (await api('GET', '/api/servidor')).json;
  const url = PUERTO_WEB === 80 ? `http://${NOMBRE_RED}.local` : `http://${NOMBRE_RED}.local:${PUERTO_WEB}`;
  const ipUrl = crudo.redMac ? `http://${crudo.redMac.ip}${PUERTO_WEB === 80 ? '' : ':' + PUERTO_WEB}` : '';
  out('   Esta es la prueba que confirma que los móviles de los músicos llegan al servidor a través de la WiFi');
  out('   de la consola (algunos puntos de acceso aíslan a los clientes entre sí).');
  const quiere = await preguntar(`\n¿Probar ahora con un teléfono conectado a la misma WiFi que este equipo? [s/N] `);
  if (quiere !== 's' && quiere !== 'si' && quiere !== 'sí') { res('omitido', 'Prueba con teléfono no hecha.'); return; }
  out(`   En el teléfono abre:  ${url}`);
  out(`   Si no abre, prueba:   ${ipUrl}`);
  out('   Tienes 2 minutos. Pulsa Enter aquí cuando hayas terminado.');
  const md0 = st?.mdns?.respuestas ?? 0;
  const vistos = new Map();
  let fin = false;
  const enter = preguntar('', 120000).then(() => { fin = true; });
  while (!fin) {
    const s = (await api('GET', '/api/servidor')).json;
    for (const d of s?.dispositivos || []) {
      const k = d.cid || d.ip + d.equipo;
      if (!vistos.has(k)) { vistos.set(k, d); out(`   → Conectado: ${d.equipo || '?'} (${d.ip})${d.mix ? ' en la mezcla ' + d.mix : ''}`); }
    }
    crudo.telefono = { dispositivos: [...vistos.values()], mdns: s?.mdns };
    await Promise.race([enter, esperar(1000)]);
  }
  const s = (await api('GET', '/api/servidor')).json;
  const md = s?.mdns || {};
  const ext = [...vistos.values()].filter((d) => d.ip && !d.ip.startsWith('127.') && d.cid !== 'pruebaauto');
  crudo.telefono = { dispositivos: [...vistos.values()], mdns: md };
  const nombreOk = (md.respuestas ?? 0) > md0 && ext.some((d) => d.ip === md.ultimaDe);
  if (!ext.length) res('aviso', 'No se conectó ningún teléfono.');
  else res(nombreOk ? 'ok' : 'aviso', nombreOk ? `${NOMBRE_RED}.local funciona desde el teléfono (${ext.map((d) => d.equipo).join(', ')}).`
    : `El teléfono entró, pero no consta que preguntara por ${NOMBRE_RED}.local (respuestas mDNS: ${(md.respuestas ?? 0) - md0}, última de ${md.ultimaDe || '—'}). Si escribiste la IP, es normal.`);
}

// ---------------------------------------------------------------- Restaurar una copia
async function modoRestaurar(archivo) {
  seccion('R', 'Restaurar una copia de la consola');
  const e = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  if (e.formato !== 'xr18-web-escena' || !e.valores) { res('fallo', 'El archivo no es una copia de la consola.'); return; }
  if (!(await buscarConsola())) return;
  seccion('R', `Restaurar «${e.nombre}»`);
  const lista = Object.keys(e.valores);
  for (const a of lista) T[a] = e.tipos?.[a] || TIPOS_APP[a] || (typeof e.valores[a] === 'string' ? 's' : Number.isInteger(e.valores[a]) ? 'i' : 'f');
  const resp = await preguntar(`Se van a escribir ${lista.length} parámetros de "${e.nombre}" (${e.fecha}), incluidos 48V y ganancias. ¿Seguir? [s/N] `);
  if (!ARGS.si && !['s', 'si', 'sí'].includes(resp)) { res('omitido', 'Cancelado.'); return; }
  // Primero los enlaces de buses y el tipo de cada efecto (al cambiarlo, la consola carga sus valores por defecto).
  const orden = (a) => (a.startsWith('/config/') ? 0 : /^\/fx\/\d\/type$/.test(a) ? 1 : 2);
  lista.sort((a, b) => orden(a) - orden(b));
  const si = await escribirComprobando(lista.map((a) => [a, T[a], e.valores[a]]));
  const mal = si.filter((a) => !iguales(V[a], e.valores[a], 0.002));
  res(mal.length ? 'fallo' : 'ok', `Escritos ${lista.length}; ${si.length - mal.length} comprobados iguales.`, mal.slice(0, 10).map((a) => `${a}: ${fmt(V[a])} (copia ${fmt(e.valores[a])})`));
}

// ---------------------------------------------------------------- Principal
async function main() {
  await new Promise((ok) => sock.bind(0, ok));
  const lista = JSON.parse(execFileSync(process.execPath, [path.join(RAIZ, 'server.js'), '--direcciones'], {
    cwd: RAIZ, env: { ...process.env, XR_CONFIG: path.join(RAIZ, 'config.ejemplo.json'), XR_DATOS: path.join(os.tmpdir(), 'xr18-prueba-vacio.json') },
  }).toString());
  TIPOS_APP = Object.fromEntries(lista.direcciones);

  out(`Pruebas de Monitores XR18 ${VERSION_APP} con la consola · ${fecha.toLocaleString('es')}`);
  if (ARGS.restaurar) { await modoRestaurar(ARGS.restaurar); return terminar(); }

  let completo = ARGS.si && !ARGS.soloLectura;
  if (!ARGS.si && !ARGS.soloLectura) {
    out('');
    out('Primero se lee la consola y se guarda una copia; eso no cambia nada.');
    out('Las pruebas completas además cambian parámetros un momento y los dejan como estaban:');
    out('  · Sin público y sin nadie con los in-ears puestos; altavoces apagados o bajos.');
    out('  · Pon música por un canal (p. ej. un teléfono en una entrada) con ganancia normal,');
    out('    enviada al Main y a las mezclas. Se oirán cortes y cambios de volumen cortos.');
    out('  · Cierra el servidor normal de la app, X AIR Edit y la MIX-APP (o no toques nada).');
    out('  · Si macOS pregunta si "node" puede aceptar conexiones entrantes, pulsa Permitir.');
    out('  · Dura unos 5 minutos. Si la cortas con Ctrl+C, la consola se deja como estaba.');
    const r = await preguntar('\n¿Hago también las pruebas completas? [s/N] ');
    completo = ['s', 'si', 'sí'].includes(r);
  }
  crudo.modo = completo ? 'completo' : 'solo lectura';
  out(`Modo: ${crudo.modo}.`);

  if (!(await buscarConsola())) return terminar();
  await leerTodo();
  vigilarAjenos = true; // a partir de aquí se apunta lo que cambie otra persona
  await medidores();
  await ruteoLectura();
  await fichaCanal(completo);
  const servidorOk = await arrancarServidor();
  if (completo && servidorOk) {
    await escriturasApp();
    await vistaMusicos();
    await copiarAjustes();
    await canalDeFabrica();
    await escenas();
    await analizador();
  }
  if (completo) {
    await conSenal();
    await ruteoEscritura();
    if (servidorOk) await vozSala();
    await final();
  } else {
    seccion(5, 'Pruebas que cambian la consola');
    res('omitido', 'Modo solo lectura: no se cambió nada en la consola.');
  }
  if (servidorOk) await telefono();
  return terminar();
}

function borrarTmp() { if (TMP) setTimeout(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* da igual */ } }, 200); }

function terminar() {
  cerrarSse?.();
  servidor?.kill();
  borrarTmp();
  clearInterval(renovar);
  const resumen = guardarInforme();
  for (const l of resumen) console.log(l);
  console.log(`\nInforme: ${path.join(DIR, 'informe.txt')}`);
  console.log('Cuando vuelvas a tener internet, pega ese archivo en la conversación.');
  setTimeout(() => process.exit(0), 300);
}

main().catch((e) => { crudo.error = e.stack; cortar('Error inesperado: ' + e.message); });
