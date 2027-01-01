'use strict';
// Servidor puente: web (HTTP + SSE) <-> Behringer XR18 (OSC por UDP, puerto 10024).
// Sin dependencias externas: solo Node.js.

const http = require('http');
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { oscMessage, parseOsc, parseMeterBlob } = require('./osc');
const A = require('./analizador');
const usb = require('./usb');
const FB = require('./acoples');
const upd = require('./actualizar');
const FAB = require('./fabrica'); // valores de fábrica de un canal
const UN = require('./public/ultranet.js'); // ruteo Ultranet (salidas P16 / DN4816-O)
const SEG = require('./seguridad'); // PIN, orígenes y cabeceras
const FX = require('./public/efectos.js');   // tipos de efecto y sus parámetros

// Últimas líneas del registro, para la vista del servidor (/servidor).
const REGISTRO = [];
for (const k of ['log', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => {
    const txt = a.map((x) => { if (typeof x === 'string') return x; if (x instanceof Error) return x.message; try { return JSON.stringify(x); } catch { return String(x); } }).join(' ');
    for (const l of txt.split('\n')) if (l.trim()) REGISTRO.push({ t: Date.now(), error: k === 'error', l });
    if (REGISTRO.length > 300) REGISTRO.splice(0, REGISTRO.length - 300);
    orig(...a);
  };
}
// Si lo lanza servicio.js y el supervisor desaparece, este proceso también se cierra.
if (process.send) process.on('disconnect', () => process.exit(0));

const CONFIG = process.env.XR_CONFIG || path.join(__dirname, 'config.json');
if (!fs.existsSync(CONFIG)) {
  // Primera vez: cada instalación nace con su propio PIN, nunca con uno conocido.
  const ej = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.ejemplo.json'), 'utf8'));
  ej.pinTecnico = SEG.pinNuevo();
  fs.writeFileSync(CONFIG, JSON.stringify(ej, null, 2) + '\n', { mode: 0o600 });
  console.log(`Creado ${CONFIG}. PIN del técnico: ${ej.pinTecnico} (puedes cambiarlo en ese archivo).`);
}
const config = JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^﻿/, ''));
// Mezclas válidas (1-6), sin repetidas y en orden.
config.mezclas = [...new Set((Array.isArray(config.mezclas) ? config.mezclas : [1, 2, 3, 4, 5, 6]).map(Number))]
  .filter((n) => n >= 1 && n <= 6).sort((a, b) => a - b);
const DATOS = process.env.XR_DATOS || path.join(__dirname, 'datos.json');
const MIXER_PORT = 10024;
const WEB_PORT = Number(process.env.PORT || config.puertoWeb || 8080);
const ESTEREO = config.estereo === true; // mono por defecto
const PIN = String(config.pinTecnico ?? '').trim();
// Direcciones que aún hay que confirmar con la consola real (ver diagnostico.js).
const RTA_FUENTE = config.rtaFuente || '/-stat/rta/source'; // confirmada con diagnostico.js (XR18 1.16)
const RTA_DESPLAZAMIENTO = Number(config.rtaDesplazamiento ?? 0);
let mixerIp = process.env.XR_IP || config.ipMezcladora || null;
let mixerName = '';
let mixerFw = '';
// Nombre en la red local: http://mezcla.local (mDNS). "nombreRed": "" lo desactiva.
const NOMBRE_RED = String(config.nombreRed ?? 'mezcla').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
const INICIO = Date.now();

// ---------------------------------------------------------------- Modelo de la XR18

const BUSES = [1, 2, 3, 4, 5, 6];
const FXS = [1, 2, 3, 4];
const pad2 = (n) => String(n).padStart(2, '0');

// meter: índices en /meters/1 (16 canales, aux L/R, FX1-4 L/R, 6 buses, 4 FX sends, LR, monitor)
const STRIPS = [];
for (let c = 1; c <= 16; c++) STRIPS.push({ id: 'ch' + pad2(c), label: 'Canal ' + c, base: '/ch/' + pad2(c), kind: 'ch', meter: [c - 1] });
STRIPS.push({ id: 'aux', label: 'Aux / USB', base: '/rtn/aux', kind: 'rtn', meter: [16, 17] });
for (const f of FXS) STRIPS.push({ id: 'fx' + f, label: 'FX ' + f, base: '/rtn/' + f, kind: 'rtn', meter: [16 + f * 2, 17 + f * 2] });
const BUS_METER = (b) => [25 + b];
const FXSEND_METER = (f) => [31 + f];
const LR_METER = [36, 37];

const sendAddr = (strip, bus) => `${strip.base}/mix/${pad2(bus)}/level`;

function defaultGroups() {
  return [
    { nombre: 'Canales', ids: STRIPS.filter((s) => s.kind === 'ch').map((s) => s.id) },
    { nombre: 'Retornos y FX', ids: STRIPS.filter((s) => s.kind === 'rtn').map((s) => s.id) },
  ];
}
let datos = { grupos: defaultGroups() };
try { datos = { ...datos, ...JSON.parse(fs.readFileSync(DATOS, 'utf8')) }; } catch (e) {
  // Primera vez (no existe) o archivo dañado: este se aparta con otro nombre en vez de sobrescribirlo.
  if (e.code !== 'ENOENT') {
    const aparte = `${DATOS}.danado-${Date.now()}`;
    try { fs.renameSync(DATOS, aparte); } catch { /* da igual */ }
    console.error(`datos.json no se pudo leer (${e.message}). Se apartó como ${path.basename(aparte)} y se empieza con valores por defecto.`);
  }
}
datos.eqSlots ||= {};  // canal -> { activo, nombres, slots }: EQ 1 / EQ 2 por canal
datos.muteNombres ||= ['', '', '', '']; // nombres de los 4 grupos de mute (la consola no los guarda)
datos.secreto ||= crypto.randomBytes(24).toString('hex'); // firma la clave de escucha del técnico
if (typeof datos.bloqueo !== 'boolean') datos.bloqueo = true; // cada móvil, solo su mezcla
datos.asignadas ||= {};  // huella del dispositivo -> { mix, equipo, visto }
datos.misMezclas ||= {}; // mezcla -> [{ id, nombre, fecha, valores }]: las que guarda el músico
datos.muescas ||= {};  // destino ('/lr', '/bus/N', '/ch/NN') -> bandas puestas por el detector de acoples
// Qué ve cada músico: mezclas que se ofrecen y, por mezcla, las tiras ocultas. Lo edita el técnico;
// config.json («mezclas», «canalesOcultos») solo da los valores de partida la primera vez.
function limpiarVista(v, previa) {
  const ids = new Set(STRIPS.map((s) => s.id));
  const mezclas = Array.isArray(v?.mezclas) ? [...new Set(v.mezclas.map(Number))].filter((b) => BUSES.includes(b)).sort((a, b) => a - b) : previa.mezclas;
  const ocultos = {};
  for (const b of BUSES) {
    const o = v?.ocultos?.[b];
    ocultos[b] = Array.isArray(o) ? [...new Set(o.map(String))].filter((id) => ids.has(id)) : previa.ocultos[b];
  }
  return { mezclas, ocultos };
}
datos.vista = limpiarVista(datos.vista, {
  mezclas: config.mezclas,
  ocultos: Object.fromEntries(BUSES.map((b) => [b, Array.isArray(config.canalesOcultos) ? config.canalesOcultos.map(String) : []])),
});
// Escritura atómica (temporal + renombrar): un corte de luz a mitad no deja datos.json a medias.
// Una escritura cada vez; si se pide otra mientras tanto, se hace al terminar con los datos más recientes.
let guardando = false, guardarOtraVez = false;
function guardarDatos() {
  if (guardando) { guardarOtraVez = true; return; }
  guardando = true;
  const tmp = DATOS + '.tmp';
  const fin = (e) => {
    if (e) console.error('No se pudo guardar datos.json:', e.message);
    guardando = false;
    if (guardarOtraVez) { guardarOtraVez = false; guardarDatos(); }
  };
  fs.writeFile(tmp, JSON.stringify(datos, null, 2), { mode: 0o600 }, (e) => (e ? fin(e) : fs.rename(tmp, DATOS, fin)));
}

// ---- Permisos

// Músicos: solo envíos a su bus, volumen general del bus y panorama si su mezcla es estéreo.
const MUSICO = [
  /^\/ch\/(0[1-9]|1[0-6])\/mix\/0[1-6]\/level$/,
  /^\/rtn\/(aux|[1-4])\/mix\/0[1-6]\/level$/,
];
const MASTER_RE = /^\/bus\/([1-6])\/mix\/fader$/;
const PAN_RE = [/^\/ch\/(0[1-9]|1[0-6])\/mix\/0[135]\/pan$/, /^\/rtn\/(aux|[1-4])\/mix\/0[135]\/pan$/];
const LINK_PAIRS = ['1-2', '3-4', '5-6'];

// En estéreo, un par enlazado se maneja (y se configura) desde la mezcla impar.
const busVista = (b) => (ESTEREO && b % 2 === 0 && state[`/config/buslink/${b - 1}-${b}`] === 1 ? b - 1 : b);
const mezclaOfrecida = (b) => datos.vista.mezclas.includes(busVista(b));
// '/ch/03/…' → 'ch03', '/rtn/aux/…' → 'aux', '/rtn/2/…' → 'fx2'
function tiraDe(addr) {
  const m = addr.match(/^\/(?:ch\/(\d\d)|rtn\/(aux|[1-4]))\//);
  return !m ? null : m[1] ? 'ch' + m[1] : m[2] === 'aux' ? 'aux' : 'fx' + m[2];
}
const tiraOculta = (b, id) => datos.vista.ocultos[busVista(b)]?.includes(id);

function musicianCanWrite(addr) {
  if (PAN_RE.some((re) => re.test(addr))) {
    const bus = Number(addr.match(/\/mix\/0([135])\/pan$/)[1]);
    return ESTEREO && mezclaOfrecida(bus) && state[`/config/buslink/${bus}-${bus + 1}`] === 1 && !tiraOculta(bus, tiraDe(addr));
  }
  const m = addr.match(/\/mix\/0([1-6])\/level$/) || addr.match(MASTER_RE);
  if (!m || !mezclaOfrecida(Number(m[1]))) return false;
  if (MASTER_RE.test(addr)) return config.permitirVolumenGeneral !== false;
  // Un canal oculto en esta mezcla tampoco se puede mover a mano (no es solo que no se vea).
  return MUSICO.some((re) => re.test(addr)) && !tiraOculta(Number(m[1]), tiraDe(addr));
}

// Técnico (con PIN): mezcla, procesado, nombres y colores, ganancias, solo.
const TECNICO = [
  /^\/(ch\/(0[1-9]|1[0-6])|rtn\/(aux|[1-4])|bus\/[1-6]|fxsend\/[1-4]|lr)\/(config\/(name|color)|mix\/[a-z0-9/]+|preamp\/[a-z]+|gate\/[a-z]+|dyn\/[a-z]+|eq\/(on|[1-6]\/[a-z]+))$/,
  /^\/headamp\/(0[1-9]|1[0-6])\/(gain|phantom)$/,
  /^\/-stat\/solosw\/\d\d$/,
  /^\/ch\/(0[1-9]|1[0-6])\/grp\/(dca|mute)$/,       // asignación a DCA / grupos de mute (máscara de bits)
  /^\/dca\/[1-4]\/(on|fader|config\/(name|color))$/,
  /^\/config\/mute\/[1-4]$/,
  /^\/config\/chlink\/(1-2|3-4|5-6|7-8|9-10|11-12|13-14|15-16)$/, // canales enlazados en estéreo
  /^\/routing\/p16\/(0[1-9]|1[0-6])\/(src|pos)$/,     // ruteo Ultranet (salidas de la DN4816-O)
  // Resto del ruteo: entrada y retorno USB de cada canal, envíos USB, salidas Aux, Main y auriculares.
  /^\/ch\/(0[1-9]|1[0-6])\/(config\/(insrc|rtnsrc)|preamp\/rtnsw)$/,
  /^\/rtn\/aux\/(config\/rtnsrc|preamp\/rtnsw)$/,
  /^\/routing\/(usb\/(0[1-9]|1[0-8])|aux\/0[1-6])\/(src|pos)$/,
  /^\/routing\/main\/0[12]\/src$/,
  // Procesado de las salidas (Main LR y buses): modo de EQ, GEQ de 31 bandas, compresor completo e inserción.
  /^\/(lr|bus\/[1-6])\/(eq\/mode|geq\/[0-9k.]+|dyn\/filter\/(on|type|f)|insert\/(on|sel))$/,
  /^\/ch\/(0[1-9]|1[0-6])\/(dyn\/filter\/(on|type|f)|insert\/(on|sel))$/, // canales: filtro lateral e inserción
  /^\/fx\/[1-4]\/(type|par\/(0[1-9]|[1-5]\d|6[0-4]))$/,                   // efectos: tipo y parámetros
];
const techCanWrite = (addr) => TECNICO.some((re) => re.test(addr));

// Tipo OSC de cada dirección: el que nos dio la consola o, si no, por patrón.
const types = {};
const INT_RE = /\/(on|color|mode|type|ratio|phantom|invert|hpon|lr|auto|src|pos|det|env|keysrc|sel|insrc|rtnsrc|rtnsw|\d\d)$|^\/config\/(bus|ch)link\/|\/grp\/(dca|mute)$|^\/config\/mute\/\d$/;
const FX_PAR = /^\/fx\/([1-4])\/par\/(\d\d)$/;
const fxTipo = {}; // efecto -> tipo cargado (lo actualiza setState)
function typeOf(addr) {
  if (types[addr]) return types[addr];
  // Parámetros de efecto: depende del tipo de efecto cargado (public/efectos.js). Al cambiar de efecto se olvida
  // el tipo que dio la consola y se vuelven a pedir.
  const fp = FX_PAR.exec(addr);
  if (fp) return FX.tipoOsc(fxTipo[fp[1]], Number(fp[2])) || 'f';
  if (addr.includes('/geq/')) return 'f';
  if (addr.endsWith('/name')) return 's';
  return INT_RE.test(addr) && !addr.endsWith('/level') ? 'i' : 'f';
}

// ---- Consultas iniciales

// Compresor de las salidas (igual que el de los canales, con todos sus parámetros).
const DYN_SALIDA = ['on', 'mode', 'det', 'env', 'thr', 'ratio', 'knee', 'mgain', 'attack', 'hold', 'release', 'keysrc', 'mix', 'auto', 'filter/on', 'filter/type', 'filter/f'];
function allQueryAddresses() {
  const list = [];
  for (const s of STRIPS) {
    list.push(s.base + '/config/name', s.base + '/config/color', s.base + '/mix/on', s.base + '/mix/fader', s.base + '/mix/pan');
    for (const b of BUSES) list.push(sendAddr(s, b));
    for (const b of [1, 3, 5]) list.push(`${s.base}/mix/${pad2(b)}/pan`);
  }
  for (const p of LINK_PAIRS) list.push('/config/buslink/' + p);
  for (const b of BUSES) list.push(`/bus/${b}/config/name`, `/bus/${b}/config/color`, `/bus/${b}/mix/fader`, `/bus/${b}/mix/on`, `/bus/${b}/mix/pan`);
  for (const f of FXS) list.push(`/fxsend/${f}/config/name`, `/fxsend/${f}/config/color`, `/fxsend/${f}/mix/fader`, `/fxsend/${f}/mix/on`);
  list.push('/lr/mix/fader', '/lr/mix/on', '/lr/mix/pan');
  // Procesado de canales (modo técnico)
  for (let c = 1; c <= 16; c++) {
    const b = '/ch/' + pad2(c);
    list.push(`/headamp/${pad2(c)}/gain`, `/headamp/${pad2(c)}/phantom`,
      b + '/preamp/invert', b + '/preamp/hpon', b + '/preamp/hpf', b + '/preamp/rtntrim',
      ...['on', 'mode', 'thr', 'range', 'attack', 'hold', 'release'].map((k) => b + '/gate/' + k),
      ...['on', 'thr', 'ratio', 'knee', 'mgain', 'attack', 'release', 'mix', 'auto'].map((k) => b + '/dyn/' + k),
      b + '/eq/on', ...[1, 2, 3, 4].flatMap((n) => ['type', 'f', 'g', 'q'].map((k) => `${b}/eq/${n}/${k}`)),
      b + '/mix/lr', ...FXS.map((f) => `${b}/mix/${pad2(6 + f)}/level`));
  }
  for (const b of ['/lr', ...BUSES.map((n) => '/bus/' + n)]) {
    list.push(b + '/eq/on', ...[1, 2, 3, 4, 5, 6].flatMap((n) => ['type', 'f', 'g', 'q'].map((k) => `${b}/eq/${n}/${k}`)));
    // El compresor del Main LR no tiene fuente de control externa: la XR18 1.16 no responde a /lr/dyn/keysrc.
    const dyn = DYN_SALIDA.filter((k) => !(b === '/lr' && k === 'keysrc'));
    list.push(b + '/eq/mode', ...FX.GEQ_BANDAS.map((f) => `${b}/geq/${f}`), ...dyn.map((k) => `${b}/dyn/${k}`), b + '/insert/on', b + '/insert/sel');
  }
  for (let c = 1; c <= 16; c++) {
    const b = '/ch/' + pad2(c);
    list.push(...['mode', 'det', 'env', 'hold', 'keysrc', 'filter/on', 'filter/type', 'filter/f'].map((k) => `${b}/dyn/${k}`), b + '/insert/on', b + '/insert/sel');
  }
  // Efectos: tipo y los 64 parámetros de cada uno (cada efecto usa los primeros).
  for (const f of FXS) list.push(`/fx/${f}/type`, ...Array.from({ length: FX.PARAMS }, (_, i) => `/fx/${f}/par/${pad2(i + 1)}`));
  // Canales enlazados en estéreo y salida al Main de Aux y los retornos de FX
  for (let c = 1; c <= 15; c += 2) list.push(`/config/chlink/${c}-${c + 1}`);
  for (const r of ['aux', 1, 2, 3, 4]) list.push(`/rtn/${r}/mix/lr`);
  // DCA y grupos de mute de la consola
  for (const d of [1, 2, 3, 4]) list.push(`/dca/${d}/on`, `/dca/${d}/fader`, `/dca/${d}/config/name`, `/dca/${d}/config/color`, `/config/mute/${d}`);
  for (let c = 1; c <= 16; c++) list.push(`/ch/${pad2(c)}/grp/dca`, `/ch/${pad2(c)}/grp/mute`);
  for (let i = 1; i <= 36; i++) list.push('/-stat/solosw/' + pad2(i));
  // Ruteo Ultranet: fuente y punto de cada una de las 16 salidas
  for (let o = 1; o <= UN.SALIDAS; o++) list.push(UN.dir(o, 'src'), UN.dir(o, 'pos'));
  // Resto del ruteo (entradas, USB, salidas Aux, Main y auriculares)
  list.push(...UN.direcciones());
  return list;
}

// Para herramientas/probar-consola.js: la lista de direcciones que lee la app, con el tipo que usaría al escribir.
if (process.argv.includes('--direcciones')) {
  // Síncrono: con process.stdout.write y exit, por una tubería se cortaba a los 64 KB.
  fs.writeSync(1, JSON.stringify({ direcciones: allQueryAddresses().map((a) => [a, typeOf(a)]), escribibles: allQueryAddresses().filter(techCanWrite) }));
  process.exit(0);
}

// ---------------------------------------------------------------- UDP

const state = {};
const udp = dgram.createSocket('udp4');
let lastSeen = 0;
let connected = false;

// Diagnóstico de la conexión: qué se manda, qué llega y de dónde (sale en /api/servidor y en el registro).
const udpDiag = { enviados: 0, recibidos: 0, deOtros: {}, errores: {}, broadcast: { enviados: 0, errores: {} } };
function udpEnviado(e) {
  if (!e) { udpDiag.enviados++; return; }
  const k = e.code || e.message;
  if (!udpDiag.errores[k]) console.error(`UDP: no se pudo enviar a la consola (${k})${k === 'EHOSTUNREACH' || k === 'EPERM' ? ': la red no la encuentra ahora (WiFi de la consola, router) o macOS no da permiso de Red local. Se sigue intentando.' : ''}`);
  udpDiag.ultimoError = Date.now();
  udpDiag.errores[k] = (udpDiag.errores[k] || 0) + 1;
}
function sendNow(address, args) {
  if (!mixerIp) return;
  udp.send(oscMessage(address, args), MIXER_PORT, mixerIp, udpEnviado);
}

// ---- Control de flujo. Con la XR18 real por WiFi, a ~650 mensajes/s se perdían 2 de cada 3 respuestas
// (herramientas/probar-consola.js). Ahora no se manda a ritmo fijo: como mucho VENTANA consultas sin
// respuesta, y cada respuesta deja pasar la siguiente; así va tan rápido como la consola aguanta.
const VENTANA = 6, ESPERA_RESP = 400;
const colaConsultas = [], enCola = new Set();
const enVuelo = new Map();   // dirección -> hora de envío
const ultimaResp = new Map(); // dirección -> hora de la última respuesta (para comprobar escenas)
function enqueue(address) {
  if (enCola.has(address) || enVuelo.has(address)) return;
  enCola.add(address);
  colaConsultas.push(address);
  bombearConsultas();
}
function bombearConsultas() {
  while (enVuelo.size < VENTANA && colaConsultas.length) {
    const a = colaConsultas.shift();
    enCola.delete(a);
    enVuelo.set(a, Date.now());
    sendNow(a);
  }
}
// Escrituras: en lotes de LOTE_ESC; tras cada lote se consulta la última dirección y se espera la respuesta
// (la consola ya procesó el lote). Si una dirección se repite en la cola (arrastre de fader), vale la última.
const LOTE_ESC = 6;
const colaEsc = new Map();
let escEnLote = 0, barrera = null, ultimaEsc = 0;
function encolarEscritura(addr, args) {
  colaEsc.delete(addr);
  colaEsc.set(addr, args);
  bombearEscrituras();
}
function bombearEscrituras() {
  while (!barrera && colaEsc.size) {
    const [addr, args] = colaEsc.entries().next().value;
    colaEsc.delete(addr);
    const now = Date.now();
    if (now - ultimaEsc > 50) escEnLote = 0; // tras una pausa empieza un lote nuevo (un fader suelto no espera)
    ultimaEsc = now;
    sendNow(addr, args);
    if (++escEnLote >= LOTE_ESC) { escEnLote = 0; barrera = { addr, t: now }; sendNow(addr); }
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [a, t] of enVuelo) if (now - t > ESPERA_RESP) enVuelo.delete(a); // perdida: reconsultar() la recoge
  if (barrera && now - barrera.t > ESPERA_RESP) barrera = null;
  bombearConsultas();
  bombearEscrituras();
}, 100);
const escriturasPendientes = () => colaEsc.size > 0 || !!barrera;

