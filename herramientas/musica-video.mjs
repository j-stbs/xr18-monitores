// Banda sonora del video de introducción, sintetizada aquí mismo (sin muestras ni descargas).
//   node herramientas/musica-video.mjs <salida.wav> [duración en s]
// Música original de estilo cinematográfico y minimalista: órgano de tubos en una sala grande, un ostinato de
// corcheas que no cambia mientras la armonía avanza, un tic-tac suave al principio y un crescendo que va
// abriendo registros del órgano hasta el final, que se resuelve en La mayor. Los acordes cambian con las
// escenas de docs/video/index.html (ESCENAS).
import fs from 'node:fs';

const [salida, durArg] = process.argv.slice(2);
if (!salida) { console.error('Uso: node herramientas/musica-video.mjs <salida.wav> [duración]'); process.exit(1); }
const DUR = Number(durArg) || 81.5;
const SR = 48000, N = Math.ceil(DUR * SR);
const L = new Float32Array(N), R = new Float32Array(N);

// Escenas del video (inicio en segundos), dos acordes por escena e intensidad de cada escena (0..1).
const CORTES = [0, 7.2, 16.4, 26.6, 38.8, 50.6, 59.4, 67.2, 75.4, DUR];
const ACORDES = [
  ['Am', 'Am'], ['Am', 'F'], ['C', 'G'], ['Am', 'F'], ['Dm', 'E'], ['F', 'C'], ['G', 'Am'], ['F', 'E'], ['A', 'A'],
];
const INTENSIDAD = [0.2, 0.35, 0.45, 0.55, 0.65, 0.78, 0.92, 1, 0.5];
// Notas MIDI: pedal (grave), acorde del manual y las tres notas que alterna el ostinato.
const VOCES = {
  Am: { ped: 33, pad: [57, 60, 64, 69], ost: [76, 81, 72] },
  F: { ped: 29, pad: [53, 60, 65, 69], ost: [77, 81, 72] },
  C: { ped: 36, pad: [55, 60, 64, 67], ost: [76, 79, 72] },
  G: { ped: 31, pad: [55, 59, 62, 67], ost: [74, 79, 71] },
  Dm: { ped: 38, pad: [57, 62, 65, 69], ost: [77, 81, 74] },
  E: { ped: 28, pad: [56, 59, 64, 68], ost: [76, 80, 71] },
  A: { ped: 33, pad: [57, 61, 64, 69, 73], ost: [76, 81, 73] },
};
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Generador pseudoaleatorio fijo: la misma música cada vez.
let semilla = 11;
const azar = () => ((semilla = (semilla * 1664525 + 1013904223) >>> 0) / 4294967296);

// Intensidad en cada instante: rampa de 2,5 s hacia la de la escena siguiente.
function intensidad(t) {
  let e = 0;
  while (e < CORTES.length - 2 && t >= CORTES[e + 1]) e++;
  const sig = INTENSIDAD[Math.min(e + 1, INTENSIDAD.length - 1)], fin = CORTES[e + 1];
  const x = Math.min(1, Math.max(0, (t - (fin - 2.5)) / 2.5));
  return INTENSIDAD[e] + (sig - INTENSIDAD[e]) * x * x * (3 - 2 * x);
}

// Registros del órgano: amplitud de cada armónico (1 = 8', 2 = 4', 3 = 2 2/3', 4 = 2', 6 y 8 = lleno).
// Con más intensidad se abren los registros agudos, como al ir sacando tiradores.
const REG = {
  flautado: (I) => [1, 0.18 + 0.3 * I, 0.06 + 0.12 * I, 0.03 + 0.18 * I, 0, 0.06 * I * I, 0, 0.04 * I * I],
  flauta: (I) => [1, 0.35, 0.12, 0.05 + 0.1 * I],
  pedal: () => [1, 0.45, 0.15, 0.08],
};
// Una nota de órgano: ataque y relajación cortos (los tubos no decaen), registros que siguen la intensidad,
// fase aleatoria por armónico y una segunda fila apenas desafinada (celeste) para dar cuerpo.
function organo(t0, dur, f, gan, pan, reg, { ataque = 0.08, rel = 0.25, sub = 0, celeste = 0 } = {}) {
  const i0 = Math.max(0, Math.floor(t0 * SR)), i1 = Math.min(N, Math.floor((t0 + dur + rel) * SR));
  const gl = gan * Math.cos((pan + 1) * Math.PI / 4), gr = gan * Math.sin((pan + 1) * Math.PI / 4);
  const fases = Array.from({ length: 8 }, () => azar() * 2 * Math.PI);
  const det = Math.pow(2, 3 / 1200);
  let amps = null;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    if ((i - i0) % 256 === 0) amps = reg(intensidad(i / SR)).map((a, k) => (f * (k + 1) < 9000 ? a : 0));
    const env = Math.min(1, t / ataque) * (t > dur ? Math.max(0, 1 - (t - dur) / rel) : 1);
    if (env <= 0) continue;
    const ph = 2 * Math.PI * f * t;
    let v = 0;
    for (let k = 0; k < amps.length; k++) if (amps[k]) v += amps[k] * Math.sin((k + 1) * ph + fases[k]);
    if (sub) v += sub * Math.sin(0.5 * ph); // 16'
    if (celeste) v += celeste * (Math.sin(ph * det) + 0.3 * Math.sin(2 * ph * det));
    L[i] += v * env * gl; R[i] += v * env * gr;
  }
}
// Tic-tac de reloj: un golpe de madera muy corto y apagado.
function tic(t0, gan, pan) {
  const i0 = Math.floor(t0 * SR), i1 = Math.min(N, i0 + Math.floor(0.06 * SR));
  const gl = gan * Math.cos((pan + 1) * Math.PI / 4), gr = gan * Math.sin((pan + 1) * Math.PI / 4);
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR, env = Math.min(1, t / 0.0008) * Math.exp(-t * 110);
    const v = Math.sin(2 * Math.PI * 1850 * t) + 0.6 * Math.sin(2 * Math.PI * 920 * t) + 0.3 * (azar() - 0.5);
    L[i] += v * env * gl; R[i] += v * env * gr;
  }
}

