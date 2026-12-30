#!/usr/bin/env node
// Repara los chasquidos de una grabación USB. Hay dos tipos:
//   · trozos viejos: unos ms con audio de hace un anillo del controlador (250 ms). Se rellenan prediciendo la onda
//     desde los dos lados.
//   · silencios intercalados (8 muestras a cero en todos los canales a la vez): el audio sigue justo donde estaba, así
//     que se quitan. La grabación queda un poco más corta (unos segundos por hora), igual en todas las pistas.
//   npm run reparar -- grabaciones/20261229-220216
// Crea «<carpeta> reparada»; la original no se toca.
'use strict';
const fs = require('fs');
const path = require('path');

const dir = path.resolve(process.argv[2] || '');
const archivos = process.argv[2] && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).sort() : [];
if (!archivos.length) { console.error('Indica la carpeta de una grabación. Ejemplo: npm run reparar -- grabaciones/20261229-220216'); process.exit(1); }
const salida = dir + ' reparada';
if (fs.existsSync(salida)) { console.error(`Ya existe ${salida}. Bórrala o cámbiale el nombre si quieres repetirlo.`); process.exit(1); }
let ficha = {};
try { ficha = JSON.parse(fs.readFileSync(path.join(dir, 'grabacion.json'), 'utf8')); } catch { /* sin ficha */ }
const FS = ficha.frecuencia || 48000, CAB = 44;
const fd = archivos.map((f) => fs.openSync(path.join(dir, f), 'r'));
const n = Math.min(...fd.map((d) => Math.floor((fs.fstatSync(d).size - CAB) / 3)));

// 1) Dónde hay trozos viejos: iguales en todas las pistas a lo de hace un anillo entero (y no todo a cero).
const anillos = ficha.anillos || [FS / 4], MAX = Math.max(...anillos), PASO = FS * 5;
const trozos = [];
const racha = anillos.map(() => 0), peso = anillos.map(() => 0);
let ceros = 0;
for (let a = 0; a < n; a += PASO) {
  const ini = Math.max(0, a - MAX), fin = Math.min(n, a + PASO), bs = fd.map((d) => { const b = Buffer.alloc((fin - ini) * 3); fs.readSync(d, b, 0, b.length, CAB + ini * 3); return b; });
  if (bs.length > 1) for (let i = a; i < fin; i++) {
    const p = (i - ini) * 3;
    if (bs.every((b) => !(b[p] | b[p + 1] | b[p + 2]))) ceros++; else { if (ceros >= 4 && ceros < FS && ceros < i) trozos.push([i - ceros, ceros, 1]); ceros = 0; }
  }
  anillos.forEach((d, j) => {
    for (let i = a; i < fin; i++) {
      let igual = i >= d, suena = 0;
      if (igual) for (const b of bs) { const p = (i - ini) * 3, q = p - d * 3; if (b[p] !== b[q] || b[p + 1] !== b[q + 1] || b[p + 2] !== b[q + 2]) { igual = false; break; } if (b[p] | b[p + 1] | b[p + 2]) suena++; }
      // Seis muestras iguales, o menos si coinciden muchas pistas con sonido a la vez.
      if (igual && suena) { racha[j]++; if (suena >= 6) peso[j] += suena; } else { if (racha[j] >= 6 || peso[j] >= 12) trozos.push([i - racha[j], racha[j]]); racha[j] = peso[j] = 0; }
    }
  });
}
// Lo que detectó el grabador (veía los 18 canales, aunque se guardaran menos).
for (const [i, l, z] of ficha.trozos || []) if (i + l <= n) trozos.push([i, l, z]);
trozos.sort((a, b) => a[0] - b[0]);
const juntos = []; // [inicio, largo, 1 si es silencio intercalado]
for (const [i, l, z] of trozos) {
  const u = juntos.at(-1);
  if (u && i <= u[0] + u[1] + (z && u[2] ? 0 : 16)) { if (i + l > u[0] + u[1]) u[1] = i + l - u[0]; if (!z) u[2] = 0; } else juntos.push([i, l, z ? 1 : 0]);
}