function queryAll() {
  colaConsultas.length = 0;
  enCola.clear();
  allQueryAddresses().forEach(enqueue);
  clearTimeout(reconsultaTimer);
  reconsultaTimer = setTimeout(() => reconsultar(1), 4000);
}
// Por WiFi se pierde alguna respuesta: lo que falte se vuelve a pedir enseguida (sin esperar a la lectura completa).
let reconsultaTimer = null;
function reconsultar(intento) {
  if (!connected) return;
  const faltan = allQueryAddresses().filter((a) => state[a] === undefined);
  if (!faltan.length) return;
  if (intento > 4) { console.log(`La consola no respondió a ${faltan.length} parámetros (p. ej. ${faltan.slice(0, 3).join(', ')}).`); return; }
  faltan.forEach(enqueue);
  reconsultaTimer = setTimeout(() => reconsultar(intento + 1), 2500);
}

// ---- Medidores
let meters = [];
let rta = [];
let rtaUntil = 0;
let meterDirty = false;
let rtaDirty = false;
let rtaCanal = 0;
// Niveles de las 16 salidas Ultranet (/meters/5), solo mientras alguien tiene abierta la página de ruteo.
let ultranetUntil = 0, ultranet = [], ultranetDirty = false;
// Medidores de los efectos (/meters/3: por FX, 2 de entrada, 10 internos y 2 de salida), solo con el editor de efectos abierto.
let fxMetUntil = 0, fxMet = [], fxMetDirty = false;
// Reducción de ganancia (/meters/6: gate de los 16 canales, compresor de los 16, de los 6 buses y del Main LR), solo con
// el editor de canal abierto. En dB positivos: 0 = no reduce nada.
let grUntil = 0, gr = [], grDirty = false;

function subscribeMeters() {
  sendNow('/meters', [{ type: 's', value: '/meters/1' }]);
  if (Date.now() < rtaUntil) sendNow('/meters', [{ type: 's', value: '/meters/4' }]);
  if (Date.now() < ultranetUntil) sendNow('/meters', [{ type: 's', value: '/meters/5' }]);
  if (Date.now() < fxMetUntil) sendNow('/meters', [{ type: 's', value: '/meters/3' }]);
  if (Date.now() < grUntil) sendNow('/meters', [{ type: 's', value: '/meters/6' }]);
}

udp.on('message', (buf, rinfo) => {
  const msg = parseOsc(buf);
  if (!msg) return;
  if (mixerIp && rinfo.address !== mixerIp) {
    // Respuestas de otra dirección: con la IP equivocada la app no conectaría nunca. Se avisa una vez.
    if (!udpDiag.deOtros[rinfo.address]) console.error(`UDP: llegan mensajes de ${rinfo.address} (${msg.address}), pero la consola está configurada en ${mixerIp}: se ignoran.`);
    udpDiag.deOtros[rinfo.address] = (udpDiag.deOtros[rinfo.address] || 0) + 1;
  } else udpDiag.recibidos++;
  if (msg.address === '/xinfo') {
    if (!mixerIp) {
      mixerIp = rinfo.address;
      console.log(`Mezcladora encontrada en ${mixerIp}`);
    }
    if (rinfo.address !== mixerIp) return;
    mixerName = `${msg.args[1]?.value || ''} (${msg.args[2]?.value || 'XR'})`.trim();
    mixerFw = String(msg.args[3]?.value || '');
  }
  if (rinfo.address !== mixerIp) return;
  lastSeen = Date.now();
  if (!connected) {
    connected = true;
    const fallos = Object.values(udpDiag.errores).reduce((a, n) => a + n, 0);
    console.log(`Conectado a ${mixerName || mixerIp} · IP ${mixerIp}${fallos ? ` (antes hubo ${fallos} envíos fallidos)` : ''}`);
    sendNow('/xremote');
    subscribeMeters();
    queryAll();
    // Si el detector de acoples estaba en marcha, sigue (como un FBD de hardware).
    if (datos.fbd.activo && !fbd.activo) setTimeout(iniciarFbd, 3000);
    broadcast('status', statusPayload());
  }
  if (msg.address === '/meters/1' && msg.args[0]?.type === 'b') { meters = parseMeterBlob(msg.args[0].value); meterDirty = true; return; }
  if (msg.address === '/meters/5' && msg.args[0]?.type === 'b') {
    const v = parseMeterBlob(msg.args[0].value);
    ultranet = Array.from(v); // todas las salidas: 6 aux, L/R, 16 Ultranet, 18 USB y auriculares (la página de ruteo)
    ultranetDirty = true;
    return;
  }
  if (msg.address === '/meters/3' && msg.args[0]?.type === 'b') { fxMet = parseMeterBlob(msg.args[0].value); fxMetDirty = true; return; }
  if (msg.address === '/meters/6' && msg.args[0]?.type === 'b') { gr = parseMeterBlob(msg.args[0].value).map((v) => (v <= -100 ? 0 : Math.abs(v))); grDirty = true; return; }
  if (msg.address === '/meters/4' && msg.args[0]?.type === 'b') {
    rta = parseMeterBlob(msg.args[0].value); rtaDirty = true;
    if (!usbStop && rta.length) { feed(A.toGrid(rta), 'rta'); detectar(rta, null); }
    return;
  }
  const a = msg.args[0];
  if (a && msg.address !== '/xinfo' && a.type !== 'b') {
    types[msg.address] = a.type;
    if (!colaEsc.has(msg.address)) setState(msg.address, a.value); // si hay un valor más nuevo por enviar, manda ese
    ultimaResp.set(msg.address, Date.now());
  }
  if (enVuelo.delete(msg.address)) bombearConsultas();
  if (barrera && msg.address === barrera.addr) { barrera = null; bombearEscrituras(); }
});

udp.on('error', (e) => console.error('UDP:', e.message));

udp.bind(0, () => {
  udp.setBroadcast(true);
  tick();
  setInterval(tick, 3000);
});

function broadcastAddresses() {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const ip = i.address.split('.').map(Number);
      const mask = i.netmask.split('.').map(Number);
      out.add(ip.map((o, k) => (o | (~mask[k] & 255))).join('.'));
    }
  }
  return [...out];
}

let tickCount = 0;
function tick() {
  tickCount++;
  // Sin conexión, se busca también por broadcast aunque la IP esté configurada: en alguna red la consola no
  // respondía a las consultas directas hasta haberla buscado así (las respuestas de otras IP se ignoran).
  if (!mixerIp || !connected) {
    const m = oscMessage('/xinfo');
    // Los errores del broadcast van aparte y sin avisar: alguna interfaz puede no tener red (no dicen nada de la consola).
    const bc = udpDiag.broadcast;
    for (const addr of broadcastAddresses()) udp.send(m, MIXER_PORT, addr, (e) => { if (e) { const k = `${addr} ${e.code || e.message}`; bc.errores[k] = (bc.errores[k] || 0) + 1; } else bc.enviados++; });
  }
  if (!mixerIp) return;
  sendNow('/xinfo');
  // /xremote y /meters caducan a los 10 s; se renuevan cada ~6 s.
  if (tickCount % 2 === 0) { sendNow('/xremote'); subscribeMeters(); }
  if (connected && Date.now() - lastSeen > 12000) {
    connected = false;
    meters = [];
    console.log('Se perdió la conexión con la mezcladora. Reintentando…');
    broadcast('status', statusPayload());
  }
  if (connected && tickCount % 40 === 0) queryAll();
}

// ---------------------------------------------------------------- Estado y difusión

const clients = new Set(); // { res, tecnico }
let pending = {};
let flushTimer = null;

function setState(address, value) {
  if (state[address] === value) return;
  const ft = /^\/fx\/([1-4])\/type$/.exec(address);
  if (ft) { const antes = state[address]; fxTipo[ft[1]] = value; if (antes !== undefined) fxCambiado(ft[1]); }
  if (address.endsWith('/mix/fader')) fbdFader(address, value);
  state[address] = value;
  pending[address] = value;
  if (/^\/(lr|bus\/\d)\/(eq\/|mix\/on$|config\/name$)|^\/config\/buslink\//.test(address)) avisarSalidas();
  if (!flushTimer) flushTimer = setTimeout(flush, 40);
}

// Al cambiar el tipo de un efecto (desde la app o desde otra app), la consola carga sus valores por defecto y los
// parámetros cambian de significado (y algunos de tipo OSC): se olvida su tipo y se vuelven a pedir.
const fxTimers = {};
function fxCambiado(n) {
  for (let p = 1; p <= FX.PARAMS; p++) delete types[`/fx/${n}/par/${pad2(p)}`];
  clearTimeout(fxTimers[n]);
  fxTimers[n] = setTimeout(() => {
    if (!connected) return;
    for (let p = 1; p <= FX.PARAMS; p++) enqueue(`/fx/${n}/par/${pad2(p)}`);
  }, 500);
}

// El detector solo cuenta su estado cada segundo cuando está encendido: si está apagado y cambia la EQ, el mute o el
// nombre de una salida, se avisa igual (lo usan la página de Acoples y el asistente de ring-out).
let salidasTimer = null;
function avisarSalidas() { salidasTimer ||= setTimeout(() => { salidasTimer = null; avisarFbd(); }, 250); }

function flush() {
  flushTimer = null;
  const p = pending;
  pending = {};
  broadcast('update', p);
}

function broadcast(event, data, onlyTech = false) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) if (!onlyTech || c.tecnico) escribirA(c, line);
}
// Un cliente que no lee (móvil dormido, conexión colgada) no puede llenar la memoria: se corta y ya se reconectará.
function escribirA(c, line) {
  if (c.res.writableLength > 2_000_000) { c.res.destroy(); return; }
  c.res.write(line);
}

// Medidores a ~12 fps; RTA solo a quien está en modo técnico.
setInterval(() => {
  if (meterDirty && clients.size) { meterDirty = false; broadcast('meters', meters.map((v) => Math.round(v * 2) / 2)); }
  if (rtaDirty && Date.now() < rtaUntil) { rtaDirty = false; broadcast('rta', rta.map((v) => Math.round(v)), true); }
  if (ultranetDirty && Date.now() < ultranetUntil) { ultranetDirty = false; broadcast('ultranet', ultranet.map((v) => Math.round(v * 2) / 2), true); }
  if (grDirty && Date.now() < grUntil) { grDirty = false; broadcast('reduccion', Array.from(gr, (v) => Math.round(v * 2) / 2), true); }
  if (fxMetDirty && Date.now() < fxMetUntil) { fxMetDirty = false; broadcast('fxmeters', fxMet.map((v) => Math.round(v * 2) / 2), true); }
}, 80);

function statusPayload() {
  return { connected, mixerName: mixerName || mixerIp || '' };
}

