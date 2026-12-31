'use strict';
// Simulador de una XR18 para probar sin la consola.
// Uso: npm run simulador   (y en otra terminal: XR_IP=127.0.0.1 npm start)

const dgram = require('dgram');
const { oscMessage, parseOsc } = require('./osc');
const FX = require('./public/efectos.js');
const sock = dgram.createSocket('udp4');

const s = {}; // dirección -> { type, value }
const put = (a, type, value) => (s[a] = { type, value });
const pad2 = (n) => String(n).padStart(2, '0');

const names = ['Bombo', 'Caja', 'Hi-Hat', 'Tom 1', 'Tom 2', 'Over L', 'Over R', 'Bajo', 'Guitarra 1', 'Guitarra 2', 'Teclado L', 'Teclado R', 'Voz', 'Coro 1', 'Coro 2', 'Acústica'];
const colors = [1, 1, 1, 1, 1, 1, 1, 4, 3, 3, 5, 5, 2, 6, 6, 3];
names.forEach((n, i) => {
  const c = '/ch/' + pad2(i + 1);
  put(c + '/config/name', 's', n); put(c + '/config/color', 'i', colors[i]); put(c + '/mix/on', 'i', 1);
  put(c + '/mix/fader', 'f', 0.7); put(c + '/mix/pan', 'f', 0.5); put(c + '/mix/lr', 'i', 1);
  for (let b = 1; b <= 10; b++) put(`${c}/mix/${pad2(b)}/level`, 'f', b <= 6 ? 0.6 : 0.3);
  put(`/headamp/${pad2(i + 1)}/gain`, 'f', 0.45); put(`/headamp/${pad2(i + 1)}/phantom`, 'i', i >= 12 ? 1 : 0);
  put(c + '/eq/on', 'i', 1);
  [[1, 0.1, 0.5], [2, 0.35, 0.4], [2, 0.62, 0.6], [4, 0.85, 0.55]].forEach(([t, f, g], k) => {
    put(`${c}/eq/${k + 1}/type`, 'i', t); put(`${c}/eq/${k + 1}/f`, 'f', f); put(`${c}/eq/${k + 1}/g`, 'f', g); put(`${c}/eq/${k + 1}/q`, 'f', 0.45);
  });
  put(c + '/dyn/on', 'i', i >= 12 ? 1 : 0); put(c + '/dyn/thr', 'f', 0.6); put(c + '/dyn/ratio', 'i', 6);
  put(c + '/gate/on', 'i', i < 5 ? 1 : 0); put(c + '/gate/thr', 'f', 0.4); put(c + '/gate/mode', 'i', 3);
  put(c + '/preamp/hpon', 'i', i >= 7 ? 1 : 0); put(c + '/preamp/hpf', 'f', 0.4);
});
put('/ch/16/mix/on', 'i', 0); // "Acústica" no se usa esta noche
for (const r of ['aux', '1', '2', '3', '4']) {
  put(`/rtn/${r}/config/name`, 's', r === 'aux' ? 'Pistas' : ['Reverb', 'Delay', 'Chorus', 'Plate'][r - 1]);
  put(`/rtn/${r}/config/color`, 'i', 6); put(`/rtn/${r}/mix/on`, 'i', 1); put(`/rtn/${r}/mix/fader`, 'f', 0.6);
  for (let b = 1; b <= 6; b++) put(`/rtn/${r}/mix/0${b}/level`, 'f', 0.4);
}
['Batería', 'Bajo', 'Guitarra', 'Teclados', 'Voz', 'Coros'].forEach((n, i) => {
  put(`/bus/${i + 1}/config/name`, 's', n); put(`/bus/${i + 1}/config/color`, 'i', [1, 4, 3, 5, 2, 6][i]);
  put(`/bus/${i + 1}/mix/fader`, 'f', 0.75); put(`/bus/${i + 1}/mix/on`, 'i', 1);
});
['Reverb', 'Delay', 'Chorus', 'Plate'].forEach((n, i) => { put(`/fxsend/${i + 1}/config/name`, 's', n); put(`/fxsend/${i + 1}/mix/fader`, 'f', 0.7); put(`/fxsend/${i + 1}/mix/on`, 'i', 1); });
put('/lr/mix/fader', 'f', 0.75); put('/lr/mix/on', 'i', 1);
// EQ de 6 bandas del Main LR y de los buses: low shelf, 4 paramétricos y high shelf, todo a 0 dB.
for (const b of ['/lr', '/bus/1', '/bus/2', '/bus/3', '/bus/4', '/bus/5', '/bus/6']) {
  put(b + '/eq/on', 'i', 1);
  [1, 2, 2, 2, 2, 4].forEach((t, k) => {
    put(`${b}/eq/${k + 1}/type`, 'i', t); put(`${b}/eq/${k + 1}/f`, 'f', [0.2, 0.35, 0.5, 0.62, 0.75, 0.88][k]);
    put(`${b}/eq/${k + 1}/g`, 'f', 0.5); put(`${b}/eq/${k + 1}/q`, 'f', 0.45);
  });
}
// DCA y grupos de mute
['Batería', 'Voces', 'Instrum.', ''].forEach((n, i) => {
  put(`/dca/${i + 1}/config/name`, 's', n); put(`/dca/${i + 1}/config/color`, 'i', [1, 2, 3, 0][i]);
  put(`/dca/${i + 1}/on`, 'i', 1); put(`/dca/${i + 1}/fader`, 'f', 0.75); put(`/config/mute/${i + 1}`, 'i', 0);
});
names.forEach((_, i) => {
  const dca = i < 7 ? 1 : i >= 12 && i <= 14 ? 2 : i < 12 ? 4 : 0;
  put(`/ch/${pad2(i + 1)}/grp/dca`, 'i', dca); put(`/ch/${pad2(i + 1)}/grp/mute`, 'i', i >= 12 && i <= 14 ? 1 : 0);
});
put('/-stat/rta/source', 'i', 0);
// Enlace estéreo de canales, ajuste del retorno USB y salida al Main de los retornos.
for (let c = 1; c <= 15; c += 2) put(`/config/chlink/${c}-${c + 1}`, 'i', c === 11 ? 1 : 0);
for (let c = 1; c <= 16; c++) put(`/ch/${pad2(c)}/preamp/rtntrim`, 'f', 0.5);
for (const r of ['aux', '1', '2', '3', '4']) put(`/rtn/${r}/mix/lr`, 'i', 1);
// Ruteo Ultranet: por defecto, canales 1-16 antes del fader.
for (let o = 1; o <= 16; o++) { put(`/routing/p16/${pad2(o)}/src`, 'i', o - 1); put(`/routing/p16/${pad2(o)}/pos`, 'i', 8); }
// Resto del ruteo (valores de fábrica): cada canal toma su entrada; USB 1-16 los canales y 17/18 Aux; Aux 1-6 las
// mezclas; Main y auriculares, Main LR.
for (let c = 1; c <= 16; c++) { put(`/ch/${pad2(c)}/config/insrc`, 'i', c - 1); put(`/ch/${pad2(c)}/config/rtnsrc`, 'i', c - 1); put(`/ch/${pad2(c)}/preamp/rtnsw`, 'i', 0); }
put('/rtn/aux/config/rtnsrc', 'i', 8); put('/rtn/aux/preamp/rtnsw', 'i', 0);
for (let u = 1; u <= 18; u++) { put(`/routing/usb/${pad2(u)}/src`, 'i', u - 1); put(`/routing/usb/${pad2(u)}/pos`, 'i', 2); }
for (let k = 1; k <= 6; k++) { put(`/routing/aux/${pad2(k)}/src`, 'i', 25 + k); put(`/routing/aux/${pad2(k)}/pos`, 'i', 10); }
put('/routing/main/01/src', 'i', 0); put('/routing/main/02/src', 'i', 0);
// Efectos: los 4 de fábrica (Vintage Room, Hall, Modulation Delay, Dimensional Chorus). Al cambiar el tipo, los
// parámetros vuelven a sus valores por defecto y cambian de tipo OSC (como en la consola).
function fxPorDefecto(f, t) {
  put(`/fx/${f}/type`, 'i', t);
  for (let k = 1; k <= FX.PARAMS; k++) {
    const ty = FX.tipoOsc(t, k) || 'f';
    put(`/fx/${f}/par/${pad2(k)}`, ty, ty === 'i' ? 0 : FX.ES_GEQ(t) ? 0.5 : 0.4);
  }
}
[7, 0, 26, 16].forEach((t, i) => fxPorDefecto(i + 1, t));
put('/config/buslink/1-2', 'i', 1); put('/config/buslink/3-4', 'i', 0); put('/config/buslink/5-6', 'i', 0);
const pans = [0.5, 0.5, 0.35, 0.7, 0.3, 0.15, 0.85, 0.5, 0.2, 0.8, 0.1, 0.9, 0.5, 0.35, 0.65, 0.6];
names.forEach((_, i) => { for (const b of [1, 3, 5]) put(`/ch/${pad2(i + 1)}/mix/0${b}/pan`, 'f', pans[i]); });

