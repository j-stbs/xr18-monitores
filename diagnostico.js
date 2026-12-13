'use strict';
// Diagnóstico: comprueba qué direcciones OSC responde TU consola. Solo lee, no cambia nada.
// Uso: node diagnostico.js            (busca la consola en la red)
//      node diagnostico.js 10.0.0.25  (o con la IP de tu XR18)
//      node diagnostico.js rta        (vigila qué número de fuente usa el RTA; ver README)
//      node diagnostico.js rta-prueba (prueba cada número de fuente del RTA; deja el original al terminar)

const dgram = require('dgram');
const os = require('os');
const { oscMessage, parseOsc, parseMeterBlob } = require('./osc');

const modoRta = process.argv.includes('rta');
const modoPrueba = process.argv.includes('rta-prueba');
let ip = process.argv.slice(2).find((a) => a !== 'rta' && a !== 'rta-prueba') || '';
let found = '';
const sock = dgram.createSocket('udp4');
const got = new Map();
const meters = {};

const ADDRS = [
  ['Nombre canal 1', '/ch/01/config/name'],
  ['Fader canal 1', '/ch/01/mix/fader'],
  ['Envío canal 1 → bus 1', '/ch/01/mix/01/level'],
  ['Envío canal 1 → FX 1 (mix/07)', '/ch/01/mix/07/level'],
  ['Pan del envío al bus 1', '/ch/01/mix/01/pan'],
  ['Ganancia entrada 1', '/headamp/01/gain'],
  ['48V entrada 1', '/headamp/01/phantom'],
  ['Polaridad', '/ch/01/preamp/invert'],
  ['HPF on', '/ch/01/preamp/hpon'],
  ['HPF frecuencia', '/ch/01/preamp/hpf'],
  ['Gate umbral', '/ch/01/gate/thr'],
  ['Gate modo', '/ch/01/gate/mode'],
  ['Comp umbral', '/ch/01/dyn/thr'],
  ['Comp ratio', '/ch/01/dyn/ratio'],
  ['EQ on', '/ch/01/eq/on'],
  ['EQ banda 1 tipo', '/ch/01/eq/1/type'],
  ['EQ banda 1 frecuencia', '/ch/01/eq/1/f'],
  ['Retorno aux → bus 1', '/rtn/aux/mix/01/level'],
  ['Retorno FX1 → bus 1', '/rtn/1/mix/01/level'],
  ['Nombre retorno FX1', '/rtn/1/config/name'],
  ['Nombre bus 1', '/bus/1/config/name'],
  ['Fader bus 1', '/bus/1/mix/fader'],
  ['Nombre FX send 1', '/fxsend/1/config/name'],
  ['Fader LR', '/lr/mix/fader'],
  ['Enlace buses 1-2', '/config/buslink/1-2'],
  ['Solo canal 1 (solosw/01)', '/-stat/solosw/01'],
  ['Solo LR (solosw/32)', '/-stat/solosw/32'],
  ['EQ Main LR banda 6 tipo', '/lr/eq/6/type'],
  ['EQ bus 1 banda 6 frecuencia', '/bus/1/eq/6/f'],
  ['Modo EQ Main LR (PEQ/GEQ)', '/lr/eq/mode'],
  ['Modo EQ bus 1 (PEQ/GEQ)', '/bus/1/eq/mode'],
  ['DCA 1 fader', '/dca/1/fader'],
  ['DCA 1 on (mute)', '/dca/1/on'],
  ['DCA 1 nombre', '/dca/1/config/name'],
  ['Grupo de mute 1', '/config/mute/1'],
  ['Canal 1 → DCA (máscara)', '/ch/01/grp/dca'],
  ['Canal 1 → grupos de mute (máscara)', '/ch/01/grp/mute'],
  ['Fuente RTA (-prefs)', '/-prefs/rta/source'],
  ['Fuente RTA (-stat)', '/-stat/rta/source'],
];

sock.on('message', (buf, rinfo) => {
  const m = parseOsc(buf);
  if (!m) return;
  if (m.address === '/xinfo' && !found) found = rinfo.address;
  if (m.address.startsWith('/meters/') && m.args[0]?.type === 'b') {
    const v = parseMeterBlob(m.args[0].value);
    meters[m.address] = { n: v.length, bytes: m.args[0].value.length, sample: v.slice(0, 6).map((x) => x.toFixed(1)) };
    return;
  }
  got.set(m.address, m.args.map((a) => `${a.type}:${a.type === 'f' ? a.value.toFixed(4) : a.value}`).join(' '));
});