// ---------------------------------------------------------------- Actualizaciones desde GitHub
// Se buscan solas (al arrancar y cada 6 h), pero solo se instalan cuando el técnico lo pide.
const DIR_DATOS = process.env.XR_DIR_DATOS || path.dirname(path.resolve(DATOS));
const RESPALDO = path.join(DIR_DATOS, 'version-anterior');
const SUPERVISADO = process.env.XR_SUPERVISADO === '1';
const act = { repo: upd.repoDe(config), ultima: null, comprobado: 0, error: '', estado: 'inactivo' };
const motivoNoAplicar = () => (fs.existsSync(path.join(__dirname, '.git'))
  ? 'Esta copia es un repositorio git: actualízala con «git pull».'
  : !SUPERVISADO ? 'El servidor no funciona como servicio: actualízalo a mano y reinícialo.' : '');

function estadoActualizacion() {
  const r = upd.estadoRespaldo(RESPALDO);
  return {
    repo: act.repo, actual: upd.VERSION, estado: act.estado, comprobado: act.comprobado, error: act.error,
    nueva: act.ultima && { version: act.ultima.version, nombre: act.ultima.nombre, notas: act.ultima.notas, url: act.ultima.url, fecha: act.ultima.fecha },
    motivo: motivoNoAplicar(),
    // Aviso si el supervisor tuvo que volver atrás porque la versión nueva no arrancaba.
    revertida: r?.estado === 'revertida' && Date.now() - r.revertida < 7 * 864e5 ? { de: r.a, a: r.de } : null,
  };
}
const avisarActualizacion = () => broadcast('actualizacion', estadoActualizacion(), true);

let timerAct = null;
async function buscarActualizacion() {
  clearTimeout(timerAct);
  if (!act.repo || act.estado !== 'inactivo') return;
  act.estado = 'buscando';
  avisarActualizacion();
  try {
    const u = await upd.buscar(act.repo, config.githubToken);
    // Una versión que ya se instaló y no arrancó no se vuelve a ofrecer (se espera a la siguiente).
    const fallida = upd.estadoRespaldo(RESPALDO);
    const descartada = fallida?.estado === 'revertida' && u && upd.cmpVer(u.version, fallida.a) === 0;
    act.ultima = u && !descartada && upd.cmpVer(u.version, upd.VERSION) > 0 ? u : null;
    act.error = '';
    if (act.ultima) console.log(`Nueva versión disponible en GitHub: ${act.ultima.version} (instalada: ${upd.VERSION}).`);
  } catch (e) {
    act.error = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|timeout|aborted/i.test(e.message + (e.cause?.code || ''))
      ? 'Sin conexión a internet: se volverá a intentar.' : e.message;
  }
  act.comprobado = Date.now();
  act.estado = 'inactivo';
  avisarActualizacion();
  timerAct = setTimeout(buscarActualizacion, act.error ? 30 * 60000 : 6 * 3600000); // sin internet: cada 30 min
}
if (act.repo) timerAct = setTimeout(buscarActualizacion, 20000);

async function aplicarActualizacion() {
  const u = act.ultima;
  act.estado = 'descargando';
  act.error = '';
  avisarActualizacion();
  try {
    console.log(`Descargando la versión ${u.version} desde GitHub…`);
    const archivos = await upd.preparar(u, config.githubToken);
    upd.aplicar(archivos, RESPALDO, u.version);
    console.log(`Versión ${u.version} instalada (${archivos.length} archivos). Reiniciando…`);
    act.estado = 'reiniciando';
    avisarActualizacion();
    setTimeout(() => process.exit(0), 800); // servicio.js lo vuelve a lanzar con la versión nueva
  } catch (e) {
    act.estado = 'inactivo';
    act.error = e.message;
    console.error('Actualización fallida: ' + e.message);
    avisarActualizacion();
  }
}

// ---------------------------------------------------------------- Vista del servidor
let puertoReal = WEB_PORT;
let mdns = null;
const esLocal = (req) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '');
// Las peticiones locales sin PIN deben ser JSON: otra web abierta en este equipo no puede enviarlas sin permiso (CORS).
const autorizadoServidor = (req) => pinOk(req) || (esLocal(req) && (req.method === 'GET' || /^application\/json/.test(req.headers['content-type'] || '')));
const sufijoPuerto = () => (puertoReal === 80 ? '' : ':' + puertoReal);

function direcciones() {
  const ips = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push({ ip: i.address, iface, mask: i.netmask });
  }
  const n = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);
  const conConsola = (i) => mixerIp && ((n(i.ip) & n(i.mask)) >>> 0) === ((n(mixerIp) & n(i.mask)) >>> 0);
  ips.sort((a, b) => conConsola(b) - conConsola(a));
  return {
    nombre: NOMBRE_RED && mdns?.estado().activo ? `http://${NOMBRE_RED}.local${sufijoPuerto()}` : '',
    ips: ips.map((i) => ({ url: `http://${i.ip}${sufijoPuerto()}`, iface: i.iface, consola: !!conConsola(i) })),
  };
}

function estadoServidor() {
  return {
    version: upd.VERSION, node: process.version, plataforma: `${os.type()} ${os.release()}`, equipo: os.hostname(),
    inicio: INICIO, ahora: Date.now(), puerto: puertoReal, puertoPedido: WEB_PORT, supervisado: SUPERVISADO, datos: DIR_DATOS,
    mdns: mdns ? mdns.estado() : { activo: false, nombre: NOMBRE_RED ? NOMBRE_RED + '.local' : '', error: NOMBRE_RED ? 'arrancando' : 'desactivado' },
    direcciones: direcciones(), pinPorDefecto: PIN === '1234', tecnico: !!PIN,
    consola: { conectada: connected, nombre: mixerName, ip: mixerIp || '', firmware: mixerFw, vista: lastSeen, udp: udpDiag },
    dispositivos: listaDispositivos(), actualizacion: estadoActualizacion(), registro: REGISTRO.slice(-150),
  };
}

setInterval(() => { for (const c of clients) escribirA(c, ': ping\n\n'); }, 15000);

// ---------------------------------------------------------------- Analizador (espectro, resonancias, asistente)

const USB_CFG = config.audioUSB?.activo ? config.audioUSB : null;
const USB_OK = !!USB_CFG && usb.hasFfmpeg();
if (USB_CFG && !USB_OK) console.log('  ⚠  audioUSB activado pero ffmpeg no está instalado (brew install ffmpeg). Se usará el RTA de la consola.');
let usbStop = null, usbCanal = 0, usbTimer = null;
let avgP = null;          // media de potencia (suavizado exponencial)
let fuente = 'rta';
let captura = null;       // { canal, perfil, fin, frames, niveles }
const deshacer = {};      // canal -> valores anteriores
const deshacerEq = {};    // canal -> EQ (1 o 2) que estaba activa antes de aplicar el asistente en la otra
const deshacerSlot = {};  // canal -> EQ (1 o 2) en la que se aplicaron los cambios que se pueden deshacer

// Activa el análisis del canal durante ms milisegundos (RTA de la consola o USB).
function analizar(ch, ms) {
  if (fbd.activo) return; // el detector de acoples está usando el analizador
  fuenteRTA(ch, ch - 1, ms);
  if (USB_OK && (usbCanal !== ch || !usbStop)) {
    usbStop?.();
    usbCanal = ch;
    usbStop = usb.start(USB_CFG, ch, (sp) => { feed(sp, 'usb'); detectar(sp, sp.fino); });
  }
  clearTimeout(usbTimer);
  usbTimer = setTimeout(() => { usbStop?.(); usbStop = null; }, rtaUntil - Date.now() + 500);
}

// Cambia la fuente del RTA de la consola. key: número de canal o 'o:<salida>'; idx: posición en la lista de la consola.
function fuenteRTA(key, idx, ms) {
  if (rtaCanal !== key) {
    rtaCanal = key;
    avgP = null;
    sendNow(RTA_FUENTE, [{ type: 'i', value: idx + RTA_DESPLAZAMIENTO }]);
  }
  const wasOff = Date.now() >= rtaUntil;
  rtaUntil = Math.max(rtaUntil, Date.now() + ms);
  if (wasOff) subscribeMeters();
}

function feed(spec, src) {
  fuente = src;
  const p = spec.map((v) => Math.pow(10, v / 10));
  avgP = avgP ? avgP.map((v, i) => v * 0.8 + p[i] * 0.2) : p;
  if (captura && captura.canal === rtaCanal) {
    captura.frames.push(spec);
    captura.tiempos.push(Date.now()); // para medir cómo cae el sonido tras cada sílaba (sala)
  }
}

// Envía el espectro suavizado y las resonancias a los técnicos (~4 veces por segundo).
setInterval(() => {
  if (!avgP || Date.now() >= rtaUntil) return;
  const esp = avgP.map((v) => 10 * Math.log10(v + 1e-12));
  broadcast('analisis', {
    canal: rtaCanal, fuente,
    espectro: esp.map((v) => Math.round(v * 10) / 10),
    resonancias: A.resonancias(esp, { min: 4 }),
  }, true);
}, 250);

// toma: devolver también los espectros fotograma a fotograma (la prueba con la consola los guarda para ajustar sala()).
function iniciarCaptura(ch, perfil, segundos, toma = false) {
  analizar(ch, segundos * 1000 + 3000);
  captura = { canal: ch, perfil, toma, inicio: Date.now(), fin: Date.now() + segundos * 1000, frames: [], tiempos: [], niveles: [] };
  const t = setInterval(() => {
    const c = captura;
    const lvl = meters[ch - 1];
    if (lvl != null) c.niveles.push(lvl);
    const prog = Math.min(1, (Date.now() - c.inicio) / (c.fin - c.inicio));
    broadcast('asistente', { canal: ch, estado: 'escuchando', progreso: Math.round(prog * 100) / 100 }, true);
    if (prog < 1) return;
    clearInterval(t);
    captura = null;
    const base = '/ch/' + pad2(ch);
    const r = c.frames.length < 5
      ? { error: 'No llegaron datos del analizador. Comprueba la conexión con la consola (y el RTA con diagnostico.js).' }
      : A.asistente(base, perfil, A.powerMean(c.frames), c.niveles, state, { frames: c.frames, tiempos: c.tiempos });
    if (c.toma && !r.error) {
      r.toma = { fuente, frames: c.frames.map((f) => f.map((v) => Math.round(v * 10) / 10)), tiempos: c.tiempos.map((x) => x - c.tiempos[0]), niveles: c.niveles };
    }
    broadcast('asistente', { canal: ch, estado: r.error ? 'error' : 'listo', ...r }, true);
  }, 100);
}

// ---------------------------------------------------------------- Detector de acoples (FBD en las salidas)
// Un detector por salida (Main LR y Mezclas 1-6), cada uno con sus muescas en la EQ de 6 bandas de esa salida.
// El RTA de la consola analiza una fuente cada vez: el servidor va rotando por las salidas activas,
// se queda más tiempo si ve algo sospechoso y salta a la salida cuyo fader se está moviendo (ring-out).

// Número de cada salida en /-stat/rta/source, observado en la XR18 (firmware 1.16) desde la MIX-APP:
// canales 1-16 = 0-15, aux = 16, FX 1-4 = 17-20, Bus 1-6 = 21-26, FX sends = 27-30, Main LR = 31.
const RTA_SALIDAS = { lr: 31, b1: 21, b2: 22, b3: 23, b4: 24, b5: 25, b6: 26, ...(config.rtaSalidas || {}) };
const ESPERA_CAMBIO = 250;  // ms tras cambiar la fuente del RTA antes de fiarse del espectro
const TURNO = 1300;         // ms por salida en la rotación
const TURNO_MAX = 4000;     // ms si hay un pico sospechoso creciendo
const FOCO = 6000;          // ms que se queda en una salida cuyo fader se acaba de mover

datos.fbd = { escena: 'prueba', modo: 'manual', max: -12, activo: false, salidas: {}, ...(datos.fbd || {}) };
const fbd = { activo: false, det: {}, lista: [], actual: null, desde: 0, foco: null };
let fbdId = 0;

// Salidas físicas; un par de mezclas enlazadas en la consola es una sola salida estéreo.
function salidas() {
  const out = [{ id: 'lr', nombre: 'Main LR', bases: ['/lr'], fader: '/lr/mix/fader' }];
  for (const b of BUSES) {
    const odd = b % 2 === 1, pair = odd ? `${b}-${b + 1}` : `${b - 1}-${b}`;
    const linked = state['/config/buslink/' + pair] === 1;
    if (linked && !odd) continue;
    const name = (n) => state[`/bus/${n}/config/name`] || '';
    out.push(linked
      ? { id: 'b' + b, nombre: `Mezcla ${pair}`, sub: name(b), bases: [`/bus/${b}`, `/bus/${b + 1}`], fader: `/bus/${b}/mix/fader` }
      : { id: 'b' + b, nombre: `Mezcla ${b}`, sub: name(b), bases: [`/bus/${b}`], fader: `/bus/${b}/mix/fader` });
  }
  return out;
}
const salidaOn = (id) => datos.fbd.salidas[id] !== false; // por defecto, todas
const salidaDe = (id) => salidas().find((o) => o.id === id);

function muescasDe(o) {
  const propias = datos.muescas[o.bases[0]] || [];
  return FB.bandas(o.bases[0], 6, state).filter((b) => propias.includes(b.n) && b.g < -0.2)
    .map((b) => ({ banda: b.n, f: Math.round(FB.fDe(b.v) * 10) / 10, g: Math.round(b.g * 4) / 4 }));
}

function estadoFbd() {
  const c = datos.fbd;
  return {
    activo: fbd.activo, escena: c.escena, modo: c.modo, max: c.max, actual: fbd.actual,
    foco: fbd.foco && fbd.foco.hasta > Date.now() ? fbd.foco.id : null,
    salidas: salidas().map((o) => ({
      id: o.id, nombre: o.nombre, sub: o.sub, on: salidaOn(o.id), base: o.bases[0],
      muescas: muescasDe(o), libres: FB.contarLibres(o.bases[0], 6, state),
      // Las 6 bandas de la EQ de la salida: muesca del detector, usada por ti, o libre.
      bandas: FB.bandas(o.bases[0], 6, state).map((b) => {
        const propia = (datos.muescas[o.bases[0]] || []).includes(b.n) && b.g < -0.2;
        const libre = b.type !== 0 && b.type !== 5 && Math.abs(b.g) < 0.3;
        return { n: b.n, tipo: propia ? 'muesca' : libre ? 'libre' : 'usada', f: Math.round(FB.fDe(b.v)), g: Math.round(b.g * 4) / 4 };
      }),
      eqOn: !!state[o.bases[0] + '/eq/on'],
      geq: (state[o.bases[0] + '/eq/mode'] ?? 0) !== 0,
      silenciada: state[o.fader.replace(/fader$/, 'on')] === 0,
      hecho: roHechos[o.id] || null, // último ring-out de esta salida desde que arrancó el servidor
    })),
    lista: fbd.lista.slice(-20),
    ringout: roEstado(),
  };
}
const avisarFbd = () => broadcast('acoples', estadoFbd(), true);

function aplicarMuesca(e) {
  const o = salidaDe(e.salida);
  if (!o) return;
  const base = o.bases[0];
  const propias = (datos.muescas[base] ||= []);
  const r = FB.muesca(base, 6, e.f, state, propias, { max: datos.fbd.max });
  // En un par enlazado, la misma muesca en las dos mezclas.
  for (const b of o.bases) for (const c of r.cambios) writeOsc(c.addr.replace(base, b), c.value);
  if (r.banda && !propias.includes(r.banda)) {
    propias.push(r.banda);
    for (const b of o.bases.slice(1)) datos.muescas[b] = [...propias];
    guardarDatos();
  }
  Object.assign(e, { estado: r.estado, banda: r.banda, g: r.g, fConsola: r.f && Math.round(r.f * 10) / 10 });
  if (r.cambios.length) fbd.det[o.id]?.pausa(e.f, 1500);
  if (r.cambios.length) registrarEvento(`Acoples en ${o.nombre}: ${r.estado === 'profundizada' ? 'muesca más honda' : 'muesca'} en ${Math.round(e.f)} Hz (${r.g} dB, banda ${r.banda})`);
  console.log(`Acoples ${o.nombre}: ${e.f} Hz → ${r.estado}${r.banda ? ` (banda ${r.banda}, ${r.g} dB)` : ''}`);
  if (ro && ro.salida === o.id) roAcople(e, r);
}

