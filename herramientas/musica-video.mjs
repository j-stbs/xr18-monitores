// Banda sonora del video de introducción, sintetizada aquí mismo (sin muestras ni descargas).
//   node herramientas/musica-video.mjs <salida.wav> [duración en s]
// Música original, electrónica y enérgica: 120 pulsaciones por minuto, un compas cada 2 s, para que los cortes de
// docs/video/index.html caigan a tiempo. Arranque con tic-tac y subida, entrada en 4 s, respiro en 28 s,
// segunda entrada en 34 s y final en 48 s.
import fs from 'node:fs';

const [salida, durArg] = process.argv.slice(2);
if (!salida) { console.error('Uso: node herramientas/musica-video.mjs <salida.wav> [duración]'); process.exit(1); }
const DUR = Number(durArg) || 50, SR = 48000, N = Math.ceil(DUR * SR), PI2 = 2 * Math.PI, NEGRA = 0.5;
const nueva = () => [new Float32Array(N), new Float32Array(N)];
const seco = nueva(), bombeo = nueva(), eco = nueva(); // percusión / lo que cede ante el bombo / envío a la sala
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let semilla = 23; const azar = () => ((semilla = (semilla * 1664525 + 1013904223) >>> 0) / 2147483648 - 1);
function pon(bus, t0, dur, gan, pan, f, sala = 0) {
  const i0 = Math.round(t0 * SR), n = Math.floor(dur * SR), gl = gan * Math.cos((pan + 1) * Math.PI / 4), gr = gan * Math.sin((pan + 1) * Math.PI / 4);
  for (let i = 0; i < n && i0 + i < N; i++) { if (i0 + i < 0) continue; const v = f(i / SR, i / n); bus[0][i0 + i] += v * gl; bus[1][i0 + i] += v * gr; if (sala) { eco[0][i0 + i] += v * gl * sala; eco[1][i0 + i] += v * gr * sala; } }
}
// Filtro paso bajo de dos polos con resonancia, para bajo y sintetizadores.
const filtro = () => { let a = 0, b = 0; return (x, fc, q = 0.3) => { const f = Math.min(0.95, 2 * Math.sin(Math.PI * Math.min(fc, 9000) / SR)); const h = x - a - (1 - q) * 2 * b * 0.5; b += f * h; a += f * b; return a; }; };
const sierra = (f, t) => { const p = (f * t) % 1; return 2 * p - 1; };

const bombo = (t, g = 1) => pon(seco, t, 0.34, 0.9 * g, 0, (x) => Math.tanh(1.6 * Math.sin(PI2 * (45 * x + 6.5 * (1 - Math.exp(-x * 30))))) * Math.exp(-x * 9.5) * Math.min(1, x * 1500));
const palma = (t, g = 1) => { let a = 0; pon(seco, t, 0.26, 0.42 * g, 0.05, (x) => { const r = azar(); a += 0.35 * (r - a); const e = x < 0.024 ? Math.exp(-((x % 0.012) * 260)) : Math.exp(-(x - 0.024) * 21); return (r - a) * e; }, 0.35); };
const plato = (t, g = 1, d = 60, pan = 0.25) => { let a = 0, b = 0; pon(seco, t, d < 30 ? 0.3 : 0.08, 0.16 * g, pan, (x) => { const r = azar(), v = r - 2 * a + b; b = a; a = r; return v * Math.exp(-x * d); }); };
const golpe = (t, g = 1) => { let a = 0; pon(seco, t, 2.2, 0.5 * g, 0, (x) => { a += 0.12 * (azar() - a); return Math.sin(PI2 * (34 * x + 4 * (1 - Math.exp(-x * 12)))) * Math.exp(-x * 2.4) + a * 0.9 * Math.exp(-x * 3.2); }, 0.5); };
const subida = (t, d, g = 1) => { const f = filtro(); pon(seco, t, d, 0.3 * g, 0, (x, k) => f(azar(), 300 + 7500 * k * k, 0.75) * k * k, 0.4); };
const barrido = (t, d, g = 1) => { const f = filtro(); pon(seco, t, d, 0.24 * g, 0, (x, k) => f(azar(), 7000 * (1 - k) ** 2 + 200, 0.6) * Math.sin(Math.PI * Math.min(1, k * 6 + 0.02) / 2) * (1 - k), 0.4); };
const tic = (t, g = 1) => pon(seco, t, 0.05, 0.22 * g, 0, (x) => Math.sin(PI2 * 1900 * x) * Math.exp(-x * 110), 0.3);