// 2) Predicción lineal (Burg) a partir de `x`, `m` muestras más allá.
function predecir(x, orden, m) {
  const N = x.length; let f = Float64Array.from(x), g = Float64Array.from(x), a = [1], e = 0;
  for (const v of x) e += v * v;
  if (e / N < 1e-13) return new Float64Array(m);
  for (let p = 1; p <= orden; p++) {
    let num = 0, den = 1e-20;
    for (let i = p; i < N; i++) { num += f[i] * g[i - 1]; den += f[i] ** 2 + g[i - 1] ** 2; }
    const k = -2 * num / den, a2 = [...a, 0]; a = a2.map((v, i) => v + k * a2[p - i]);
    const nf = f.slice(), ng = g.slice();
    for (let i = p; i < N; i++) { nf[i] = f[i] + k * g[i - 1]; ng[i] = g[i - 1] + k * f[i]; }
    f = nf; g = ng;
  }
  const y = new Float64Array(N + m); y.set(x);
  for (let i = N; i < N + m; i++) { let v = 0; for (let j = 1; j <= orden; j++) v -= a[j] * y[i - j]; y[i] = v; }
  return y.subarray(N);
}

// 3) Escribe la copia
const LADO = 3072, ORDEN = 160;
const lee = (d, i, m) => { const b = Buffer.alloc(m * 3); fs.readSync(d, b, 0, b.length, CAB + i * 3); return Float64Array.from({ length: m }, (_, q) => b.readIntLE(q * 3, 3) / 8388608); };
const pcm = (y) => { const b = Buffer.alloc(y.length * 3); y.forEach((v, q) => b.writeIntLE(Math.round(Math.max(-1, Math.min(0.9999998, v)) * 8388608), q * 3, 3)); return b; };
const quitadas = juntos.reduce((a, x) => a + (x[2] ? x[1] : 0), 0), N = n - quitadas;
fs.mkdirSync(salida);
archivos.forEach((f, k) => {
  const d = fd[k], s = fs.openSync(path.join(salida, f), 'w'), cab = Buffer.alloc(CAB);
  fs.readSync(d, cab, 0, CAB, 0);
  cab.writeUInt32LE(36 + N * 3 + (N & 1), 4); cab.writeUInt32LE(N * 3, 40);
  fs.writeSync(s, cab);
  const copia = (i, fin) => { for (; i < fin; i += 1 << 20) { const b = Buffer.alloc((Math.min(fin, i + (1 << 20)) - i) * 3); fs.readSync(d, b, 0, b.length, CAB + i * 3); fs.writeSync(s, b); } };
  let hecho = 0;
  juntos.forEach(([i0, l0, z], t) => {
    const ult = t ? juntos[t - 1][0] + juntos[t - 1][1] : 0, sig = t + 1 < juntos.length ? juntos[t + 1][0] : n;
    if (z) {
      // Quitar: se une lo de antes con lo de después, con un ajuste mínimo si no encaja del todo.
      const fin = i0 + l0, m = Math.min(16, sig - fin);
      copia(hecho, i0);
      const na = Math.min(512, i0 - ult);
      if (na >= 128 && m > 0) { const y = lee(d, fin, m), salto = predecir(lee(d, i0 - na, na), 32, 1)[0] - y[0]; fs.writeSync(s, pcm(y.map((v, q) => v + salto * (1 - q / m)))); hecho = fin + m; } else hecho = fin;
      return;
    }
    const i = Math.max(hecho, i0 - 2), fin = Math.min(n, i0 + l0 + 1), m = fin - i;
    if (m <= 0) return;
    const na = Math.min(LADO, i - ult), nd = Math.min(LADO, sig - fin);
    const u = na >= 64 ? predecir(lee(d, i - na, na), Math.min(ORDEN, na >> 2), m) : null, v = nd >= 64 ? predecir(lee(d, fin, nd).reverse(), Math.min(ORDEN, nd >> 2), m).reverse() : null;
    copia(hecho, i);
    fs.writeSync(s, u || v ? pcm(Float64Array.from({ length: m }, (_, q) => { const w = (1 - Math.cos(Math.PI * (q + 1) / (m + 1))) / 2; return u && v ? u[q] * (1 - w) + v[q] * w : (u || v)[q]; })) : Buffer.alloc(m * 3));
    hecho = fin;
  });
  copia(hecho, n);
  if (N & 1) fs.writeSync(s, Buffer.alloc(1));
  fs.closeSync(s); fs.closeSync(d);
});
const viejos = juntos.filter((x) => !x[2]), res = { trozosRellenados: viejos.length, silenciosQuitados: juntos.length - viejos.length, muestrasQuitadas: quitadas };
const { trozos: _, ...sin } = ficha;
fs.writeFileSync(path.join(salida, 'grabacion.json'), JSON.stringify({ ...sin, segundos: N / FS, reparada: res }, null, 1));
console.log(juntos.length ? `✅ ${archivos.length} pistas reparadas: ${res.trozosRellenados} trozos rellenados y ${res.silenciosQuitados} silencios quitados (${(quitadas / FS * 1000).toFixed(0)} ms).\n   ${salida}` : `No encontré trozos dañados: la copia es igual que la original.\n   ${salida}`);