function detectar(spec, fino) {
  if (!fbd.activo || typeof rtaCanal !== 'string' || rtaCanal !== 'o:' + fbd.actual) return;
  if (Date.now() - fbd.desde < ESPERA_CAMBIO) return;
  const id = fbd.actual;
  if (ro?.salida === id) ro.oido = Date.now();
  const det = (fbd.det[id] ||= new FB.Detector(datos.fbd.escena));
  const nuevos = det.push(spec, Date.now(), fino);
  for (const a of nuevos) {
    let e = fbd.lista.find((x) => x.salida === id && Math.abs(Math.log2(x.f / a.f)) < 1 / 12 && x.estado !== 'quitada');
    if (e?.estado === 'ignorada') continue;
    if (e) Object.assign(e, a, { veces: e.veces + 1, t: Date.now() });
    else { e = { id: ++fbdId, salida: id, ...a, veces: 1, t: Date.now(), estado: 'pendiente' }; fbd.lista.push(e); }
    if (datos.fbd.modo === 'auto' || ro?.salida === id && ro.fase !== 'fin') aplicarMuesca(e);
    else { e.estado = e.banda ? 'persiste' : 'pendiente'; console.log(`Acoples ${id}: ${a.f} Hz (+${a.prominencia} dB) → ${e.estado}`); }
  }
  if (nuevos.length) { fbd.lista = fbd.lista.slice(-20); avisarFbd(); }
}

function irA(id) {
  fbd.actual = id;
  fbd.desde = Date.now();
  fuenteRTA('o:' + id, RTA_SALIDAS[id], 3000);
}

// Rotación por las salidas activas.
setInterval(() => {
  if (!fbd.activo) return;
  const now = Date.now();
  const activas = salidas().filter((o) => salidaOn(o.id)).map((o) => o.id);
  if (!activas.length && !(ro && ro.fase !== 'fin')) { fbd.actual = null; return; }
  const wasOff = now >= rtaUntil;
  rtaUntil = Math.max(rtaUntil, now + 3000);
  if (wasOff) subscribeMeters();
  if (ro && ro.fase !== 'fin') { if (fbd.actual !== ro.salida) irA(ro.salida); return; } // ring-out: solo esa salida
  if (fbd.foco && (fbd.foco.hasta < now || !activas.includes(fbd.foco.id))) fbd.foco = null;
  if (fbd.foco) { if (fbd.actual !== fbd.foco.id) irA(fbd.foco.id); return; }
  if (!activas.includes(fbd.actual)) { irA(activas[0]); return; }
  const t = now - fbd.desde;
  const sospecha = (fbd.det[fbd.actual]?.tracks || []).some((tr) => !tr.avisado && tr.frames >= 3);
  if (t < TURNO || (sospecha && t < TURNO_MAX)) return;
  if (activas.length > 1) irA(activas[(activas.indexOf(fbd.actual) + 1) % activas.length]);
  else fbd.desde = now;
}, 100);

// Ring-out: al mover el fader de una salida, el detector se queda escuchándola.
function fbdFader(addr, value) {
  if (ro) roFader(addr, value);
  if (!fbd.activo) return;
  const o = salidas().find((x) => x.fader === addr || x.bases.some((b) => b + '/mix/fader' === addr));
  if (o && salidaOn(o.id)) fbd.foco = { id: o.id, hasta: Date.now() + FOCO };
}

function iniciarFbd() {
  fbd.activo = true;
  fbd.det = {};
  fbd.actual = null;
  datos.fbd.activo = true;
  guardarDatos();
  console.log(`Detector de acoples en marcha (${datos.fbd.modo}, ${datos.fbd.escena}): ${salidas().filter((o) => salidaOn(o.id)).map((o) => o.nombre).join(', ')}`);
}
function pararFbd() {
  if (ro && ro.fase !== 'fin') roFin('parado');
  fbd.activo = false;
  fbd.actual = null;
  fbd.foco = null;
  datos.fbd.activo = false;
  guardarDatos();
}

// ---------------------------------------------------------------- Ring-out guiado
// Para la prueba de sonido, sin música y con los micrófonos abiertos: sube el fader de una salida poco a poco;
// cuando acopla, el detector corta con una muesca y el fader retrocede unos dB; luego sigue subiendo.
// Acaba al llegar al tope (12 dB por encima del nivel de partida), sin bandas libres o tras varios acoples,
// y dice cuánto margen queda entre el nivel de antes y el acople.
// Como dice el manual: no más de 4 muescas por salida y trabajar unos 6 dB por debajo del acople.
const RO = { PASO: 1, CADA: 1200, RETRO: 4, PAUSA: 2500, SUBIDA: 12, MAX_ACOPLES: 4, MARGEN: 6, SORDO: 400, SIN_DATOS: 1000 };
const faderDb = (f) => (f <= 0 ? -90 : f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f * 480 - 90);
const dbFader = (d) => (d >= 10 ? 1 : d >= -10 ? (d + 30) / 40 : d >= -30 ? (d + 50) / 80 : d >= -60 ? (d + 70) / 160 : d > -90 ? (d + 90) / 480 : 0);
const r1 = (v) => Math.round(v * 10) / 10;
let ro = null;
const roHechos = {};

function roEstado() {
  if (!ro) return null;
  const { timer, esperado, oido, ...pub } = ro;
  return { ...pub, actual: r1(faderDb(state[ro.fader] ?? 0)) };
}
function roEscribir(db) {
  db = Math.min(10, Math.max(-90, db));
  ro.esperado = dbFader(db);
  writeOsc(ro.fader, ro.esperado);
}
// Si alguien mueve el fader de la salida durante la subida automática, sigue a mano (no se pelea con él).
function roFader(addr, value) {
  if (addr !== ro.fader || ro.fase === 'fin' || !ro.auto) return;
  if (ro.esperado != null && Math.abs(value - ro.esperado) > 0.015) { ro.auto = false; ro.fase = 'manual'; ro.aviso = 'Moviste el fader: sigue tú a mano (el detector sigue cortando).'; avisarFbd(); }
}
function roIniciar(id, auto) {
  const o = salidaDe(id);
  ro = {
    salida: id, nombre: o.nombre, sub: o.sub, fader: o.fader, auto, fase: auto ? 'subiendo' : 'manual', colchon: RO.MARGEN, maxMuescas: RO.MAX_ACOPLES,
    encendio: !fbd.activo, antes: r1(faderDb(state[o.fader] ?? 0)), acoples: [], siguiente: Date.now() + 1500,
    oido: Date.now() + 2000, // margen para que llegue el primer espectro de esta salida
  };
  const desde = Math.max(ro.antes, -30); // con el fader muy abajo se empieza en −30 dB
  ro.desde = desde;
  ro.techo = Math.min(10, r1(desde + RO.SUBIDA));
  ro.maximo = desde;
  if (ro.encendio) iniciarFbd();
  fbd.det[id] = new FB.Detector('prueba'); // la sensibilidad de prueba de sonido durante el ring-out
  if (auto && ro.antes < desde) roEscribir(desde);
  ro.timer = setInterval(roPaso, 200);
  registrarEvento(`Ring-out en ${o.nombre}: empieza (fader ${ro.antes} dB)`);
  console.log(`Ring-out ${o.nombre}: desde ${desde} dB hasta ${ro.techo} dB (${auto ? 'automático' : 'a mano'})`);
  avisarFbd();
}
// Bajar el fader sin fiarse de un solo envío: si la consola no lo confirma, se repite hasta 10 s. Solo baja, nunca sube,
// y se deja en cuanto alguien mueve ese fader desde la app.
let roBajada = null;
function roAsegurar(addr, v) {
  const b = (roBajada = { addr, t: Date.now() });
  const paso = () => {
    if (roBajada !== b || Date.now() - b.t > 10000) return;
    if ((ultimaResp.get(addr) || 0) > b.t && state[addr] <= v + 0.002) { roBajada = null; return; }
    writeOsc(addr, v);
    setTimeout(() => { if (roBajada === b) enqueue(addr); }, 100);
    setTimeout(paso, 600);
  };
  paso();
}
function roPaso() {
  if (!ro || ro.fase === 'fin') return;
  const now = Date.now(), db = faderDb(state[ro.fader] ?? 0);
  // Sin el analizador de la consola no se oirían los acoples: no se sube, y si no vuelve enseguida se para la prueba.
  const sordo = now - ro.oido;
  if (sordo > RO.SIN_DATOS) { roFin('sin-datos'); return; }
  if (sordo > RO.SORDO) return;
  ro.maximo = Math.max(ro.maximo, r1(db));
  if (ro.fase === 'pausa') { if (now >= ro.hasta) { ro.fase = ro.auto ? 'subiendo' : 'manual'; ro.siguiente = now + RO.CADA; avisarFbd(); } return; }
  if (ro.fase !== 'subiendo' || now < ro.siguiente) return;
  // No sube mientras haya un pico sospechoso creciendo: espera a que el detector decida.
  if ((fbd.det[ro.salida]?.tracks || []).some((tr) => !tr.avisado && tr.frames >= 3)) { ro.siguiente = now + 300; return; }
  if (db >= ro.techo - 0.05) { roFin('tope'); return; }
  roEscribir(Math.min(ro.techo, r1(db + RO.PASO)));
  ro.siguiente = now + RO.CADA;
  avisarFbd();
}
function roAcople(e, r) {
  if (ro.fase === 'fin') return;
  const db = r1(faderDb(state[ro.fader] ?? 0));
  ro.acoples.push({ f: Math.round(e.fConsola || e.f), db, estado: r.estado, g: r.g ?? null, banda: r.banda ?? null });
  ro.aviso = null;
  // Retrocede para que deje de pitar mientras la muesca hace efecto.
  roEscribir(db - RO.RETRO);
  if (r.estado === 'sin-bandas' || r.estado === 'limite') { roFin(r.estado); return; }
  if (new Set(ro.acoples.map((a) => a.banda)).size >= RO.MAX_ACOPLES) { roFin('suficiente'); return; }
  ro.fase = 'pausa'; ro.hasta = Date.now() + RO.PAUSA;
  avisarFbd();
}
function roFin(motivo) {
  clearInterval(ro.timer);
  ro.fase = 'fin'; ro.motivo = motivo; ro.aviso = null;
  // Sin bandas libres o con la muesca ya al máximo, el último acople no se pudo quitar: ese es el límite exacto.
  // Si no, se llegó más arriba sin que acoplara (el límite real está por encima de lo alcanzado).
  const ult = ro.acoples.at(-1);
  ro.exacto = motivo === 'sin-bandas' || motivo === 'limite';
  ro.limite = ro.exacto ? ult.db : ro.maximo;
  ro.primero = ro.acoples[0]?.db ?? null;
  ro.ganado = ro.primero != null ? r1(ro.limite - ro.primero) : null;
  ro.margen = r1(ro.limite - ro.antes);
  ro.seguro = r1(ro.limite - RO.MARGEN);
  // Se queda en un nivel seguro: el de antes (o, si se llevó a mano, donde lo dejaste) si queda al menos MARGEN dB
  // por debajo del límite; si no, límite − MARGEN.
  const base = ro.auto ? ro.antes : r1(faderDb(state[ro.fader] ?? 0));
  const final = ro.acoples.length ? Math.min(base, ro.seguro) : base;
  roEscribir(final);
  ro.final = r1(final);
  if (motivo === 'sin-datos') roAsegurar(ro.fader, ro.esperado);
  if (motivo !== 'cancelado' && motivo !== 'parado' && motivo !== 'sin-datos') roHechos[ro.salida] = { t: Date.now(), acoples: ro.acoples.length, ganado: ro.ganado, final: ro.final };
  delete fbd.det[ro.salida]; // vuelve a la sensibilidad elegida en el panel
  if (ro.encendio && fbd.activo) { ro.encendio = false; pararFbd(); }
  registrarEvento(`Ring-out en ${ro.nombre}: ${ro.acoples.length} acople(s)${ro.ganado != null ? `, +${ro.ganado} dB ganados` : ''}; fader a ${ro.final} dB`);
  console.log(`Ring-out ${ro.nombre}: fin (${motivo}), ${ro.acoples.length} acoples, fader ${ro.final} dB`);
  avisarFbd();
}

// Estado (muescas, bandas libres, salida actual) para los técnicos, una vez por segundo.
setInterval(() => { if (fbd.activo) avisarFbd(); }, 1000);

// ---------------------------------------------------------------- EQ 1 / EQ 2 por canal
// Dos ajustes de EQ (con el paso alto) por canal, para cuando dos personas usan el mismo micrófono.
// La consola siempre tiene el ajuste activo; al cambiar, se guarda el actual y se carga el otro.
const eqSlotAddrs = (ch) => {
  const b = '/ch/' + pad2(ch);
  return [b + '/eq/on', b + '/preamp/hpon', b + '/preamp/hpf',
    ...[1, 2, 3, 4].flatMap((n) => ['type', 'f', 'g', 'q'].map((k) => `${b}/eq/${n}/${k}`))];
};
const eqSnap = (ch) => Object.fromEntries(eqSlotAddrs(ch).filter((a) => state[a] !== undefined).map((a) => [a, state[a]]));
const eqSlotsDe = (ch) => (datos.eqSlots[ch] ||= { activo: 1, nombres: ['', ''], slots: [null, null] });
// Guarda la EQ activa y carga la otra en la consola.
function cambiarEq(ch, slot) {
  const e = eqSlotsDe(ch);
  if (slot === e.activo) return;
  e.slots[e.activo - 1] = eqSnap(ch);
  const destino = e.slots[slot - 1];
  if (destino) {
    for (const [a, v] of Object.entries(destino)) if (eqSlotAddrs(ch).includes(a)) writeOsc(a, v);
  } else {
    e.slots[slot - 1] = eqSnap(ch); // la primera vez, EQ 2 parte de una copia de EQ 1
  }
  e.activo = slot;
  console.log(`Canal ${ch}: EQ ${slot}${e.nombres[slot - 1] ? ' (' + e.nombres[slot - 1] + ')' : ''}`);
  guardarDatos();
  broadcast('eqslots', { canal: ch, ...e }, true);
}

// ---------------------------------------------------------------- HTTP

const pines = SEG.crearPin(PIN);
const ipDe = (req) => (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
const pinOk = (req) => pines.comprobar(ipDe(req), req.headers['x-pin']);
// EventSource no admite cabeceras: tras entrar con el PIN, el técnico recibe esta clave para su escucha.
const claveEscucha = () => crypto.createHmac('sha256', datos.secreto).update('escucha|' + PIN).digest('hex').slice(0, 40);
function escuchaOk(k) {
  const a = Buffer.from(String(k || '')), b = Buffer.from(claveEscucha());
  return !!PIN && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readJson(req, cb, max = 20000) {
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > max) req.destroy(); });
  req.on('end', () => {
    let b = null;
    try { b = JSON.parse(body); } catch { /* cb(null): petición no válida */ }
    Promise.resolve().then(() => cb(b)).catch((e) => { console.error(`Error en ${req.url}: ${e.message}`); req.respuesta?.headersSent || req.respuesta?.writeHead(500).end(); });
  });
}

function writeOsc(addr, value) {
  const t = typeOf(addr);
  let v = value;
  if (t === 's') v = String(value).replace(/[^\x20-\x7EÀ-ÿ]/g, '').slice(0, 16); // la XR18 guarda hasta 16
  else if (t === 'i') v = Math.max(0, Math.min(100, Math.round(Number(value))));
  else v = Math.min(1, Math.max(0, Number(value)));
  if (t !== 's' && !Number.isFinite(v)) return false;
  encolarEscritura(addr, [{ type: t, value: v }]);
  setState(addr, v);
  return true;
}

// ---------------------------------------------------------------- Dispositivos conectados
function equipoDe(ua = '') {
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && /Mobile/.test(ua))) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android' : 'Tablet Android';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Navegador';
}
const clientePorCid = (cid) => [...clients].find((c) => c.cid === String(cid || '')) || null;
function listaDispositivos() {
  return [...clients].filter((c) => !c.pendiente).map((c) => ({ cid: c.cid, h: c.h, ip: c.ip, equipo: c.equipo, tecnico: c.tecnico, mix: c.mix, desde: c.desde }))
    .sort((a, b) => (a.tecnico - b.tecnico) || (a.mix - b.mix) || (a.desde - b.desde));
}
let avisoDisp = null;
const avisarDispositivos = () => { clearTimeout(avisoDisp); avisoDisp = setTimeout(() => broadcast('dispositivos', listaDispositivos(), true), 150); };