const ACORDES = [{ b: 33, n: [57, 60, 64, 69], m: [76, 72, 69] }, { b: 29, n: [57, 60, 65, 69], m: [77, 72, 69] }, { b: 36, n: [55, 60, 64, 67], m: [79, 76, 72] }, { b: 31, n: [55, 59, 62, 67], m: [79, 74, 71] }];
const bajo = (t, d, m, g = 1, br = 1) => { const f = filtro(), h = hz(m); pon(bombeo, t, d, 0.34 * g, 0, (x, k) => f(sierra(h, x) * 0.7 + sierra(h * 1.006, x) * 0.5 + Math.sin(PI2 * h * x), (220 + 1500 * br * Math.exp(-x * 13)), 0.55) * Math.min(1, x * 300) * Math.min(1, (1 - k) * 12)); };
const golpeAcorde = (t, d, n, g = 1, br = 1) => n.forEach((m, j) => { const f = filtro(), h = hz(m), p = (j / 3 - 0.5) * 1.2; pon(bombeo, t, d, 0.1 * g, p, (x, k) => f(sierra(h * 0.996, x) + sierra(h * 1.004, x) + 0.6 * sierra(h * 2.002, x), 500 + 5200 * br * Math.exp(-x * 7), 0.5) * Math.min(1, x * 250) * Math.min(1, (1 - k) * 8), 0.3); });
const colchon = (t, d, n, g = 1) => n.forEach((m, j) => { const f = filtro(), h = hz(m); pon(bombeo, t, d + 0.5, 0.055 * g, (j / 3 - 0.5) * 1.4, (x) => f(sierra(h * 0.997, x) + sierra(h * 1.003, x + 0.1), 900 + 300 * Math.sin(x * 1.7 + j), 0.3) * Math.min(1, x * 3) * Math.min(1, Math.max(0, d + 0.5 - x) * 2), 0.6); });
const punteo = (t, m, g = 1, pan = 0) => pon(bombeo, t, 0.42, 0.13 * g, pan, (x) => (Math.sin(PI2 * hz(m) * x + 2.2 * Math.exp(-x * 18) * Math.sin(PI2 * 2 * hz(m) * x)) + 0.3 * Math.sin(PI2 * 2 * hz(m) * x) * Math.exp(-x * 12)) * Math.exp(-x * 8) * Math.min(1, x * 500), 0.55);

const RITMO = [0, 0.75, 1.5, 2.25, 3, 3.5], MEL = [0, 1, 2, 1, 0, 2, 1, 2], bombos = [];
const FIN = Math.min(48, DUR - 2);
for (let c = 0; c * 2 < FIN; c++) {
  const t = c * 2, a = ACORDES[c % 4], intro = t < 4, calma = t >= 28 && t < 34, fuerte = t >= 34, lleno = !intro && !calma;
  if (intro) { for (let k = 0; k < 4; k++) tic(t + k * NEGRA, 0.7 + 0.3 * (k === 0)); colchon(t, 2, a.n, 0.7); if (c === 1) for (let k = 0; k < 8; k++) bombo(t + k * 0.25, 0.25 + k * 0.05); }
  if (calma) { colchon(t, 2, a.n, 1.5); for (let k = 0; k < 8; k++) punteo(t + k * 0.25, a.m[MEL[k] % 3], 0.8, k % 2 ? 0.5 : -0.5); if (t >= 32) for (let k = 0; k < 8; k++) palma(t + k * 0.25, 0.25 + 0.08 * k); }
  if (!lleno) continue;
  for (let k = 0; k < 4; k++) { bombo(t + k * NEGRA); bombos.push(t + k * NEGRA); if (k % 2) palma(t + k * NEGRA); }
  if (c % 4 === 3) { bombo(t + 1.75, 0.8); palma(t + 1.875, 0.5); }
  for (let k = 0; k < 16; k++) plato(t + k * 0.125, k % 4 === 2 ? 1.5 : 0.55 + 0.2 * (k % 2 === 0), k % 4 === 2 ? 26 : 70, k % 2 ? 0.35 : 0.15);
  for (let k = 0; k < 8; k++) bajo(t + k * 0.25 + (k % 2 ? 0 : 0.02), 0.23, a.b + (k % 8 === 7 ? 12 : k % 4 === 3 ? 7 : 0), k % 2 ? 1 : 0.75, fuerte ? 1.5 : 1);
  for (const r of RITMO) golpeAcorde(t + r * NEGRA, 0.2, a.n, r === 0 ? 1.2 : 0.85, fuerte ? 1.4 : 0.9);
  colchon(t, 2, a.n, 0.7);
  if (t >= 12) for (let k = 0; k < 8; k++) punteo(t + k * 0.25, a.m[MEL[k]] + (fuerte && k % 4 === 3 ? 12 : 0), fuerte ? 1.15 : 0.8, k % 2 ? 0.45 : -0.45);
}
subida(1.5, 2.5); subida(10.5, 1.5, 0.6); subida(18.5, 1.5, 0.6); subida(31, 3, 1.1); subida(42.5, 1.5, 0.6);
for (const t of [4, 12, 20, 34, 40, 44]) golpe(t, t === 4 || t === 34 ? 1 : 0.6);
for (const t of [8, 10, 16, 24, 28]) barrido(t, 0.7, 0.8);
golpe(FIN, 1.1); golpeAcorde(FIN, 1.6, [57, 60, 64, 69], 1.5, 1.2); bajo(FIN, 1.5, 33, 1.1, 1);