// Valor por defecto para direcciones que no estén en la tabla (la consola real responde a todas).
function guess(a) {
  if (a.endsWith('/name')) return { type: 's', value: '' };
  if (a.includes('/geq/')) return { type: 'f', value: 0.5 };
  if (/\/(on|color|mode|type|ratio|phantom|invert|hpon|lr|auto|det|env|keysrc|sel|\d\d)$/.test(a) && !a.endsWith('/level')) return { type: 'i', value: 0 };
  return { type: 'f', value: 0.5 };
}

const SOLO_MUSICA = process.env.SIM_SOLO_MUSICA === '1';

// Ley de fader de la X Air (0..1 -> dB).
const dbFader = (f) => (f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f > 0 ? f * 480 - 90 : -200);

const remotes = new Map(); // "ip:port" -> último /xremote
const meterSubs = new Map(); // "ip:port|/meters/N" -> hora

// Como la XR18 real por WiFi: un búfer pequeño que procesa ~250 mensajes/s; lo que llega con el búfer
// lleno se pierde (a ~650/s se perdían 2 de cada 3 respuestas). SIM_SIN_LIMITE=1 lo desactiva.
const LIMITE = process.env.SIM_SIN_LIMITE !== '1';
let enEspera = 0, libre = Date.now(), perdidos = 0;
sock.on('message', (buf, r) => {
  if (!LIMITE) return procesar(buf, r);
  if (enEspera >= 10) { perdidos++; if (process.env.SIM_TRAZA) console.log('PERDIDO', parseOsc(buf)?.address, r.port); return; }
  enEspera++;
  libre = Math.max(Date.now(), libre) + 4; // cada mensaje tarda 4 ms en procesarse
  setTimeout(() => { enEspera--; procesar(buf, r); }, libre - Date.now());
});
function procesar(buf, r) {
  const msg = parseOsc(buf);
  if (!msg) return;
  const key = `${r.address}:${r.port}`;
  const reply = (m) => sock.send(m, r.port, r.address);
  const a = msg.address;
  if (a === '/xinfo') return reply(oscMessage('/xinfo', ['127.0.0.1', 'XR18-SIM', 'XR18', '1.18'].map((v) => ({ type: 's', value: v }))));
  if (a === '/xremote') { remotes.set(key, Date.now()); return; }
  if (a === '/meters') { meterSubs.set(`${key}|${msg.args[0]?.value}`, Date.now()); return; }
  if (!msg.args.length) { const v = s[a] || guess(a); return reply(oscMessage(a, [v])); }
  const fp = /^\/fx\/([1-4])\/(type|par\/\d\d)$/.exec(a);
  if (fp && s[a] && s[a].type !== msg.args[0].type) { console.log('TIPO OSC INCORRECTO (se ignora)', a, msg.args[0].type, 'esperaba', s[a].type); return; }
  if (fp && fp[2] === 'type') fxPorDefecto(Number(fp[1]), msg.args[0].value);
  s[a] = { type: msg.args[0].type, value: msg.args[0].value };
  console.log('SET', a, msg.args[0].value);
  // Canales enlazados: el otro canal de la pareja recibe el mismo ajuste (menos el nombre, el color y el panorama).
  const pc = /^\/ch\/(\d\d)\/(?!config\/)(.+)$/.exec(a);
  if (pc && !pc[2].endsWith('/pan')) {
    const c = Number(pc[1]), par = c % 2 ? c + 1 : c - 1;
    if (s[`/config/chlink/${Math.min(c, par)}-${Math.max(c, par)}`]?.value === 1) s[`/ch/${pad2(par)}/${pc[2]}`] = { ...s[a] };
  }
  for (const [k, ts] of remotes) {
    if (k === key || Date.now() - ts > 10000) continue;
    const [ip, port] = k.split(':');
    sock.send(oscMessage(a, [s[a]]), +port, ip);
  }
}