// ---------------------------------------------------------------- Mensajes del técnico a los músicos
let ultimoMensaje = null; // { id, texto, a, t, destinos: Set(cid), vistos: Set(cid) }
const paraCliente = (m, c) => !c.tecnico && !c.pendiente && (m.a === 'todos' || m.a === 'mix:' + c.mix || m.a === 'cid:' + c.cid);
const mensajePublico = (m) => ({ id: m.id, texto: m.texto, t: m.t });
const estadoMensaje = () => ultimoMensaje && {
  id: ultimoMensaje.id, texto: ultimoMensaje.texto, a: ultimoMensaje.a, t: ultimoMensaje.t,
  destinos: ultimoMensaje.destinos.size, vistos: [...ultimoMensaje.vistos],
};
function enviarMensaje(texto, a) {
  const m = { id: crypto.randomUUID().slice(0, 8), texto, a, t: Date.now(), destinos: new Set(), vistos: new Set() };
  const line = `event: mensaje\ndata: ${JSON.stringify(mensajePublico(m))}\n\n`;
  for (const c of clients) if (paraCliente(m, c)) { c.res.write(line); m.destinos.add(c.cid); }
  ultimoMensaje = m;
  broadcast('mensajes', estadoMensaje(), true);
  return m;
}

// ---------------------------------------------------------------- Historial de cambios (para deshacer)
// Un arrastre de fader son decenas de envíos: se agrupan en una sola entrada (mismo origen y dirección, < 4 s).
const historial = [];
let histId = 0;
function quienDe(c) {
  if (!c) return { tipo: 'desconocido' };
  return { tipo: c.tecnico ? 'tecnico' : 'musico', mix: c.mix, equipo: c.equipo, ip: c.ip };
}
function registrar(c, addr, antes, despues, extra = {}) {
  if (addr.startsWith('/-stat/') || antes === despues) return;
  const quien = quienDe(c);
  const now = Date.now();
  const last = historial.find((h) => h.addr === addr && now - h.t2 < 4000);
  if (last && last.cid === c?.cid && !last.deshecho) {
    last.despues = despues; last.t2 = now;
    if (last.antes === despues) historial.splice(historial.indexOf(last), 1); // volvió a donde estaba
  } else {
    historial.unshift({ id: ++histId, t: now, t2: now, cid: c?.cid, quien, addr, antes, despues, ...extra });
    historial.length = Math.min(historial.length, 400);
  }
  avisarHistorial();
}
function registrarEvento(texto, c = null) {
  historial.unshift({ id: ++histId, t: Date.now(), t2: Date.now(), cid: c?.cid, quien: quienDe(c), evento: texto });
  historial.length = Math.min(historial.length, 400);
  avisarHistorial();
}
let avisoHist = null;
const avisarHistorial = () => { clearTimeout(avisoHist); avisoHist = setTimeout(() => broadcast('historial', historial.slice(0, 150), true), 300); };

// ---------------------------------------------------------------- Cada móvil, solo su mezcla
// Cada navegador tiene una clave al azar; aquí solo se guarda su huella. La primera mezcla libre que elige queda
// asignada a ese dispositivo y el servidor rechaza sus cambios en las demás. Para entrar en una mezcla con dueño
// hace falta que lo acepte quien la tiene o el técnico. Una mezcla que nadie usa en 12 h vuelve a estar libre.
const CADUCA = 12 * 3600e3;
const huella = (k) => (/^[a-z0-9]{20,64}$/.test(String(k || '')) ? crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 16) : '');
const enLinea = (h) => [...clients].some((c) => c.h === h && !c.tecnico);
const mixDe = (h) => (datos.asignadas[h] ? busVista(datos.asignadas[h].mix) : 0);
const duenos = (mix, menos = '') => Object.entries(datos.asignadas)
  .filter(([h, a]) => h !== menos && busVista(a.mix) === busVista(mix) && (enLinea(h) || Date.now() - a.visto < CADUCA)).map(([h]) => h);
const puedeEnMezcla = (h, mix) => !datos.bloqueo || (!!h && mixDe(h) === busVista(mix));
const enviarA = (h, ev, d) => { for (const c of clients) if (c.h === h && !c.tecnico && !c.pendiente) escribirA(c, `event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`); };
const miEstado = (h) => ({ bloqueo: datos.bloqueo, mia: mixDe(h), ocupadas: datos.bloqueo ? datos.vista.mezclas.filter((m) => duenos(m, h).length) : [] });
const listaAsignadas = () => ({ activo: datos.bloqueo, lista: Object.entries(datos.asignadas).map(([h, a]) => ({ h, mix: busVista(a.mix), equipo: a.equipo, visto: a.visto, enLinea: enLinea(h) })), peticiones: [...peticiones.values()].map(({ id, mix, equipo }) => ({ id, mix, equipo })) });
function avisarMezclas() {
  for (const c of clients) if (!c.tecnico && !c.pendiente) { if (datos.bloqueo) c.mix = mixDe(c.h); escribirA(c, `event: mimezcla\ndata: ${JSON.stringify(miEstado(c.h))}\n\n`); }
  broadcast('asignadas', listaAsignadas(), true);
  avisarDispositivos();
}
function asignar(h, mix, equipo) {
  if (!mix) delete datos.asignadas[h];
  else {
    // Quien la tuvo y ya no viene (más de 12 h) deja de ser dueño cuando otro la ocupa.
    const vivos = new Set(duenos(mix));
    for (const [k, a] of Object.entries(datos.asignadas)) if (k !== h && busVista(a.mix) === busVista(mix) && !vivos.has(k)) delete datos.asignadas[k];
    datos.asignadas[h] = { mix, equipo: equipo || datos.asignadas[h]?.equipo || '', visto: Date.now() };
    const todas = Object.entries(datos.asignadas); // que no crezca sin fin
    if (todas.length > 60) for (const [k] of todas.filter(([k]) => !enLinea(k)).sort((a, b) => a[1].visto - b[1].visto).slice(0, todas.length - 60)) delete datos.asignadas[k];
  }
  guardarDatos();
  avisarMezclas();
}
// Peticiones para entrar en una mezcla con dueño: caducan a los 90 s.
const peticiones = new Map(); // id -> { id, h, mix, equipo }
function pedirMezcla(h, mix, equipo) {
  for (const p of peticiones.values()) if (p.h === h) cerrarPeticion(p, null);
  if (peticiones.size >= 20) return false;
  const p = { id: crypto.randomUUID().slice(0, 8), h, mix: busVista(mix), equipo };
  peticiones.set(p.id, p);
  p.timer = setTimeout(() => cerrarPeticion(p, null), 90000);
  for (const d of duenos(mix, h)) enviarA(d, 'peticion', { id: p.id, mix: p.mix, equipo });
  broadcast('asignadas', listaAsignadas(), true);
  return true;
}
function cerrarPeticion(p, si) {
  clearTimeout(p.timer);
  peticiones.delete(p.id);
  for (const d of duenos(p.mix, p.h)) enviarA(d, 'peticionfin', { id: p.id });
  if (si) { asignar(p.h, p.mix, p.equipo); registrarEvento(`Mezcla ${p.mix}: se aceptó otro dispositivo (${p.equipo}).`); }
  else broadcast('asignadas', listaAsignadas(), true);
  enviarA(p.h, 'respuesta', { mix: p.mix, si: !!si, caducada: si === null });
}
setInterval(() => { // «visto»: mientras esté conectado, la mezcla sigue siendo suya
  let hay = false;
  for (const c of clients) if (!c.tecnico && datos.asignadas[c.h]) { datos.asignadas[c.h].visto = Date.now(); hay = true; }
  if (hay) guardarDatos();
}, 10 * 60e3);

// ---- «Mi mezcla»: guardar, recuperar y deshacer. El volumen general no se guarda ni se recupera, para que
// cargar una mezcla nunca suba de golpe todo lo que se oye en los in-ears.
const pilas = {}; // mezcla -> [{ t, addr?, antes: { dirección: valor } }]
function apilar(mix, addr, antes, texto = '') {
  const p = (pilas[busVista(mix)] ||= []), u = p[p.length - 1], n = Date.now();
  if (typeof addr === 'string') {
    if (antes === undefined) return;
    if (u && u.addr === addr && n - u.t < 1500) { u.t = n; return; } // el mismo arrastre
    p.push({ t: n, addr, antes: { [addr]: antes } });
  } else p.push({ t: n, texto, antes: addr });
  if (p.length > 40) p.shift();
}
const mezclaDeAddr = (a) => Number((a.match(/\/mix\/0([1-6])\/(?:level|pan)$/) || a.match(MASTER_RE) || [])[1]) || 0;
function dirsMezcla(mix) {
  const b = busVista(mix), par = ESTEREO && b % 2 && state[`/config/buslink/${b}-${b + 1}`] === 1, l = [];
  for (const s of STRIPS) { l.push(sendAddr(s, b)); if (par) l.push(`${s.base}/mix/${pad2(b)}/pan`); }
  return l;
}
const GUARDADAS_MAX = 8;
function miMezcla(mix, b) {
  const m = busVista(mix), lista = (datos.misMezclas[m] ||= []);
  let cambios = 0;
  const poner = (valores) => { const antes = {}; for (const [a, v] of Object.entries(valores)) if (musicianCanWrite(a) && Number.isFinite(v) && state[a] !== undefined && state[a] !== v) { antes[a] = state[a]; writeOsc(a, v); } return antes; };
  if (b.accion === 'guardar') {
    const nombre = String(b.nombre || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24);
    if (!nombre) return { estado: 400, error: 'Ponle un nombre.' };
    const valores = Object.fromEntries(dirsMezcla(m).filter((a) => state[a] !== undefined).map((a) => [a, state[a]]));
    if (!connected || !Object.keys(valores).length) return { estado: 409, error: 'La consola no está conectada.' };
    const i = lista.findIndex((x) => x.nombre.toLowerCase() === nombre.toLowerCase());
    const nueva = { id: crypto.randomUUID().slice(0, 8), nombre, fecha: Date.now(), valores };
    if (i >= 0) lista[i] = nueva;
    else { if (lista.length >= GUARDADAS_MAX) return { estado: 409, error: `Caben ${GUARDADAS_MAX} mezclas guardadas. Borra una para guardar otra.` }; lista.push(nueva); }
    guardarDatos();
  } else if (b.accion === 'cargar') {
    const g = lista.find((x) => x.id === b.id);
    if (!g) return { estado: 404, error: 'Esa mezcla ya no existe.' };
    if (!connected) return { estado: 409, error: 'La consola no está conectada.' };
    const antes = poner(g.valores);
    cambios = Object.keys(antes).length;
    if (cambios) apilar(m, antes, null, g.nombre);
    registrarEvento(`Mezcla ${m}: el músico cargó «${g.nombre}» (${Object.keys(antes).length} cambios).`);
  } else if (b.accion === 'borrar') {
    datos.misMezclas[m] = lista.filter((x) => x.id !== b.id);
    guardarDatos();
  } else if (b.accion === 'deshacer') {
    const u = pilas[m]?.pop();
    if (!u) return { estado: 409, error: 'No hay nada que deshacer.' };
    poner(u.antes);
  } else if (b.accion !== 'lista') return { estado: 400, error: 'Petición no válida.' };
  return { estado: 200, guardadas: datos.misMezclas[m].map(({ id, nombre, fecha }) => ({ id, nombre, fecha })), deshacer: pilas[m]?.length || 0, cambios };
}