// Direcciones de broadcast de cada red del Mac (como hace el servidor).
function broadcasts() {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family !== 'IPv4' || i.internal) continue;
      const a = i.address.split('.').map(Number), m = i.netmask.split('.').map(Number);
      out.add(a.map((x, k) => (x & m[k]) | (~m[k] & 255)).join('.'));
    }
  }
  return [...out];
}

sock.bind(0, () => {
  sock.setBroadcast(true);
  const xinfo = oscMessage('/xinfo');
  if (ip) sock.send(xinfo, 10024, ip);
  else console.log('Buscando la XR18 en la red…');
  for (const b of broadcasts()) sock.send(xinfo, 10024, b);
  setTimeout(() => {
    if (found && found !== ip) {
      if (ip) console.log(`⚠  En ${ip} no responde nada, pero la consola está en ${found}. Uso esa.`);
      ip = found;
    }
    if (!ip) {
      console.log('\n⚠  No encontré ninguna XR18. ¿El Mac está en la misma red (WiFi o cable) que la consola?');
      console.log('   Si tu servidor ya conecta, su IP aparece al arrancarlo: "Conectado a … (IP)".');
      sock.close();
      return;
    }
    modoPrueba ? probarRta() : modoRta ? vigilarRta() : consultar();
  }, 1500);
});

function consultar() {
  console.log(`Consultando la XR18 en ${ip}…\n`);
  sock.send(oscMessage('/xinfo'), 10024, ip);
  ADDRS.forEach(([, a], i) => setTimeout(() => sock.send(oscMessage(a), 10024, ip), 50 + i * 20));
  setTimeout(() => {
    for (const w of ['/meters/1', '/meters/4']) sock.send(oscMessage('/meters', [{ type: 's', value: w }]), 10024, ip);
  }, 900);
  setTimeout(report, 3000);
}

function report() {
  const info = got.get('/xinfo');
  console.log(info ? `Consola: ${info}\n` : '⚠  La consola no respondió a /xinfo. ¿IP correcta? ¿Misma red?\n');
  for (const [label, a] of ADDRS) {
    const v = got.get(a);
    console.log(`${v ? '✅' : '❌'} ${label.padEnd(32)} ${a.padEnd(26)} ${v || 'sin respuesta'}`);
  }
  console.log('\nMedidores:');
  for (const w of ['/meters/1', '/meters/4']) {
    const m = meters[w];
    console.log(m ? `✅ ${w}: ${m.n} valores (${m.bytes} bytes). Primeros: ${m.sample.join(', ')} dB` : `❌ ${w}: sin datos`);
  }
  console.log('\nCopia todo este texto y pégalo en la conversación.');
  sock.close();
}

// Modo "rta": solo lee. Muestra el número de fuente del RTA cada vez que cambia, para saber qué número
// corresponde a cada canal o salida al elegirlos en X AIR Edit o en la app.
function vigilarRta() {
  console.log(`Vigilando el RTA en ${ip}. Pulsa Ctrl+C para terminar.\n`);
  console.log('Ahora, en la MIX-APP o en X AIR Edit, muestra el RTA de: Canal 1, Canal 2, Bus 1, Bus 2, Bus 6 y Main LR.');
  console.log('Anota en qué orden los eliges. Aquí aparecerá cada cambio que hagan en la consola relacionado con el RTA.\n');
  let last;
  const vistos = new Map();
  const hora = () => new Date().toLocaleTimeString();
  const poll = () => sock.send(oscMessage('/-stat/rta/source'), 10024, ip);
  // /xremote: la consola nos avisa de lo que cambian otros clientes (la MIX-APP, X AIR Edit…).
  const remote = () => sock.send(oscMessage('/xremote'), 10024, ip);
  sock.on('message', (buf) => {
    const m = parseOsc(buf);
    if (!m || m.address.startsWith('/meters')) return;
    const val = m.args.map((a) => (a.type === 'b' ? `[${a.value.length} bytes]` : a.type === 'f' ? a.value.toFixed(4) : a.value)).join(' ');
    if (m.address === '/-stat/rta/source') {
      if (m.args[0]?.value === last) return;
      last = m.args[0]?.value;
      console.log(`${hora()}  Fuente del RTA = ${last}`);
      return;
    }
    // Cualquier otro cambio relacionado con el RTA o con la selección de canal/bus
    if (/rta|sel|spec|-stat|-prefs/i.test(m.address) && vistos.get(m.address) !== val) {
      vistos.set(m.address, val);
      console.log(`${hora()}  ${m.address} = ${val}`);
    }
  });
  poll(); remote();
  setInterval(poll, 250);
  setInterval(remote, 8000);
}