const NEGRA = 60 / 96, CORCHEA = NEGRA / 2;
const PATRON = [0, 1, 0, 1, 0, 2, 0, 1]; // índices en VOCES[x].ost
const ULT = ACORDES.length - 1;
for (let e = 0; e < ACORDES.length; e++) {
  const a = CORTES[e], b = CORTES[e + 1], m = (a + b) / 2;
  ACORDES[e].forEach((nom, k) => {
    const t0 = k ? m : a, t1 = k ? b : m, v = VOCES[nom];
    if (e === ULT && k) return; // el acorde final ya dura toda la escena
    const largo = (e === ULT ? b : t1) - t0;
    // Manual: el acorde sostenido, más fuerte cuanto más avanza el video.
    const gPad = 0.014 + 0.012 * INTENSIDAD[e];
    v.pad.forEach((n, j) => organo(t0, largo, hz(n), gPad, (j / (v.pad.length - 1) - 0.5) * 0.8, REG.flautado, { ataque: e === 0 ? 2.5 : 0.12, rel: 0.6, celeste: 0.5 }));
    // Pedal: entra en la tercera escena y sostiene hasta el final.
    if (e >= 3) organo(t0, largo, hz(v.ped), 0.05 + 0.03 * INTENSIDAD[e], 0, REG.pedal, { ataque: 0.15, rel: 0.8, sub: e >= 5 ? 0.7 : 0.35 });
    // Ostinato de corcheas: desde la segunda escena hasta la penúltima; doblado a la octava baja en el clímax.
    if (e >= 1 && e < ULT) {
      let j = Math.round((t0 - CORTES[1]) / CORCHEA);
      for (let t = CORTES[1] + j * CORCHEA; t < t1 - 0.01; t += CORCHEA, j++) {
        if (t < t0 - 0.001) continue;
        const n = v.ost[PATRON[j % PATRON.length]];
        const acento = j % 4 === 0 ? 1.25 : 1;
        const g = (0.018 + 0.03 * INTENSIDAD[e]) * acento;
        organo(t, CORCHEA * 0.82, hz(n), g, j % 2 ? 0.3 : -0.3, REG.flauta, { ataque: 0.012, rel: 0.09 });
        if (e >= 5) organo(t, CORCHEA * 0.82, hz(n - 12), g * 0.55, j % 2 ? -0.2 : 0.2, REG.flauta, { ataque: 0.015, rel: 0.09 });
      }
    }
    // Una nota larga y alta por encima en el clímax.
    if (e >= 6 && e < ULT) organo(t0, largo, hz(v.ost[1] + 12), 0.012, 0.15, REG.flauta, { ataque: 1.2, rel: 1 });
  });
}
// Tic-tac al principio (cada segundo), que se apaga a medida que entra el órgano.
for (let t = 0.5; t < CORTES[3]; t += 1) tic(t, 0.05 * Math.min(1, (CORTES[3] - t) / 8), t % 2 < 1 ? -0.15 : 0.15);

// Reverberación de sala grande (Schroeder): 6 filtros peine largos y 2 pasa-todo por canal, con predelay.
function reverb(x, retardos, ap, pre) {
  const y = new Float32Array(x.length);
  for (const d of retardos) {
    const buf = new Float32Array(d); let k = 0, lp = 0;
    for (let i = 0; i < x.length; i++) {
      const o = buf[k]; lp = o * 0.55 + lp * 0.45;
      buf[k] = (i >= pre ? x[i - pre] : 0) + lp * 0.87; y[i] += o; k = (k + 1) % d;
    }
  }
  for (const d of ap) {
    const buf = new Float32Array(d); let k = 0;
    for (let i = 0; i < y.length; i++) { const o = buf[k], v = y[i] + o * 0.5; buf[k] = v; y[i] = o - v * 0.5; k = (k + 1) % d; }
  }
  return y;
}
const s = SR / 44100, pre = Math.round(0.035 * SR);
const rl = reverb(L, [1557, 1617, 1491, 1422, 1277, 1356].map((d) => Math.round(d * s * 2.1)), [225, 556].map((d) => Math.round(d * s)), pre);
const rr = reverb(R, [1577, 1601, 1513, 1446, 1301, 1379].map((d) => Math.round(d * s * 2.1)), [241, 579].map((d) => Math.round(d * s)), pre);

// Mezcla, entrada y salida suaves. Nivel de fondo: unos −20 dBFS de media y como mucho −3 dBFS de pico.
let pico = 0, pot = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR, g = Math.min(1, t / 1.5) * Math.min(1, (DUR - t) / 4);
  L[i] = (L[i] + rl[i] * 0.07) * g; R[i] = (R[i] + rr[i] * 0.07) * g;
  pico = Math.max(pico, Math.abs(L[i]), Math.abs(R[i]));
  pot += L[i] * L[i] + R[i] * R[i];
}
const rms = Math.sqrt(pot / (2 * N));
const k = Math.min(Math.pow(10, -3 / 20) / (pico || 1), Math.pow(10, -20 / 20) / (rms || 1));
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
console.log(`Música: ${salida} (${DUR.toFixed(1)} s · pico ${(20 * Math.log10(pico * k)).toFixed(1)} dBFS · media ${(20 * Math.log10(rms * k)).toFixed(1)} dBFS)`);