// El bombo hace ceder al resto (el «bombeo» de la música electrónica).
let bi = 0;
for (let i = 0; i < N; i++) { const t = i / SR; while (bi + 1 < bombos.length && bombos[bi + 1] <= t) bi++; const d = t - (bombos[bi] ?? -9); const g = d >= 0 && d < 0.5 ? 0.32 + 0.68 * Math.min(1, d / 0.24) ** 1.6 : 1; bombeo[0][i] *= g; bombeo[1][i] *= g; }
// Sala (Schroeder).
function reverb(x, ret, ap) {
  const y = new Float32Array(N);
  for (const d of ret) { const b = new Float32Array(d); let k = 0, lp = 0; for (let i = 0; i < N; i++) { const o = b[k]; lp = o * 0.6 + lp * 0.4; b[k] = x[i] + lp * 0.8; y[i] += o; k = (k + 1) % d; } }
  for (const d of ap) { const b = new Float32Array(d); let k = 0; for (let i = 0; i < N; i++) { const o = b[k], v = y[i] + o * 0.5; b[k] = v; y[i] = o - v * 0.5; k = (k + 1) % d; } }
  return y;
}
const sala = [reverb(eco[0], [2437, 2683, 2179, 2017], [245, 605]), reverb(eco[1], [2473, 2711, 2213, 2063], [263, 631])];
let pico = 0, pot = 0; const mezcla = nueva();
for (let i = 0; i < N; i++) for (const c of [0, 1]) { const f = Math.min(1, (DUR - i / SR) / 1.2); mezcla[c][i] = Math.tanh((seco[c][i] + bombeo[c][i] + sala[c][i] * 0.16) * 1.15) * f; pico = Math.max(pico, Math.abs(mezcla[c][i])); pot += mezcla[c][i] ** 2; }
const rms = Math.sqrt(pot / (2 * N)), k = Math.min(10 ** (-1.5 / 20) / pico, 10 ** (-15 / 20) / rms);
const datos = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) { datos.writeInt16LE(Math.round(mezcla[0][i] * k * 32767), i * 4); datos.writeInt16LE(Math.round(mezcla[1][i] * k * 32767), i * 4 + 2); }
const cab = Buffer.alloc(44);
cab.write('RIFF', 0); cab.writeUInt32LE(36 + datos.length, 4); cab.write('WAVE', 8); cab.write('fmt ', 12); cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20); cab.writeUInt16LE(2, 22); cab.writeUInt32LE(SR, 24);
cab.writeUInt32LE(SR * 4, 28); cab.writeUInt16LE(4, 32); cab.writeUInt16LE(16, 34); cab.write('data', 36); cab.writeUInt32LE(datos.length, 40);
fs.writeFileSync(salida, Buffer.concat([cab, datos]));
console.log(`Música: ${salida} (${DUR} s · pico ${(20 * Math.log10(pico * k)).toFixed(1)} dBFS · media ${(20 * Math.log10(rms * k)).toFixed(1)} dBFS)`);