// Modo "rta-prueba": pone cada número de fuente en el RTA, comprueba si la consola lo acepta y mide
// el nivel que ve el RTA, comparándolo con los medidores para saber a qué señal corresponde.
// Solo cambia la fuente del RTA (lo que se analiza), y al terminar deja la que había.
const NOMBRES = [
  ...Array.from({ length: 16 }, (_, i) => `Canal ${i + 1}`), 'Aux L', 'Aux R',
  ...[1, 2, 3, 4].flatMap((f) => [`FX${f} L`, `FX${f} R`]),
  ...[1, 2, 3, 4, 5, 6].map((b) => `Bus ${b}`), ...[1, 2, 3, 4].map((f) => `FX send ${f}`), 'Main L', 'Main R', 'Monitor L', 'Monitor R',
];
function probarRta() {
  const MAX = 48, PASO = 800;
  const potencia = (v) => 10 * Math.log10(v.reduce((a, x) => a + Math.pow(10, x / 10), 0) + 1e-30);
  let original = null, idx = -1, leido = {}, rtaF = [], metF = [];
  const res = [];
  const sub = () => { for (const w of ['/meters/1', '/meters/4']) sock.send(oscMessage('/meters', [{ type: 's', value: w }]), 10024, ip); };
  sock.on('message', (buf) => {
    const m = parseOsc(buf);
    if (!m) return;
    if (m.address === '/-stat/rta/source') { if (original === null) original = m.args[0]?.value; else leido[idx] = m.args[0]?.value; }
    if (m.address === '/meters/4' && m.args[0]?.type === 'b') rtaF.push(parseMeterBlob(m.args[0].value));
    if (m.address === '/meters/1' && m.args[0]?.type === 'b') metF.push(parseMeterBlob(m.args[0].value));
  });
  sub();
  const subT = setInterval(sub, 4000);
  sock.send(oscMessage('/-stat/rta/source'), 10024, ip);
  console.log(`Probando las fuentes del RTA 0–${MAX - 1} en ${ip} (unos ${Math.round(MAX * PASO / 1000)} s).`);
  console.log('Conviene que haya señal: música por algún canal enviada a la sala y a las mezclas (puede ser con amplificadores apagados).\n');
  const set = (v) => sock.send(oscMessage('/-stat/rta/source', [{ type: 'i', value: v }]), 10024, ip);
  const next = () => {
    if (idx >= 0) {
      const r = rtaF.slice(Math.floor(rtaF.length / 3)), mt = metF.slice(Math.floor(metF.length / 3));
      const nivel = r.length ? 10 * Math.log10(r.reduce((a, v) => a + Math.pow(10, potencia(v) / 10), 0) / r.length) : null;
      const med = mt.length ? mt[0].map((_, j) => mt.reduce((a, v) => a + v[j], 0) / mt.length) : [];
      res.push({ idx, acepta: leido[idx], nivel, med });
      process.stdout.write('.');
    }
    idx++;
    if (idx >= MAX) return fin();
    rtaF = []; metF = [];
    set(idx);
    setTimeout(() => sock.send(oscMessage('/-stat/rta/source'), 10024, ip), 200);
    setTimeout(next, PASO);
  };
  const fin = () => {
    clearInterval(subT);
    if (original !== null) set(original);
    console.log(`\n\nFuente original restaurada: ${original}.\n`);
    // Desfase entre el nivel del RTA y los medidores, calculado con los canales (0–15 = canal 1–16, ya confirmado).
    const difs = res.filter((x) => x.idx < 16 && x.nivel !== null && x.med[x.idx] > -80).map((x) => x.nivel - x.med[x.idx]).sort((a, b) => a - b);
    const c = difs.length ? difs[difs.length >> 1] : null;
    console.log(c === null ? '⚠  Ningún canal tenía señal: no puedo comparar niveles.\n' : `Desfase RTA/medidores (con los canales): ${c.toFixed(1)} dB\n`);
    console.log('Fuente  Acepta  Nivel RTA   Coincide con (medidores a ±3 dB)');
    for (const x of res) {
      const silencio = x.nivel === null || x.nivel < -90;
      const cand = c === null || silencio ? [] : x.med.map((v, j) => ({ j, d: Math.abs(x.nivel - c - v) })).filter((o) => o.d < 3 && x.med[o.j] > -80).sort((a, b) => a.d - b.d).slice(0, 4).map((o) => NOMBRES[o.j] || '#' + o.j);
      console.log(`${String(x.idx).padStart(5)}   ${String(x.acepta ?? '—').padStart(5)}   ${silencio ? '  silencio' : (x.nivel.toFixed(1) + ' dB').padStart(9)}   ${cand.join(', ')}`);
    }
    console.log('\nCopia todo este texto y pégalo en la conversación.');
    setTimeout(() => sock.close(), 300);
    setTimeout(() => process.exit(0), 600);
  };
  setTimeout(next, 600);
}