// ---------------------------------------------------------------- Escenas
// Una escena es una foto de todos los parámetros que la app lee de la consola (+ grupos y EQ 1/EQ 2 de la app).
// Se guardan como JSON en escenas/ junto al servidor; se pueden descargar, subir y cargar por partes.
const ESCENAS = process.env.XR_ESCENAS || path.join(__dirname, 'escenas');
const FORMATO = 'xr18-web-escena';
const ESCENA_ADDRS = new Set(allQueryAddresses().filter((a) => !a.startsWith('/-stat/')));
const PARTES = {
  nombres: 'Nombres y colores',
  main: 'Main LR: faders, mutes, panorama y envíos a FX',
  monitores: 'Mezclas de monitores (envíos y masters de buses)',
  procesado: 'Procesado de canales (HPF, gate, compresor, EQ, enlace estéreo)',
  salidas: 'Procesado de las salidas (Main y buses: EQ, GEQ, compresor e inserción; incluye muescas)',
  efectos: 'Efectos (tipo y ajustes de FX 1-4)',
  entrada: 'Ganancia, 48V y ajuste de USB',
  ruteo: 'Ruteo (entradas, USB, Ultranet, salidas Aux, Main y auriculares)',
  app: 'Grupos, EQ 1 / EQ 2 y qué ve cada músico (de la app)',
};
function parteDe(a) {
  if (/\/config\/(name|color)$/.test(a)) return 'nombres';
  if (a.startsWith('/headamp/') || a.endsWith('/preamp/rtntrim')) return 'entrada';
  if (a.startsWith('/config/chlink/')) return 'procesado';
  if (a.startsWith('/routing/') || /\/(config\/(insrc|rtnsrc)|preamp\/rtnsw)$/.test(a)) return 'ruteo';
  if (/^\/ch\/\d\d\/(preamp|gate|dyn|eq|insert)\//.test(a)) return 'procesado';
  if (/^\/(lr|bus\/\d)\/(eq|geq|dyn|insert)\//.test(a)) return 'salidas';
  if (a.startsWith('/fx/')) return 'efectos';
  if (a.startsWith('/config/buslink/') || /\/mix\/0[1-6]\/(level|pan)$/.test(a) || /^\/bus\/\d\/mix\//.test(a)) return 'monitores';
  return 'main';
}
const slug = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'escena';
const idValido = (id) => typeof id === 'string' && /^[a-z0-9-]{1,80}$/.test(id);

function escenaActual(nombre) {
  const valores = {};
  for (const a of ESCENA_ADDRS) if (state[a] !== undefined) valores[a] = state[a];
  return {
    formato: FORMATO, version: 1, nombre: String(nombre || 'Escena').slice(0, 60), fecha: new Date().toISOString(),
    consola: mixerName || 'XR18', valores,
    app: { grupos: datos.grupos, eqSlots: datos.eqSlots || {}, vista: datos.vista },
  };
}
// Limpia una escena (propia o subida): solo direcciones conocidas y valores del tipo correcto.
function limpiarEscena(e) {
  if (!e || typeof e !== 'object' || e.formato !== FORMATO || !e.valores || typeof e.valores !== 'object') return null;
  const valores = {};
  for (const [a, v] of Object.entries(e.valores)) {
    if (!ESCENA_ADDRS.has(a)) continue;
    if (typeOf(a) === 's' ? typeof v === 'string' : Number.isFinite(v)) valores[a] = v;
  }
  if (!Object.keys(valores).length) return null;
  const app = e.app && typeof e.app === 'object' ? e.app : {};
  return {
    formato: FORMATO, version: 1, nombre: String(e.nombre || 'Escena').slice(0, 60),
    fecha: typeof e.fecha === 'string' ? e.fecha.slice(0, 40) : new Date().toISOString(),
    consola: String(e.consola || '').slice(0, 40), valores,
    app: {
      grupos: Array.isArray(app.grupos) ? app.grupos : null, eqSlots: app.eqSlots && typeof app.eqSlots === 'object' ? app.eqSlots : null,
      vista: app.vista && typeof app.vista === 'object' ? limpiarVista(app.vista, datos.vista) : null,
    },
  };
}
function guardarEscena(e) {
  fs.mkdirSync(ESCENAS, { recursive: true });
  const d = new Date();
  const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
  const id = `${stamp}-${slug(e.nombre)}`;
  let final = id;
  for (let i = 2; fs.existsSync(path.join(ESCENAS, final + '.json')); i++) final = `${id}-${i}`;
  fs.writeFileSync(path.join(ESCENAS, final + '.json'), JSON.stringify(e, null, 1), { mode: 0o600 });
  return final;
}
// Copias automáticas «Antes de cargar…»: se guardan con auto: true y se conservan solo las COPIAS_MAX más
// recientes. Las escenas guardadas a mano nunca se borran. Las copias de versiones anteriores (sin la marca)
// se reconocen por el nombre y por el id que genera guardarEscena.
const COPIAS_MAX = 5;
const PREFIJO_COPIA = 'Antes de cargar «';
function esCopiaAuto(id, e) {
  if (!e || typeof e.nombre !== 'string' || !e.nombre.startsWith(PREFIJO_COPIA)) return false;
  return e.auto === true || /^\d{8}-\d{4}-antes-de-cargar-/.test(id);
}
function podarCopias() {
  let files = [];
  try { files = fs.readdirSync(ESCENAS).filter((f) => f.endsWith('.json')); } catch { return 0; }
  const copias = [];
  for (const f of files) {
    const id = f.slice(0, -5);
    if (!idValido(id)) continue;
    let e = null;
    try { e = JSON.parse(fs.readFileSync(path.join(ESCENAS, f), 'utf8')); } catch { continue; }
    if (esCopiaAuto(id, e)) copias.push({ id, fecha: typeof e.fecha === 'string' ? e.fecha : '' });
  }
  copias.sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id.localeCompare(a.id));
  let n = 0;
  for (const c of copias.slice(COPIAS_MAX)) {
    try { fs.unlinkSync(path.join(ESCENAS, c.id + '.json')); n++; } catch {}
  }
  return n;
}
function leerEscena(id) {
  if (!idValido(id)) return null;
  try { return limpiarEscena(JSON.parse(fs.readFileSync(path.join(ESCENAS, id + '.json'), 'utf8'))); } catch { return null; }
}
function listaEscenas() {
  let files = [];
  try { files = fs.readdirSync(ESCENAS).filter((f) => f.endsWith('.json')); } catch { return []; }
  return files.map((f) => {
    const id = f.slice(0, -5);
    const e = leerEscena(id);
    return e && { id, nombre: e.nombre, fecha: e.fecha, consola: e.consola, n: Object.keys(e.valores).length };
  }).filter(Boolean).sort((a, b) => b.fecha.localeCompare(a.fecha));
}

// Carga con comprobación: se escribe todo (con el control de flujo de las escrituras), se vuelve a leer de la
// consola y lo que no coincida se reenvía, hasta 3 rondas. Por WiFi se pierden mensajes en las ráfagas.
const esperarMs = (ms) => new Promise((ok) => setTimeout(ok, ms));
const mismoValor = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 0.002 : a === b);
async function vaciarEscrituras(max = 20000) {
  const t0 = Date.now();
  while (escriturasPendientes() && Date.now() - t0 < max) await esperarMs(20);
}
// Pide las direcciones a la consola y espera a que respondan (o a que pase el tiempo). Devuelve las que respondieron.
async function releer(addrs, max = 6000) {
  const t0 = Date.now();
  addrs.forEach(enqueue);
  let ok = [];
  while (Date.now() - t0 < max) {
    await esperarMs(50);
    ok = addrs.filter((a) => (ultimaResp.get(a) || 0) >= t0);
    if (ok.length === addrs.length) break;
    if (!enVuelo.size && !colaConsultas.length) addrs.filter((a) => (ultimaResp.get(a) || 0) < t0).forEach(enqueue); // perdidas
  }
  return new Set(ok);
}
let cargaEnCurso = Promise.resolve();
async function comprobarCarga(nombre, cambios, titulo = `Escena «${nombre}»`, hecho = 'comprobada') {
  const t0 = Date.now();
  let pendientes = cambios, reenviados = 0;
  for (let ronda = 1; ronda <= 3; ronda++) {
    await vaciarEscrituras();
    const leidas = await releer(pendientes.map(([a]) => a));
    pendientes = pendientes.filter(([a, v]) => !leidas.has(a) || !mismoValor(state[a], v));
    if (!pendientes.length || ronda === 3) break;
    reenviados += pendientes.length;
    for (const [a, v] of pendientes) writeOsc(a, v);
  }
  const txt = `${titulo} ${hecho} en la consola: ${cambios.length - pendientes.length} de ${cambios.length} parámetros correctos` +
    `${reenviados ? ` (${reenviados} reenviados)` : ''} en ${((Date.now() - t0) / 1000).toFixed(1)} s.`;
  console.log(txt + (pendientes.length ? ` No se confirmaron: ${pendientes.slice(0, 5).map(([a]) => a).join(', ')}${pendientes.length > 5 ? '…' : ''}` : ''));
  if (pendientes.length) registrarEvento(`${titulo}: ${pendientes.length} parámetros no se pudieron confirmar en la consola.`);
  return pendientes.length;
}

function cargarEscena(e, partes) {
  const quiero = new Set(partes);
  const cambios = Object.entries(e.valores).filter(([a]) => quiero.has(parteDe(a)));
  // Primero los enlaces de buses (cambian cómo se interpretan los envíos) y el tipo de cada efecto (al cambiarlo, la
  // consola carga sus valores por defecto: los parámetros de la escena van después).
  const orden = (a) => (a.startsWith('/config/') ? 0 : /^\/fx\/\d\/type$/.test(a) ? 1 : 2);
  cambios.sort(([a], [b]) => orden(a) - orden(b));
  for (const [a, v] of cambios) writeOsc(a, v);
  cargaEnCurso = cargaEnCurso.then(() => comprobarCarga(e.nombre, cambios)).catch((err) => console.error('Escena:', err.message));
  if (quiero.has('salidas')) { datos.muescas = {}; avisarFbd(); } // las muescas de la escena ya no son "del detector"
  if (quiero.has('app')) {
    const ids = new Set(STRIPS.map((x) => x.id));
    if (e.app.grupos) {
      datos.grupos = e.app.grupos.slice(0, 20).map((g) => ({
        nombre: String(g?.nombre || 'Grupo').slice(0, 24), ids: (Array.isArray(g?.ids) ? g.ids : []).filter((id) => ids.has(id)),
      }));
      broadcast('grupos', datos.grupos);
    }
    if (e.app.eqSlots) {
      datos.eqSlots = {};
      for (const [ch, v] of Object.entries(e.app.eqSlots)) if (Number(ch) >= 1 && Number(ch) <= 16 && v && typeof v === 'object') datos.eqSlots[Number(ch)] = v;
      for (const [ch, v] of Object.entries(datos.eqSlots)) broadcast('eqslots', { canal: Number(ch), ...v }, true);
    }
    if (e.app.vista) { datos.vista = limpiarVista(e.app.vista, datos.vista); broadcast('vista', datos.vista); }
  }
  guardarDatos();
  return cambios.length;
}

const PUBLIC = path.join(__dirname, 'public');
// Canales enlazados en estéreo: lo que se cambia en uno, la consola lo pone también en el otro. Se relee la pareja
// (al dejar de mover el control) por si la consola no avisa de esos cambios a quien los provocó.
const relecturas = new Map();
function releerPareja(addr) {
  const dentroDe = (ms, clave, fn) => { clearTimeout(relecturas.get(clave)); relecturas.set(clave, setTimeout(() => { relecturas.delete(clave); if (connected) fn(); }, ms)); };
  const en = /^\/config\/chlink\/(\d+)-(\d+)$/.exec(addr);
  if (en) {
    const de = [`/ch/${pad2(en[1])}/`, `/ch/${pad2(en[2])}/`];
    dentroDe(600, addr, () => allQueryAddresses().filter((a) => de.some((d) => a.startsWith(d))).forEach(enqueue));
    return;
  }
  const m = /^\/ch\/(\d\d)\/(.+)$/.exec(addr);
  if (!m || m[2].startsWith('config/')) return;
  const c = Number(m[1]), par = c % 2 ? c + 1 : c - 1;
  if (state[`/config/chlink/${Math.min(c, par)}-${Math.max(c, par)}`] !== 1) return;
  dentroDe(300, addr, () => enqueue(`/ch/${pad2(par)}/${m[2]}`));
}
// ---------------------------------------------------------------- Canal a valores de fábrica
// Si el canal está enlazado en estéreo, se separa antes: así la pareja se queda como está. Devuelve cuántos valores no confirmó la consola.
const fabricaEnCurso = new Set();
async function canalDeFabrica(ch, partes) {
  const cambios = FAB.valores(ch, partes).filter(([a]) => state[a] !== undefined);
  const impar = ch % 2 ? ch : ch - 1, enlace = `/config/chlink/${impar}-${impar + 1}`, titulo = `Canal ${ch}: valores de fábrica`;
  const antes = cambios.map(([addr]) => ({ addr, value: state[addr] })).reverse(); // al deshacer, el volumen vuelve lo último
  if (state[enlace] === 1) {
    // Lo que la pareja tiene distinto (panorama, nombre…): al volver a enlazar, la consola podría igualarlo.
    const a = `/ch/${pad2(ch)}/`, b = `/ch/${pad2(ch % 2 ? ch + 1 : ch - 1)}/`;
    const distintos = Object.keys(state).filter((k) => k.startsWith(a) && state[b + k.slice(a.length)] !== undefined && state[b + k.slice(a.length)] !== state[k])
      .flatMap((k) => [[k, state[k]], [b + k.slice(a.length), state[b + k.slice(a.length)]]]);
    writeOsc(enlace, 0);
    if (await comprobarCarga('', [[enlace, 0]], `Canales ${impar} y ${impar + 1}: separar`, 'comprobado')) return { error: 'La consola no confirmó que los dos canales se separaran. No se ha cambiado nada más.' };
    antes.enlace = { addr: enlace, distintos };
  }
  antes.fabrica = true;
  deshacer[ch] = antes; deshacerSlot[ch] = eqSlotsDe(ch).activo; delete deshacerEq[ch];
  broadcast('deshacer', { canal: ch, disponible: true }, true);
  for (const [a, v] of cambios) writeOsc(a, v);
  return { cambios: cambios.length, sinConfirmar: await comprobarCarga('', cambios, titulo, 'comprobado') };
}
async function deshacerFabrica(ch, lista) {
  const titulo = `Canal ${ch}: vuelve a como estaba`;
  await comprobarCarga('', lista.filter((c) => state[c.addr] === c.value).map((c) => [c.addr, c.value]), titulo, 'comprobado');
  if (!lista.enlace) return;
  writeOsc(lista.enlace.addr, 1);
  await comprobarCarga('', [[lista.enlace.addr, 1]], titulo, 'comprobado');
  for (const [a, v] of lista.enlace.distintos) writeOsc(a, v);
  await comprobarCarga('', lista.enlace.distintos, titulo, 'comprobado');
}

// ---------------------------------------------------------------- Grabar por USB
async function ruteoUsb(accion, modo) {
  if (!connected) return { estado: 409, error: 'La consola no está conectada.' };
  let cambios, titulo;
  if (accion === 'preparar' && Object.hasOwn(UN.GRABAR, modo)) {
    cambios = UN.rutaGrabar(modo);
    if (cambios.some(([a]) => state[a] === undefined)) return { estado: 409, error: 'La consola aún no ha dicho qué ruteo USB tiene. Espera unos segundos y prueba otra vez.' };
    // El ruteo de ahora es el que hay que devolver, salvo que ya sea uno de los de grabar o que el cambio quedara a medias.
    const seguir = datos.usbAntes && (UN.modoGrabar(state) || !datos.usbAntes.completo);
    if (!seguir && !UN.modoGrabar(state)) datos.usbAntes = { fecha: Date.now(), completo: false, valores: Object.fromEntries(cambios.map(([a]) => [a, state[a]])) };
    titulo = `Ruteo para grabar por USB (${UN.GRABAR[modo].min})`;
  } else if (accion === 'restaurar' && datos.usbAntes) {
    cambios = Object.entries(datos.usbAntes.valores);
    titulo = 'Ruteo USB de antes de grabar';
  } else return { estado: 400, error: accion === 'restaurar' ? 'No hay ningún ruteo guardado que devolver.' : 'Petición no válida.' };
  guardarDatos();
  for (const [a, v] of cambios) writeOsc(a, v);
  registrarEvento(`${titulo}: puesto en la consola.`);
  const tarea = cargaEnCurso.then(() => comprobarCarga('', cambios, titulo, 'comprobado'));
  cargaEnCurso = tarea.catch((err) => console.error('Ruteo USB:', err.message));
  const mal = await tarea.catch(() => cambios.length);
  if (!mal) { if (accion === 'restaurar') delete datos.usbAntes; else if (datos.usbAntes) datos.usbAntes.completo = true; guardarDatos(); }
  broadcast('vista', { usbAntes: datos.usbAntes?.fecha || null });
  return mal ? { estado: 502, error: `La consola no confirmó ${mal} de ${cambios.length} valores. Prueba otra vez.` } : { estado: 200 };
}

// Botón «Grabar» (solo si el servidor está en un Mac): prepara la consola, graba, devuelve el ruteo y quita los chasquidos.
const GRABA_AQUI = process.platform === 'darwin';
let grab = { fase: 'nada', aqui: GRABA_AQUI, error: '', ultimo: null }, grabProc = null; // fase: nada, preparando, grabando, cerrando, reparando
function avisarGrab(cambio) { grab = { ...grab, ...cambio }; broadcast('grabacion', grab, true); }
async function grabarAqui(modo) {
  let volver = null; // qué ruteo USB hay que dejar al terminar
  const errores = [];
  const devolver = async () => {
    if (!volver) return;
    const v = await ruteoUsb(...volver).catch((e) => ({ error: e.message }));
    volver = null;
    if (v.error) errores.push('No se pudo devolver el ruteo USB: ' + v.error);
  };
  avisarGrab({ fase: 'preparando', error: '', t: 0, cortes: 0, horas: null, permiso: false });
  try {
    const G = require('./grabador');
    const bin = await G.compilar();
    // Si el técnico ya la había preparado a mano, se deja en su modo; si no (o si lo dejó así una grabación interrumpida), vuelve a lo de antes.
    const previo = UN.modoGrabar(state);
    if (previo !== modo || !connected) {
      const r = await ruteoUsb('preparar', modo);
      if (!previo && datos.usbAntes) { datos.usbAntes.boton = true; guardarDatos(); }
      else if (previo) volver = ['preparar', previo];
      if (datos.usbAntes?.boton) volver = ['restaurar'];
      if (r.error) throw new Error(r.error);
    } else if (datos.usbAntes?.boton) volver = ['restaurar'];
    const nombres = {};
    for (let c = 1; c <= 16; c++) nombres[c] = state[`/ch/${pad2(c)}/config/name`] || '';
    grabProc = G.empezar({
      bin, nombres, canales: Array.from({ length: 18 }, (_, i) => i + 1), punto: `${UN.GRABAR[modo].min} (Main: después del fader)`,
      alPermiso: () => avisarGrab({ permiso: true }),
      alInicio: () => { avisarGrab({ fase: 'grabando', permiso: false }); registrarEvento('Grabación por USB: empieza.'); console.log('Grabando por USB en ' + grabProc.dir); },
      alDato: (d) => { if (grab.fase === 'grabando') avisarGrab({ t: d.t, cortes: d.cortes, horas: Math.floor(d.horas / 2), /* la copia sin chasquidos ocupa lo mismo */ mudo: d.pico.every((v) => v === 0) ? (grab.mudo || 0) + 1 : 0 }); },
    });
    const r = await grabProc.fin;
    if (r.error) errores.push(r.error + '.' + (r.consejo ? ' ' + r.consejo : ''));
    await devolver();
    if (r.segundos) {
      registrarEvento(`Grabación por USB: ${Math.round(r.segundos)} s guardados.`);
      let dir = r.dir, reparada = false;
      if (r.reparables) {
        avisarGrab({ fase: 'reparando' });
        await G.reparar(r.dir).then((d) => { dir = d; reparada = true; }, (e) => errores.push(e.message + '.'));
      }
      avisarGrab({ ultimo: { dir, nombre: path.basename(dir), segundos: r.segundos, cortes: r.cortes, reparada, saturadas: r.saturadas, sinSenal: r.sinSenal.length } });
      console.log(`Grabación por USB guardada en ${dir}`);
    }
  } catch (e) {
    errores.push(e.message);
    await devolver();
  }
  if (errores.length) console.error('Grabación por USB: ' + errores.join(' '));
  grabProc = null;
  avisarGrab({ fase: 'nada', error: errores.join(' ') });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const HOSTS = (Array.isArray(config.hostsPermitidos) ? config.hostsPermitidos : []).map((h) => String(h).toLowerCase());
const CLIENTES_MAX = 120;
const server = http.createServer((req, res) => {
  req.respuesta = res;
  try { atender(req, res); } catch (e) { // una petición mal formada no puede tumbar el servidor
    if (!(e instanceof URIError) && e.code !== 'ERR_INVALID_URL') console.error(`Error en ${req.url}: ${e.stack || e.message}`);
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});
process.on('unhandledRejection', (e) => console.error('Error sin tratar:', e?.stack || e));
function atender(req, res) {
  for (const [k, v] of Object.entries(SEG.CABECERAS)) res.setHeader(k, v);
  if (!SEG.hostPermitido(req.headers.host, HOSTS)) { res.writeHead(421).end('Dirección no permitida. Si usas un nombre propio, añádelo a "hostsPermitidos" en config.json.'); return; }
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405).end(); return; }
  if (req.method === 'POST' && !SEG.ordenPropia(req)) { res.writeHead(415).end(); return; }
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/api/events') {
    if (clients.size >= CLIENTES_MAX) { res.writeHead(503).end(); return; }
    const quiereTec = url.searchParams.get('tecnico') === '1', esTec = quiereTec && escuchaOk(url.searchParams.get('k'));
    const h = huella(url.searchParams.get('d'));
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`event: init\ndata: ${JSON.stringify({
      config: {
        mezclas: datos.vista.mezclas, ocultos: datos.vista.ocultos, usbAntes: datos.usbAntes?.fecha || null,
        permitirVolumenGeneral: config.permitirVolumenGeneral !== false, estereo: ESTEREO, tecnico: !!PIN,
      },
      strips: STRIPS, meterMap: { bus: BUSES.map(BUS_METER), fxsend: FXS.map(FXSEND_METER), lr: LR_METER },
      grupos: datos.grupos, eqSlots: datos.eqSlots, acoples: estadoFbd(), ...(esTec ? { grabacion: grab, asignadas: listaAsignadas() } : miEstado(h)), esTecnico: esTec, muteNombres: datos.muteNombres, state, ...statusPayload(),
      version: upd.VERSION,
    })}\n\n`);
    const who = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const cid = String(url.searchParams.get('cid') || '').replace(/[^a-z0-9]/gi, '').slice(0, 24) || crypto.randomUUID().slice(0, 8);
    const client = {
      res, cid, h, ip: who, tecnico: esTec, pendiente: quiereTec && !esTec, // pendiente: página del técnico sin PIN todavía
      mix: datos.bloqueo ? mixDe(h) : Number(url.searchParams.get('mix')) || 0, equipo: equipoDe(req.headers['user-agent']), desde: Date.now(),
      orden: new Map(), // dirección -> número del último cambio recibido de esta pantalla
    };
    clients.add(client);
    if (!client.tecnico && datos.asignadas[h]) datos.asignadas[h].visto = Date.now();
    if (client.tecnico) {
      res.write(`event: dispositivos\ndata: ${JSON.stringify(listaDispositivos())}\n\n`);
      res.write(`event: mensajes\ndata: ${JSON.stringify(estadoMensaje())}\n\n`);
      res.write(`event: actualizacion\ndata: ${JSON.stringify(estadoActualizacion())}\n\n`);
    } else if (ultimoMensaje && Date.now() - ultimoMensaje.t < 10 * 60000 && paraCliente(ultimoMensaje, client) && !ultimoMensaje.vistos.has(cid)) {
      res.write(`event: mensaje\ndata: ${JSON.stringify(mensajePublico(ultimoMensaje))}\n\n`); // se perdió el aviso por reconectar
    }
    avisarDispositivos();
    if (!client.tecnico && !client.pendiente && datos.asignadas[h]) broadcast('asignadas', listaAsignadas(), true);
    console.log(`Dispositivo conectado: ${who} · ${client.equipo}${client.tecnico ? ' [técnico]' : client.mix ? ' [mezcla ' + client.mix + ']' : ''} (${clients.size} en total)`);
    req.on('close', () => {
      clients.delete(client);
      avisarDispositivos();
      console.log(`Dispositivo desconectado: ${who} (${clients.size} en total)`);
    });
    return;
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    if (pinOk(req)) { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ k: claveEscucha() })); return; }
    const falta = pines.bloqueo(ipDe(req));
    setTimeout(() => (falta ? res.writeHead(429, { 'Retry-After': String(falta), 'Content-Type': 'application/json' }).end(JSON.stringify({ espera: falta })) : res.writeHead(403).end()), 800);
    return;
  }

  if (url.pathname === '/api/set' && req.method === 'POST') {
    readJson(req, (b) => {
      if (!b || typeof b.addr !== 'string' || !['number', 'string'].includes(typeof b.value)) { res.writeHead(400).end(); return; }
      const h = huella(req.headers['x-disp']), mix = mezclaDeAddr(b.addr);
      const comoMusico = musicianCanWrite(b.addr) && puedeEnMezcla(h, mix);
      const allowed = comoMusico || (techCanWrite(b.addr) && pinOk(req));
      if (!allowed) { res.writeHead(403).end(); return; }
      // Cambio que llega después de otro más nuevo de la misma pantalla (reintentos con mal WiFi): ya no vale.
      const orden = clientePorCid(req.headers['x-cid'])?.orden;
      if (orden && Number.isSafeInteger(b.n)) {
        if (b.n <= (orden.get(b.addr) ?? 0)) { res.writeHead(204).end(); return; }
        orden.set(b.addr, b.n);
      }
      const antes = state[b.addr];
      if (roBajada?.addr === b.addr) roBajada = null;
      const ok = writeOsc(b.addr, b.value);
      if (ok && comoMusico && !req.headers['x-pin'] && antes !== state[b.addr]) apilar(mix, b.addr, antes);
      // Sin dispositivo identificado (p. ej. la pestaña se reconectó): si trae PIN, es el técnico.
      const c = clientePorCid(req.headers['x-cid']) || (pinOk(req) ? { cid: 'pin', tecnico: true, equipo: equipoDe(req.headers['user-agent']), ip: '' } : null);
      if (ok) { registrar(c, b.addr, antes, state[b.addr]); releerPareja(b.addr); }
      res.writeHead(ok ? 204 : 400).end();
    });
    return;
  }

  // Grabar por USB: prepara el ruteo USB de la consola (guardando el que había) o lo devuelve. Responde cuando está comprobado.
  if (url.pathname === '/api/grabarusb' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, async (b) => {
      const r = grab.fase !== 'nada' ? { estado: 409, error: 'Hay una grabación en marcha.' } : await ruteoUsb(b?.accion, b?.modo);
      res.writeHead(r.estado, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(r.error ? { error: r.error } : { ok: true }));
    });
    return;
  }

  // Botón «Grabar»: graba en este Mac. Responde al momento; el avance llega por el evento «grabacion».
  if (url.pathname === '/api/grabar' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const no = (t) => { res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: t })); };
      if (b?.accion === 'empezar' && Object.hasOwn(UN.GRABAR, b.modo)) {
        if (!GRABA_AQUI) return no('Este botón solo funciona cuando el servidor de la app está en un Mac.');
        if (grab.fase !== 'nada') return no('Ya hay una grabación en marcha.');
        grabarAqui(b.modo);
      } else if (b?.accion === 'parar') { if (grab.fase !== 'grabando') return no('No hay ninguna grabación en marcha.'); avisarGrab({ fase: 'cerrando' }); grabProc.parar(); }
      else if (b?.accion === 'abrir' && grab.ultimo && esLocal(req)) require('child_process').spawn('open', [grab.ultimo.dir], { stdio: 'ignore' }).on('error', () => {});
      else { res.writeHead(400).end(); return; }
      res.writeHead(204).end();
    });
    return;
  }

  // Página de ruteo abierta: pide los niveles de las salidas unos segundos (la página lo renueva).
  if (url.pathname === '/api/ultranet' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    const apagado = Date.now() >= ultranetUntil;
    ultranetUntil = Date.now() + 6000;
    if (apagado) subscribeMeters();
    res.writeHead(204).end();
    return;
  }

  // Editor de efectos abierto: pide los medidores de los FX unos segundos (el editor lo renueva).
  if (url.pathname === '/api/fxmedidores' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    const apagado = Date.now() >= fxMetUntil;
    fxMetUntil = Date.now() + 6000;
    if (apagado) subscribeMeters();
    res.writeHead(204).end();
    return;
  }

  // Editor de canal abierto: pide la reducción de ganancia de gates y compresores unos segundos (el editor lo renueva).
  if (url.pathname === '/api/reduccion' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    const apagado = Date.now() >= grUntil;
    grUntil = Date.now() + 6000;
    if (apagado) subscribeMeters();
    res.writeHead(204).end();
    return;
  }

  if (url.pathname === '/api/rta' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      // Una salida (EQ de Main LR o de una mezcla): el RTA de la consola en esa salida.
      if (typeof b?.salida === 'string' && RTA_SALIDAS[b.salida] != null) {
        if (!fbd.activo) fuenteRTA('o:' + b.salida, RTA_SALIDAS[b.salida], 10000);
        res.writeHead(204).end(); return;
      }
      const ch = Number(b?.canal);
      if (!(ch >= 1 && ch <= 16)) { res.writeHead(400).end(); return; }
      analizar(ch, 10000);
      res.writeHead(204).end();
    });
    return;
  }

  if (url.pathname === '/api/asistente' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ch = Number(b?.canal);
      if (!(ch >= 1 && ch <= 16) || !A.PERFILES[b?.perfil]) { res.writeHead(400).end(); return; }
      if (captura) { res.writeHead(409).end(); return; }
      if (fbd.activo) {
        broadcast('asistente', { canal: ch, estado: 'error', error: 'El detector de acoples está usando el analizador. Detenlo para usar el asistente.' }, true);
        res.writeHead(204).end(); return;
      }
      iniciarCaptura(ch, b.perfil, Math.min(20, Math.max(4, Number(b.segundos) || 8)), b.toma === true);
      res.writeHead(204).end();
    });
    return;
  }

  if (url.pathname === '/api/aplicar' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ch = Number(b?.canal);
      const cambios = Array.isArray(b?.cambios) ? b.cambios.slice(0, 80) : []; // 80: copiar paso alto, gate, EQ y compresor
      if (!(ch >= 1 && ch <= 16) || !cambios.length || !cambios.every((c) => typeof c?.addr === 'string' && techCanWrite(c.addr) && typeof c.value === 'number')) {
        res.writeHead(400).end(); return;
      }
      // EQ 1 o EQ 2: si se pide la que no está activa, se activa antes (la actual queda guardada).
      const eq = Number(b?.eq), antes = eqSlotsDe(ch).activo;
      if ((eq === 1 || eq === 2) && eq !== antes) { cambiarEq(ch, eq); deshacerEq[ch] = antes; } else delete deshacerEq[ch];
      // Guarda lo que había para poder deshacer
      const prev = new Map();
      for (const c of cambios) if (!prev.has(c.addr) && state[c.addr] !== undefined) prev.set(c.addr, state[c.addr]);
      deshacer[ch] = [...prev].map(([addr, value]) => ({ addr, value }));
      deshacerSlot[ch] = eqSlotsDe(ch).activo;
      for (const c of cambios) writeOsc(c.addr, c.value);
      broadcast('deshacer', { canal: ch, disponible: true }, true);
      res.writeHead(204).end();
    });
    return;
  }

  // Cortar una resonancia detectada: usa una banda de EQ libre (o la más cercana). Se puede deshacer.
  if (url.pathname === '/api/cortar' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ch = Number(b?.canal), f = Number(b?.f), g = Number(b?.ganancia), q = Number(b?.q);
      if (!(ch >= 1 && ch <= 16) || !(f >= 20 && f <= 20000) || !(g >= -15 && g <= 0) || !(q >= 0.3 && q <= 10)) { res.writeHead(400).end(); return; }
      const cambios = A.corteResonancia('/ch/' + pad2(ch), { f, ganancia: g, q }, state);
      delete deshacerEq[ch];
      const prev = new Map();
      for (const c of cambios) if (!prev.has(c.addr) && state[c.addr] !== undefined) prev.set(c.addr, state[c.addr]);
      deshacer[ch] = [...prev].map(([addr, value]) => ({ addr, value }));
      deshacerSlot[ch] = eqSlotsDe(ch).activo;
      for (const c of cambios) writeOsc(c.addr, c.value);
      broadcast('deshacer', { canal: ch, disponible: true }, true);
      res.writeHead(204).end();
    });
    return;
  }

  // Un canal entero, o las partes elegidas, a sus valores de fábrica. Se puede deshacer con /api/deshacer.
  if (url.pathname === '/api/fabrica' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    const json = (c, o) => res.writeHead(c, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    readJson(req, (b) => {
      const ch = Number(b?.canal), partes = Array.isArray(b?.partes) ? b.partes.filter((p) => FAB.PARTES.includes(p)) : [];
      if (!Number.isInteger(ch) || ch < 1 || ch > 16 || !partes.length) { json(400, { error: 'Petición no válida.' }); return; }
      if (!connected) { json(409, { error: 'La consola no está conectada.' }); return; }
      if (fabricaEnCurso.size) { json(409, { error: 'Ya se está restaurando un canal. Espera un momento.' }); return; }
      fabricaEnCurso.add(ch);
      registrarEvento(`Canal ${ch}: valores de fábrica`, clientePorCid(req.headers['x-cid']));
      const tarea = cargaEnCurso.then(() => canalDeFabrica(ch, partes));
      cargaEnCurso = tarea.catch((err) => console.error('Valores de fábrica:', err.message));
      tarea.then((r) => json(r.error ? 502 : 200, r), () => json(500, { error: 'No se pudo restaurar el canal.' })).finally(() => fabricaEnCurso.delete(ch));
    });
    return;
  }

  if (url.pathname === '/api/deshacer' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ch = Number(b?.canal);
      const list = deshacer[ch];
      if (!list) { res.writeHead(404).end(); return; }
      if (fabricaEnCurso.size) { res.writeHead(409).end(); return; }
      // Si desde entonces se cambió a mano a la otra EQ, la EQ y el paso alto se restauran en la EQ guardada
      // (donde se aplicaron), no en la que suena ahora. Compresor y expansor son del canal: van a la consola.
      const e = eqSlotsDe(ch), slot = deshacerSlot[ch], deLaEq = new Set(eqSlotAddrs(ch));
      let guardada = false;
      for (const c of list) {
        if (slot && slot !== e.activo && deLaEq.has(c.addr)) { (e.slots[slot - 1] ||= {})[c.addr] = c.value; guardada = true; }
        else writeOsc(c.addr, c.value);
      }
      if (guardada) { guardarDatos(); broadcast('eqslots', { canal: ch, ...e }, true); }
      delete deshacer[ch];
      delete deshacerSlot[ch];
      if (deshacerEq[ch]) { cambiarEq(ch, deshacerEq[ch]); delete deshacerEq[ch]; } // vuelve a la EQ que estaba activa
      broadcast('deshacer', { canal: ch, disponible: false }, true);
      if (list.fabrica) {
        fabricaEnCurso.add(ch);
        registrarEvento(`Canal ${ch}: vuelve a como estaba`, clientePorCid(req.headers['x-cid']));
        cargaEnCurso = cargaEnCurso.then(() => deshacerFabrica(ch, list)).catch((err) => console.error('Valores de fábrica:', err.message)).finally(() => { fabricaEnCurso.delete(ch); res.writeHead(204).end(); });
        return;
      }
      res.writeHead(204).end();
    });
    return;
  }

  if (url.pathname === '/api/eqslot' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ch = Number(b?.canal), slot = Number(b?.slot);
      if (!(ch >= 1 && ch <= 16) || !(slot === 1 || slot === 2)) { res.writeHead(400).end(); return; }
      const e = eqSlotsDe(ch);
      if (typeof b.nombre === 'string') {
        e.nombres[slot - 1] = b.nombre.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16);
        guardarDatos();
        broadcast('eqslots', { canal: ch, ...e }, true);
      } else if (slot !== e.activo) {
        delete deshacerEq[ch]; // tras cambiar a mano, deshacer ya no cambia de EQ
        cambiarEq(ch, slot);
      }
      res.writeHead(204).end();
    });
    return;
  }

  if (url.pathname === '/api/acoples' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ok = () => { avisarFbd(); res.writeHead(204).end(); };
      const bad = (c = 400) => res.writeHead(c).end();
      switch (b?.accion) {
        case 'config': {
          const c = datos.fbd;
          if (b.escena !== undefined) { if (!FB.ESCENAS[b.escena]) return bad(); if (c.escena !== b.escena) fbd.det = {}; c.escena = b.escena; }
          if (b.modo !== undefined) { if (!['manual', 'auto'].includes(b.modo)) return bad(); c.modo = b.modo; }
          if (b.max !== undefined) { const m = Number(b.max); if (!(m >= -15 && m <= -6)) return bad(); c.max = m; }
          if (b.salida !== undefined) { if (!salidaDe(b.salida)) return bad(); c.salidas[b.salida] = !!b.on; }
          guardarDatos();
          return ok();
        }
        case 'iniciar': if (captura) return bad(409); iniciarFbd(); return ok();
        case 'ringout': {
          const o = salidaDe(b.salida);
          if (!o) return bad();
          if (captura || (ro && ro.fase !== 'fin')) return bad(409);
          if ((state[o.bases[0] + '/eq/mode'] ?? 0) !== 0) return bad(422); // con EQ gráfica no puede poner muescas
          if (state[o.fader.replace(/fader$/, 'on')] === 0) return bad(423); // silenciada: no puede acoplar
          if (ro) clearInterval(ro.timer);
          roIniciar(o.id, b.auto !== false);
          return ok();
        }
        case 'ringout-parar': if (!ro || ro.fase === 'fin') return bad(409); roFin(ro.auto ? 'cancelado' : 'terminado'); return ok();
        case 'ringout-nivel': {
          const d = Number(b.db);
          if (!ro || ro.fase !== 'fin' || !(d >= -90 && d <= 10)) return bad();
          roBajada = null; roEscribir(d); ro.final = r1(d);
          return ok();
        }
        case 'ringout-cerrar': if (ro && ro.fase !== 'fin') return bad(409); ro = null; return ok();
        case 'parar': pararFbd(); return ok();
        case 'cortar': case 'ignorar': {
          const e = fbd.lista.find((x) => x.id === Number(b.id));
          if (!e) return bad(404);
          if (b.accion === 'cortar') aplicarMuesca(e);
          else { e.estado = 'ignorada'; fbd.det[e.salida]?.pausa(e.f, 24 * 3600e3); }
          return ok();
        }
        case 'quitar': case 'limpiar': {
          const objetivo = b.accion === 'limpiar' && !b.salida ? salidas() : [salidaDe(b.salida)].filter(Boolean);
          if (!objetivo.length) return bad();
          for (const o of objetivo) {
            const propias = datos.muescas[o.bases[0]] || [];
            const quitar = b.accion === 'limpiar' ? [...propias] : propias.filter((n) => n === Number(b.banda));
            // Lo quitado no se vuelve a cortar enseguida: 20 s sin vigilar esas frecuencias.
            for (const n of quitar) fbd.det[o.id]?.pausa(FB.fDe(state[`${o.bases[0]}/eq/${n}/f`] ?? 0.5), 20000);
            for (const base of o.bases) {
              for (const n of quitar) writeOsc(`${base}/eq/${n}/g`, 0.5);
              datos.muescas[base] = propias.filter((n) => !quitar.includes(n));
            }
            console.log(`Acoples ${o.nombre}: quitadas ${quitar.length ? 'bandas ' + quitar.join(', ') : 'ninguna'}`);
            for (const e of fbd.lista) if (e.salida === o.id && quitar.includes(e.banda)) { e.estado = 'quitada'; e.banda = null; }
          }
          guardarDatos();
          return ok();
        }
        default: return bad();
      }
    });
    return;
  }

  if (url.pathname === '/api/mutenombres' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      if (!Array.isArray(b?.nombres)) { res.writeHead(400).end(); return; }
      datos.muteNombres = [0, 1, 2, 3].map((i) => String(b.nombres[i] || '').trim().slice(0, 16));
      guardarDatos();
      broadcast('mutenombres', datos.muteNombres);
      res.writeHead(204).end();
    });
    return;
  }
  // Técnico: si una mezcla se ofrece a los músicos y qué tiras ve. { bus, ofrecida?, ocultos? }
  if (url.pathname === '/api/vista' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const bus = Number(b?.bus);
      if (!BUSES.includes(bus)) { res.writeHead(400).end(); return; }
      const eb = busVista(bus);
      const v = { mezclas: [...datos.vista.mezclas], ocultos: { ...datos.vista.ocultos } };
      if (typeof b.ofrecida === 'boolean') {
        v.mezclas = v.mezclas.filter((x) => x !== eb);
        if (b.ofrecida) v.mezclas.push(eb);
      }
      if (Array.isArray(b.ocultos)) v.ocultos[eb] = b.ocultos;
      datos.vista = limpiarVista(v, datos.vista);
      guardarDatos();
      broadcast('vista', datos.vista);
      const n = datos.vista.ocultos[eb].length;
      console.log(`Mezcla ${eb}: ${datos.vista.mezclas.includes(eb) ? 'se ofrece' : 'no se ofrece'} a los músicos · ${STRIPS.length - n} de ${STRIPS.length} tiras visibles`);
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/api/grupos' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const ids = new Set(STRIPS.map((s) => s.id));
      if (!Array.isArray(b?.grupos)) { res.writeHead(400).end(); return; }
      const grupos = b.grupos.slice(0, 20).map((g) => ({
        nombre: String(g.nombre || 'Grupo').slice(0, 24),
        ids: (Array.isArray(g.ids) ? g.ids : []).filter((id) => ids.has(id)),
      }));
      datos.grupos = grupos;
      guardarDatos();
      broadcast('grupos', grupos);
      res.writeHead(204).end();
    });
    return;
  }

  // Músico: elegir su mezcla, dejarla, pedir entrar en una con dueño o contestar a quien lo pide.
  if (url.pathname === '/api/mezcla' && req.method === 'POST') {
    readJson(req, (b) => {
      const json = (code, o) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
      const h = huella(req.headers['x-disp']), mix = Number(b?.mix), equipo = equipoDe(req.headers['user-agent']);
      if (!h) return json(400, { error: 'Petición no válida.' });
      if (b?.accion === 'elegir' || b?.accion === 'pedir') {
        if (!BUSES.includes(mix) || !mezclaOfrecida(mix)) return json(404, { error: 'Esa mezcla no está disponible.' });
        const libre = !datos.bloqueo || mixDe(h) === busVista(mix) || !duenos(mix, h).length;
        if (libre) { if (mixDe(h) !== busVista(mix)) asignar(h, busVista(mix), equipo); return json(200, miEstado(h)); }
        if (b.accion === 'elegir') return json(409, { ocupada: true });
        return pedirMezcla(h, mix, equipo) ? json(202, {}) : json(429, { error: 'Hay demasiadas peticiones. Prueba en un momento.' });
      }
      if (b?.accion === 'dejar') { if (datos.asignadas[h]) asignar(h, 0); return json(200, miEstado(h)); }
      if (b?.accion === 'responder') {
        const p = peticiones.get(String(b.id));
        if (!p) return json(404, { error: 'La petición ya no está.' });
        if (!duenos(p.mix, p.h).includes(h) && !pinOk(req)) return json(403, {});
        cerrarPeticion(p, b.si === true);
        return json(200, {});
      }
      json(400, { error: 'Petición no válida.' });
    });
    return;
  }
  // Técnico: activar o no el bloqueo, y asignar o liberar la mezcla de un dispositivo.
  if (url.pathname === '/api/asignar' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      if (typeof b?.activo === 'boolean') { datos.bloqueo = b.activo; guardarDatos(); avisarMezclas(); }
      else if (b?.liberar === 'todas') { datos.asignadas = {}; guardarDatos(); avisarMezclas(); }
      else if (/^[0-9a-f]{16}$/.test(b?.h) && (b.mix === 0 || BUSES.includes(b.mix))) asignar(b.h, b.mix, [...clients].find((c) => c.h === b.h)?.equipo);
      else { res.writeHead(400).end(); return; }
      res.writeHead(204).end();
    });
    return;
  }
  // Músico: sus mezclas guardadas y deshacer su último cambio.
  if (url.pathname === '/api/mimezcla' && req.method === 'POST') {
    readJson(req, (b) => {
      const mix = Number(b?.mix), h = huella(req.headers['x-disp']);
      const ok = b && BUSES.includes(mix) && mezclaOfrecida(mix) && puedeEnMezcla(h, mix);
      const { estado, ...r } = ok ? miMezcla(mix, b) : { estado: 403, error: 'Esa no es tu mezcla.' };
      res.writeHead(estado, { 'Content-Type': 'application/json' }).end(JSON.stringify(r));
    });
    return;
  }

  // Músico: avisa en qué mezcla está (para el panel de dispositivos) y que vio un mensaje.
  if (url.pathname === '/api/presencia' && req.method === 'POST') {
    readJson(req, (b) => {
      const c = clientePorCid(b?.cid);
      if (c && c.h === huella(req.headers['x-disp'])) { c.mix = datos.bloqueo ? mixDe(c.h) : Number(b.mix) >= 1 && Number(b.mix) <= 6 ? Number(b.mix) : 0; avisarDispositivos(); }
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/api/visto' && req.method === 'POST') {
    readJson(req, (b) => {
      if (ultimoMensaje && b?.id === ultimoMensaje.id && clientePorCid(b.cid)) {
        ultimoMensaje.vistos.add(String(b.cid));
        broadcast('mensajes', estadoMensaje(), true);
      }
      res.writeHead(204).end();
    });
    return;
  }
  if (url.pathname === '/api/mensaje' && req.method === 'POST') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const texto = String(b?.texto || '').trim().slice(0, 140);
      const a = /^(todos|mix:[1-6]|cid:[a-z0-9]{1,24})$/i.test(String(b?.a)) ? String(b.a) : null;
      if (!texto || !a) { res.writeHead(400).end(); return; }
      const m = enviarMensaje(texto, a);
      console.log(`Mensaje a ${a}: "${texto}" (${m.destinos.size} dispositivos)`);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ destinos: m.destinos.size }));
    });
    return;
  }
  if (url.pathname === '/api/historial') {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(historial.slice(0, 150))); return; }
    readJson(req, (b) => {
      const h = historial.find((x) => x.id === Number(b?.id));
      if (!h || !h.addr || h.deshecho || h.antes === undefined) { res.writeHead(409).end(); return; }
      const actual = state[h.addr];
      writeOsc(h.addr, h.antes);
      h.deshecho = true;
      registrar(clientePorCid(req.headers['x-cid']), h.addr, actual, state[h.addr], { deshace: h.id });
      res.writeHead(204).end();
    });
    return;
  }

  if (url.pathname === '/api/escenas' || url.pathname.startsWith('/api/escenas/')) {
    if (!pinOk(req)) { res.writeHead(403).end(); return; }
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const id = decodeURIComponent(url.pathname.slice('/api/escenas/'.length));
    if (req.method === 'GET') {
      if (url.pathname === '/api/escenas') return json(200, { escenas: listaEscenas(), partes: PARTES });
      if (id === 'actual') return json(200, escenaActual(url.searchParams.get('nombre') || `${mixerName || 'XR18'} ${new Date().toLocaleString('es')}`));
      const e = leerEscena(id);
      return e ? json(200, e) : json(404, { error: 'No existe esa escena.' });
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    readJson(req, (b) => {
      if (!b) return json(400, { error: 'Petición no válida.' });
      if (b.accion === 'guardar') {
        if (!connected) return json(409, { error: 'La mezcladora no está conectada: no hay nada que guardar.' });
        const e = escenaActual(String(b.nombre || '').trim() || 'Escena');
        const nuevo = guardarEscena(e);
        console.log(`Escena guardada: "${e.nombre}" (${Object.keys(e.valores).length} parámetros)`);
        return json(200, { id: nuevo, escenas: listaEscenas() });
      }
      if (b.accion === 'subir') {
        const e = limpiarEscena(b.escena);
        if (!e) return json(400, { error: 'El archivo no es una escena de esta app.' });
        const nuevo = guardarEscena(e);
        return json(200, { id: nuevo, escenas: listaEscenas() });
      }
      if (b.accion === 'cargar') {
        if (!connected) return json(409, { error: 'La mezcladora no está conectada.' });
        const e = leerEscena(b.id);
        if (!e) return json(404, { error: 'No existe esa escena.' });
        const partes = (Array.isArray(b.partes) ? b.partes : []).filter((p) => PARTES[p]);
        if (!partes.length) return json(400, { error: 'Elige al menos una parte de la escena.' });
        // Copia de seguridad automática para poder deshacer.
        const copia = guardarEscena({ ...escenaActual(`${PREFIJO_COPIA}${e.nombre}»`.slice(0, 60)), auto: true });
        const podadas = podarCopias();
        if (podadas) console.log(`Copias automáticas antiguas borradas: ${podadas} (se conservan las ${COPIAS_MAX} últimas)`);
        const n = cargarEscena(e, partes);
        console.log(`Escena cargada: "${e.nombre}" · ${partes.join(', ')} · ${n} parámetros (copia: ${copia})`);
        registrarEvento(`Escena cargada: «${e.nombre}» (${n} parámetros). Copia previa: «Antes de cargar…»`, clientePorCid(req.headers['x-cid']));
        return json(200, { enviados: n, copia, escenas: listaEscenas() });
      }
      if (b.accion === 'borrar') {
        if (!idValido(b.id)) return json(400, { error: 'Escena no válida.' });
        try { fs.unlinkSync(path.join(ESCENAS, b.id + '.json')); } catch { return json(404, { error: 'No existe esa escena.' }); }
        return json(200, { escenas: listaEscenas() });
      }
      return json(400, { error: 'Acción desconocida.' });
    }, 3_000_000);
    return;
  }

  // Vista del servidor: sin PIN desde este mismo equipo; desde otro, con el PIN del técnico.
  if (url.pathname === '/api/servidor' && req.method === 'GET') {
    if (!autorizadoServidor(req)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(estadoServidor()));
    return;
  }
  if (url.pathname === '/api/servidor/reiniciar' && req.method === 'POST') {
    if (!autorizadoServidor(req)) { res.writeHead(403).end(); return; }
    if (!SUPERVISADO) { res.writeHead(409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Solo se puede reiniciar cuando funciona como servicio.' })); return; }
    console.log('Reinicio pedido desde la vista del servidor.');
    res.writeHead(204).end();
    setTimeout(() => process.exit(0), 500);
    return;
  }
  if (url.pathname === '/api/actualizacion' && req.method === 'POST') {
    if (!autorizadoServidor(req)) { res.writeHead(403).end(); return; }
    readJson(req, (b) => {
      const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (!act.repo) return json(409, { error: 'No hay repositorio de GitHub configurado ("github": "usuario/repo" en config.json).' });
      if (b?.accion === 'buscar') {
        if (act.estado !== 'inactivo') return json(409, { error: 'Ya hay una operación en curso.' });
        buscarActualizacion();
        return json(202, estadoActualizacion());
      }
      if (b?.accion === 'aplicar') {
        const motivo = motivoNoAplicar();
        if (motivo) return json(409, { error: motivo });
        if (!act.ultima) return json(409, { error: 'No hay ninguna versión nueva.' });
        if (act.estado !== 'inactivo') return json(409, { error: 'Ya hay una operación en curso.' });
        aplicarActualizacion();
        return json(202, estadoActualizacion());
      }
      json(400, { error: 'Acción no válida.' });
    });
    return;
  }

  // Archivos estáticos
  let rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (rel === 'tecnico') rel = 'tecnico.html';
  if (rel === 'servidor') rel = 'servidor.html';
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403).end(); return; }
  estatico(file, (err, a) => {
    if (err) { res.writeHead(404).end('No encontrado'); return; }
    const cab = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: a.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === a.etag) { res.writeHead(304, cab).end(); return; } // el navegador ya lo tiene
    const gz = a.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gz) cab['Content-Encoding'] = 'gzip';
    cab['Content-Length'] = (gz ? a.gzip : a.datos).length;
    res.writeHead(200, cab);
    res.end(gz ? a.gzip : a.datos);
  });
}