// Medidores: /meters/1 (40 valores) y /meters/4 (RTA, 100 bandas), en 1/256 dB, little-endian.
function blob(values) {
  const b = Buffer.alloc(4 + values.length * 2);
  b.writeInt32LE(values.length, 0);
  values.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-128, Math.min(0, v)) * 256), 4 + i * 2));
  return b;
}
// Acoples por salida: al subir el fader de una salida por encima de cierto punto, esa salida "pita"
// hasta que su propia EQ tiene una muesca suficientemente honda cerca. El RTA solo lo ve si está
// analizando esa salida (/-stat/rta/source: 21-26 = Bus 1-6, 31 = Main LR).
const ACOPLES = [
  { out: '/lr', rta: 31, f: 2873, umbral: 0.8, hace: 9 },  // necesita una muesca de al menos 9 dB
  { out: '/lr', rta: 31, f: 1187, umbral: 0.85, hace: 6 },
  { out: '/bus/5', rta: 25, f: 631, umbral: 0.8, hace: 6 },  // cuña de la voz: tres acoples al ir subiendo (ring-out)
  { out: '/bus/5', rta: 25, f: 1640, umbral: 0.86, hace: 6 },
  { out: '/bus/5', rta: 25, f: 3150, umbral: 0.92, hace: 9 },
  { out: '/bus/3', rta: 23, f: 3548, umbral: 0.85, hace: 6 },
];
function muescaEn(b, f, hace) {
  return s[b + '/eq/on']?.value && [1, 2, 3, 4, 5, 6].some((n) => {
    const t = s[`${b}/eq/${n}/type`]?.value, g = (s[`${b}/eq/${n}/g`]?.value ?? 0.5) * 30 - 15;
    const fb = 20 * Math.pow(1000, s[`${b}/eq/${n}/f`]?.value ?? 0.5);
    return (t === 2 || t === 3) && g <= -hace + 0.1 && Math.abs(Math.log2(fb / f)) < 0.06;
  });
}
let t = 0;
setInterval(() => {
  t += 0.05;
  const m1 = [];
  for (let i = 0; i < 40; i++) {
    const on = s[`/ch/${pad2(i + 1)}/mix/on`]?.value !== 0;
    const muted = i < 16 && [1, 2, 3, 4].some((g) => s[`/config/mute/${g}`]?.value && (s[`/ch/${pad2(i + 1)}/grp/mute`]?.value & (1 << (g - 1))));
    // La caja (canal 2) satura de vez en cuando si su ganancia está alta: para probar el aviso de saturación.
    const golpe = i === 1 && (s['/headamp/02/gain']?.value ?? 0) > 0.4 && Math.sin(t * 0.7) > 0.93 ? 30 : 0;
    const gan = i < 16 ? ((s[`/headamp/${pad2(i + 1)}/gain`]?.value ?? 0.45) - 0.45) * 72 : 0; // post-ganancia, pre-fader
    let v = -30 + 18 * Math.sin(t * (1 + i * 0.13) + i) + Math.random() * 6 - (i >= 26 ? 4 : 0) + golpe;
    // SIM_SOLO_MUSICA=1: como en la preparación de herramientas/probar-consola.js, solo suena música en estéreo
    // por los canales 11 y 12; el resto, ruido de fondo.
    if (SOLO_MUSICA && i < 18) v = i === 10 || i === 11 ? -18 + 4 * Math.sin(t * 1.7) + Math.random() : -95 + Math.random() * 3;
    m1.push(i < 16 && (!on || muted) ? -128 : v + gan);
  }
  // Buses 1-6 (índices 26-31): suma de los envíos de los canales, después del fader del bus.
  const pot = (db) => Math.pow(10, db / 10);
  for (let b = 1; b <= 6; b++) {
    let p = 0;
    for (let i = 0; i < 16; i++) if (m1[i] > -120) p += pot(m1[i] + dbFader(s[`/ch/${pad2(i + 1)}/mix/${pad2(b)}/level`]?.value ?? 0));
    const v = 10 * Math.log10(p + 1e-13) - 12 + dbFader(s[`/bus/${b}/mix/fader`]?.value ?? 0.75);
    m1[25 + b] = s[`/bus/${b}/mix/on`]?.value === 0 ? -128 : Math.max(-128, v);
  }
  {
    let p = 0;
    for (let i = 0; i < 16; i++) if (m1[i] > -120 && s[`/ch/${pad2(i + 1)}/mix/lr`]?.value !== 0) p += pot(m1[i] + dbFader(s[`/ch/${pad2(i + 1)}/mix/fader`]?.value ?? 0));
    m1[36] = m1[37] = Math.max(-128, 10 * Math.log10(p + 1e-13) - 12 + dbFader(s['/lr/mix/fader']?.value ?? 0.75));
  }
  // RTA: espectro tipo voz (barro en 350 Hz y resonancia en 2.5 kHz) que respira con el tiempo.
  const rta = [];
  const env = 6 * Math.sin(t * 1.3) + 3 * Math.sin(t * 3.1);
  for (let i = 0; i < 100; i++) {
    const f = 20 * Math.pow(1000, i / 99), o = Math.log2(f / 500);
    const voz = -32 - 5 * Math.abs(o) - (f < 110 ? 18 * Math.log2(110 / f) : 0)
      + 4 * Math.exp(-((Math.log2(f / 350)) ** 2) / 0.18) + 9 * Math.exp(-((Math.log2(f / 2500)) ** 2) / (2 * 0.07 ** 2));
    rta.push(voz + env + Math.random() * 3);
  }
  const fuente = s['/-stat/rta/source']?.value;
  const nivelFuente = fuente >= 0 && fuente <= 15 ? m1[fuente] : fuente === 16 ? m1[16] : fuente >= 21 && fuente <= 26 ? m1[fuente + 5] : fuente === 31 ? m1[36] : -128;
  { const tot = 10 * Math.log10(rta.reduce((a, v) => a + Math.pow(10, v / 10), 0)); const d = nivelFuente - 5 - tot; for (let i = 0; i < 100; i++) rta[i] = Math.max(-128, rta[i] + d); }
  // Acoples de la salida que está analizando el RTA (ver ACOPLES).
  for (const a of ACOPLES) {
    const vivo = (s[a.out + '/mix/fader']?.value ?? 0) > a.umbral && !muescaEn(a.out, a.f, a.hace);
    if (!vivo) { a.desde = 0; continue; }
    a.desde ||= t;
    if (fuente !== a.rta) continue;
    const nivel = Math.min(-6, -40 + (t - a.desde) * 25);
    for (let i = 0; i < 100; i++) {
      const fi = 20 * Math.pow(1000, i / 99), d = Math.log2(fi / a.f);
      const v = nivel - 60 * d * d / 0.01 * 0.1; // ~ -6 dB a 1/10 de octava (una banda del RTA)
      if (v > rta[i]) rta[i] = 10 * Math.log10(Math.pow(10, rta[i] / 10) + Math.pow(10, v / 10));
    }
  }
  // /meters/5: 6 aux, L/R, 16 Ultranet (según su ruteo), 18 USB, auriculares.
  const m5 = [...m1.slice(26, 32), m1[36], m1[37]];
  for (let o = 1; o <= 16; o++) {
    const src = s[`/routing/p16/${pad2(o)}/src`]?.value ?? o - 1, pos = s[`/routing/p16/${pad2(o)}/pos`]?.value ?? 8;
    let v = src < 38 ? m1[src] : -128;
    if (src < 16 && v > -120) {
      const ch = `/ch/${pad2(src + 1)}`;
      if (pos === 10) v += dbFader(s[ch + '/mix/fader']?.value ?? 0);
      if (pos % 2 === 1 && s[ch + '/mix/on']?.value === 0) v = -128; // los puntos «con mute»
    }
    m5.push(Math.max(-128, v));
  }
  // 18 USB (según su ruteo; sin tener en cuenta el punto) y auriculares.
  for (let u = 1; u <= 18; u++) { const src = s[`/routing/usb/${pad2(u)}/src`]?.value ?? u - 1; m5.push(src < 38 ? m1[src] : -128); }
  m5.push(m1[36], m1[37]);
  // /meters/3: por cada FX, 2 de entrada, 10 internos y 2 de salida. La entrada es el envío (o el canal
  // donde está insertado); en los de dinámica, el primer interno simula la reducción de ganancia.
  const m3 = [];
  for (let f = 1; f <= 4; f++) {
    let ent = m1[31 + f];
    for (let c = 1; c <= 16; c++) {
      const sel = s[`/ch/${pad2(c)}/insert/sel`]?.value;
      if (s[`/ch/${pad2(c)}/insert/on`]?.value && (sel === 2 * f - 1 || sel === 2 * f)) ent = m1[c - 1];
    }
    const dyn = FX.familia(s[`/fx/${f}/type`]?.value) === 'Dinámica';
    const gr = dyn && ent > -30 ? Math.min(12, (ent + 30) * 0.5) : 0;
    const sal = ent > -120 ? ent - gr - (dyn ? 0 : 8) : -128;
    m3.push(ent, ent, -gr, ...Array(9).fill(0), sal, sal);
  }
  // /meters/6: reducción de ganancia de los gates (16), los compresores (16), los buses (6) y el Main LR, en dB negativos.
  const m6 = Array(39).fill(0);
  for (let c = 1; c <= 16; c++) {
    const v = m1[c - 1], b = `/ch/${pad2(c)}`, val = (k, d) => s[b + k]?.value ?? d;
    if (v <= -120) continue;
    if (val('/gate/on') && v < val('/gate/thr', 0) * 80 - 80) m6[c - 1] = -(val('/gate/range', 0.5) * 57 + 3);
    const thr = val('/dyn/thr', 1) * 60 - 60, ratio = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100][val('/dyn/ratio', 0)];
    if (val('/dyn/on') && v > thr) m6[15 + c] = -(v - thr) * (1 - 1 / ratio);
  }
  const now = Date.now();
  for (const [k, ts] of meterSubs) {
    if (now - ts > 10000) { meterSubs.delete(k); continue; }
    const [addr, which] = k.split('|');
    const [ip, port] = addr.split(':');
    if (which === '/meters/1') sock.send(oscMessage('/meters/1', [{ type: 'b', value: blob(m1) }]), +port, ip);
    if (which === '/meters/3') sock.send(oscMessage('/meters/3', [{ type: 'b', value: blob(m3) }]), +port, ip);
    if (which === '/meters/4') sock.send(oscMessage('/meters/4', [{ type: 'b', value: blob(rta) }]), +port, ip);
    if (which === '/meters/6') sock.send(oscMessage('/meters/6', [{ type: 'b', value: blob(m6) }]), +port, ip);
    if (which === '/meters/5') sock.send(oscMessage('/meters/5', [{ type: 'b', value: blob(m5) }]), +port, ip);
  }
}, 50);

// Simula que alguien mueve algo desde la MIX-APP: los clientes /xremote reciben el cambio.
setInterval(() => {
  if (SOLO_MUSICA) return;
  s['/ch/13/mix/01/level'] = { type: 'f', value: Math.round(Math.random() * 100) / 100 };
  for (const [k, ts] of remotes) {
    if (Date.now() - ts > 10000) { remotes.delete(k); continue; }
    const [ip, port] = k.split(':');
    sock.send(oscMessage('/ch/13/mix/01/level', [s['/ch/13/mix/01/level']]), +port, ip);
  }
}, 5000);

// SIM_HOST=127.0.0.1: solo en este equipo (no responde a las búsquedas de otros servidores de la red).
sock.bind(10024, process.env.SIM_HOST || undefined, () => console.log(`Simulador XR18 escuchando en UDP ${process.env.SIM_HOST || '*'}:10024`));
