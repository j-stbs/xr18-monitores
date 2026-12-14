// Banda sonora minimalista del video de introducción, sintetizada aquí mismo (sin muestras ni descargas).
//   node herramientas/musica-video.mjs <salida.wav> [duración en s]
// Re mayor a 80 bpm: un colchón suave, un arpegio de piano apagado, un bajo discreto y una campanita en cada
// cambio de escena. Los acordes cambian con las escenas de docs/video/index.html (ESCENAS).
import fs from 'node:fs';

const [salida, durArg] = process.argv.slice(2);
if (!salida) { console.error('Uso: node herramientas/musica-video.mjs <salida.wav> [duración]'); process.exit(1); }
const DUR = Number(durArg) || 81.5;
const SR = 48000, N = Math.ceil(DUR * SR);
const L = new Float32Array(N), R = new Float32Array(N);

// Escenas del video (inicio en segundos) y dos acordes por escena.
const CORTES = [0, 7.2, 16.4, 26.6, 38.8, 50.6, 59.4, 67.2, 75.4, DUR];
const ACORDES = [
  ['D', 'D'], ['Bm', 'G'], ['D', 'A'], ['Bm', 'G'], ['Em', 'A'], ['D', 'Bm'], ['G', 'A'], ['Bm', 'G'], ['D', 'D'],
];
// Notas MIDI: raíz grave y voces del colchón (con novenas y séptimas, sin terceras graves que embarren).
const VOCES = {
  D: { raiz: 38, pad: [57, 62, 64, 66, 69], arp: [74, 76, 78, 81, 85] },
  Bm: { raiz: 35, pad: [54, 59, 61, 62, 66], arp: [71, 73, 74, 78, 81] },
  G: { raiz: 43, pad: [55, 59, 62, 66, 69], arp: [74, 78, 79, 83, 86] },
  A: { raiz: 45, pad: [57, 62, 64, 69, 71], arp: [74, 76, 81, 83, 86] }, // A sus4 con novena: se resuelve en D
  Em: { raiz: 40, pad: [55, 59, 62, 64, 66], arp: [71, 74, 76, 79, 83] },
};
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Generador pseudoaleatorio fijo: la misma música cada vez.
let semilla = 7;
const azar = () => ((semilla = (semilla * 1664525 + 1013904223) >>> 0) / 4294967296);

function nota(t0, dur, f, gan, pan, tipo) {
  const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.floor((t0 + dur) * SR));
  const gl = gan * Math.cos((pan + 1) * Math.PI / 4), gr = gan * Math.sin((pan + 1) * Math.PI / 4);
  const det = tipo === 'pad' ? Math.pow(2, 4 / 1200) : 1;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR, ph = 2 * Math.PI * f * t;
    let v, env;
    if (tipo === 'pad') {
      // Ataque y relajación lentos; dos voces apenas desafinadas.
      env = Math.min(1, t / 1.6) * Math.min(1, (dur - t) / 1.8);
      v = Math.sin(ph) + 0.32 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph) + 0.8 * Math.sin(ph * det) + 0.25 * Math.sin(2 * ph * det);
      v *= 0.55;
    } else if (tipo === 'arp') {
      // Piano apagado: ataque corto y caída exponencial; los armónicos se apagan antes.
      env = Math.min(1, t / 0.006) * Math.exp(-t * 2.4) * Math.min(1, (dur - t) / 0.05);
      v = Math.sin(ph) + 0.3 * Math.exp(-t * 6) * Math.sin(2 * ph) + 0.08 * Math.exp(-t * 10) * Math.sin(3 * ph);
    } else if (tipo === 'bajo') {
      env = Math.min(1, t / 0.08) * Math.exp(-t * 0.35) * Math.min(1, (dur - t) / 0.6);
      v = Math.sin(ph) + 0.15 * Math.sin(2 * ph);
    } else { // campana: parcial inarmónico, muy corta y suave
      env = Math.min(1, t / 0.003) * Math.exp(-t * 1.6) * Math.min(1, (dur - t) / 0.05);
      v = Math.sin(ph) + 0.4 * Math.exp(-t * 3) * Math.sin(2.76 * ph) + 0.15 * Math.exp(-t * 5) * Math.sin(5.4 * ph);
    }
    L[i] += v * env * gl; R[i] += v * env * gr;
  }
}