// Archivos de public/ ya comprimidos, en memoria. Se vuelven a leer si cambian en el disco.
const estaticos = new Map();
function estatico(file, cb) {
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) return cb(e || new Error('No es un archivo'));
    const clave = `${st.mtimeMs}-${st.size}`, hay = estaticos.get(file);
    if (hay?.clave === clave) return cb(null, hay);
    fs.readFile(file, (e2, datos) => {
      if (e2) return cb(e2);
      const a = { clave, datos, etag: `"${crypto.createHash('sha1').update(datos).digest('hex').slice(0, 20)}"`, gzip: null };
      const fin = (gz) => { if (gz && gz.length < datos.length) a.gzip = gz; estaticos.set(file, a); cb(null, a); };
      if (!/\.(html|js|css|json|svg)$/.test(file)) return fin(null);
      zlib.gzip(datos, (e3, gz) => fin(e3 ? null : gz));
    });
  });
}

// Si el puerto pedido (80 en Windows) está ocupado por otro programa, se usa el 8099.
const PUERTO_ALT = 8099;
server.on('error', (e) => {
  if ((e.code === 'EADDRINUSE' || e.code === 'EACCES') && puertoReal !== PUERTO_ALT) {
    console.error(`El puerto ${puertoReal} no está disponible (${e.code === 'EACCES' ? 'sin permiso' : 'lo usa otro programa'}): se usa el ${PUERTO_ALT}.`);
    puertoReal = PUERTO_ALT;
    server.listen(puertoReal);
    return;
  }
  console.error(`No se pudo abrir el puerto ${puertoReal}: ${e.message}`);
  process.exit(1);
});

server.on('listening', () => {
  if (NOMBRE_RED && !mdns) mdns = require('./mdns').iniciar(NOMBRE_RED, (l) => console.log(l));
  const ips = direcciones().ips.map((i) => i.url);
  const p = sufijoPuerto();
  console.log(`\nMonitores XR18 ${upd.VERSION} en marcha.`);
  console.log('  Músicos:  ' + [NOMBRE_RED && `http://${NOMBRE_RED}.local${p}`, ...ips].filter(Boolean).join('  '));
  console.log('  Técnico:  ' + (PIN ? `…/tecnico  (p. ej. ${ips[0] || 'http://localhost' + p}/tecnico)` : 'desactivado (pon un "pinTecnico" en config.json)'));
  console.log(`  Servidor: http://localhost${p}/servidor  (estado, direcciones, QR y actualizaciones)`);
  if (PIN && (PIN === '1234' || PIN.length < 4)) console.log('  ⚠  El PIN del técnico es muy fácil de adivinar: cámbialo en config.json (mejor 6 cifras).');
  console.log(mixerIp ? `\nBuscando la mezcladora en ${mixerIp}…` : '\nBuscando la mezcladora en la red (autodescubrimiento)…');
});
server.listen(WEB_PORT);