const NEGRA = 60 / 80, CORCHEA = NEGRA / 2;
const PATRON = [0, 2, 4, 2, 1, 3, 2, 4]; // índices en VOCES[x].arp
for (let e = 0; e < ACORDES.length; e++) {
  const a = CORTES[e], b = CORTES[e + 1], m = (a + b) / 2;
  ACORDES[e].forEach((nom, k) => {
    const t0 = k ? m : a, t1 = k ? b : m, v = VOCES[nom];
    // Colchón: se solapa un poco con el siguiente para que no haya huecos.
    for (const n of v.pad) nota(t0, t1 - t0 + 1.4, hz(n), 0.022, (azar() - 0.5) * 0.7, 'pad');
    // Bajo: desde la segunda escena, y no en la última (final abierto).
    if (e >= 1 && e < ACORDES.length - 1) nota(t0, t1 - t0 + 0.6, hz(v.raiz), 0.075, 0, 'bajo');
    // Arpegio: empieza tras el título, más escaso al principio y al final.
    const inicio = Math.max(t0, 2.4), fin = Math.min(t1, DUR - 5.5);
    const paso = e === 0 || e === ACORDES.length - 1 ? NEGRA : CORCHEA;
    let j = 0;
    for (let t = Math.ceil(inicio / paso) * paso; t < fin; t += paso, j++) {
      if (paso === CORCHEA && j % 8 === 7 && azar() < 0.6) continue; // respira
      const n = v.arp[PATRON[j % PATRON.length]];
      const humano = (azar() - 0.5) * 0.012, vel = 0.05 + 0.025 * azar() + (j % 4 === 0 ? 0.02 : 0);
      nota(t + humano, 1.6, hz(n), vel, j % 2 ? 0.35 : -0.35, 'arp');
    }
  });
  if (e > 0 && e < ACORDES.length - 1) nota(a, 2.5, hz(VOCES[ACORDES[e][0]].arp[4] + 12), 0.03, 0.2, 'campana');
}
// Acorde final que se deja sonar.
for (const n of [62, 69, 74, 76, 78]) nota(DUR - 6, 6, hz(n), 0.045, (azar() - 0.5) * 0.6, 'arp');

// Reverberación sencilla (Schroeder): 4 filtros peine y 2 pasa-todo por canal, retardos distintos para dar anchura.
function reverb(x, retardos, ap) {
  const y = new Float32Array(x.length);
  for (const d of retardos) {
    const buf = new Float32Array(d); let k = 0, lp = 0;
    for (let i = 0; i < x.length; i++) { const o = buf[k]; lp = o * 0.7 + lp * 0.3; buf[k] = x[i] + lp * 0.8; y[i] += o; k = (k + 1) % d; }
  }
  for (const d of ap) {
    const buf = new Float32Array(d); let k = 0;
    for (let i = 0; i < y.length; i++) { const o = buf[k], v = y[i] + o * 0.5; buf[k] = v; y[i] = o - v * 0.5; k = (k + 1) % d; }
  }
  return y;
}
const s = SR / 44100;
const rl = reverb(L, [1557, 1617, 1491, 1422].map((d) => Math.round(d * s * 1.6)), [225, 556].map((d) => Math.round(d * s)));
const rr = reverb(R, [1577, 1601, 1513, 1446].map((d) => Math.round(d * s * 1.6)), [241, 579].map((d) => Math.round(d * s)));

// Mezcla, entrada y salida suaves, normalización a −3 dBFS y limitador blando.
let pico = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, g = Math.min(1, t / 1.5) * Math.min(1, (DUR - t) / 4);
  L[i] = (L[i] + rl[i] * 0.09) * g; R[i] = (R[i] + rr[i] * 0.09) * g;
  pico = Math.max(pico, Math.abs(L[i]), Math.abs(R[i]));
}
const k = Math.pow(10, -3 / 20) / (pico || 1);
const datos = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  datos.writeInt16LE(Math.round(Math.tanh(L[i] * k * 1.1) / Math.tanh(1.1) * 32767 * 0.999), i * 4);
  datos.writeInt16LE(Math.round(Math.tanh(R[i] * k * 1.1) / Math.tanh(1.1) * 32767 * 0.999), i * 4 + 2);
}
const cab = Buffer.alloc(44);
cab.write('RIFF', 0); cab.writeUInt32LE(36 + datos.length, 4); cab.write('WAVE', 8); cab.write('fmt ', 12);
cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20); cab.writeUInt16LE(2, 22); cab.writeUInt32LE(SR, 24);
cab.writeUInt32LE(SR * 4, 28); cab.writeUInt16LE(4, 32); cab.writeUInt16LE(16, 34); cab.write('data', 36); cab.writeUInt32LE(datos.length, 40);
fs.writeFileSync(salida, Buffer.concat([cab, datos]));
console.log(`Música: ${salida} (${DUR.toFixed(1)} s)`);
