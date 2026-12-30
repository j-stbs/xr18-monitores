// Prepara las pistas de la demo de la portada (docs/audio/*.m4a) a partir de las pistas originales.
//   Canción: «Free Music and Free Beer», de Admiral Bob con SackJo22. Licencia CC BY 3.0. https://ccmixter.org/files/admiralbob77/38104
//   Uso (Mac): node herramientas/pistas-demo.mjs <carpeta con vocals, rhythm_guitar, piano, organ, bass y drums .mp3> [salida]
// Recorta 8 compases de la segunda estrofa (32 pulsos), los pasa a mono, iguala niveles y añade una claqueta.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const [ent, sal = fileURLToPath(new URL('../docs/audio/', import.meta.url))] = process.argv.slice(2);
if (!ent) { console.error('Falta la carpeta con las pistas originales.'); process.exit(1); }
const SR = 44100, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pistas-')); fs.mkdirSync(sal, { recursive: true });
// La canción va a 125 pulsos por minuto exactos. El corte empieza en «Just hop up on the table and sing along» y acaba tras «note for note».
const PULSOS = Array.from({ length: 33 }, (_, k) => 49.9242 + k * 0.48);
const ANTES = 0.03, BORDE = 0.25, CRUCE = 0.02; // BORDE: vuelta de más a cada lado, para que el retardo del códec no se note al repetir
const I0 = Math.round((PULSOS[0] - ANTES) * SR), N = Math.round((PULSOS[32] - PULSOS[0]) * SR);
// Tercer dato: segundos antes del final en que ya entra lo que sonaba antes del principio (el «Just» de «Just hop up», en vez de la frase siguiente).
const PISTAS = { voz: [['vocals'], 0.11, 0.24], guitarra: [['rhythm_guitar'], 0.085], teclas: [['piano', 'organ'], 0.09], bajo: [['bass'], 0.13], bateria: [['drums'], 0.12] };

function lee(f) {
  const w = path.join(tmp, 'a.wav'); execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEI16@${SR}`, '-c', '1', path.join(ent, f + '.mp3'), w]);
  const b = fs.readFileSync(w); let o = 12; while (b.toString('latin1', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4);
  const m = new Float64Array(b.readUInt32LE(o + 4) / 2); for (let i = 0; i < m.length; i++) m[i] = b.readInt16LE(o + 8 + i * 2) / 32768;
  return m;
}
function escribe(id, x) {
  const e = Math.round(BORDE * SR), n = N + 2 * e, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[(i - e + N) % N])) * 32767), 44 + i * 2);
  const w = path.join(tmp, id + '.wav'); fs.writeFileSync(w, b);
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', id === 'claqueta' ? '32000' : '64000', '-q', '127', '-s', '0', w, path.join(sal, id + '.m4a')]);
}
for (const [id, [fs_, obj, previo = 0]] of Object.entries(PISTAS)) {
  const x = new Float64Array(N), c = Math.round(CRUCE * SR), F = N - Math.round(previo * SR);
  for (const f of fs_) { const a = lee(f); for (let i = 0; i < N; i++) { const k = i < F - c ? 0 : Math.min(1, (i - F + c) / c); x[i] += a[I0 + i] * Math.cos(k * Math.PI / 2) + (k ? a[I0 + i - N] * Math.sin(k * Math.PI / 2) : 0); } }
  let e = 0, m = 0; for (const v of x) { e += v * v; m = Math.max(m, Math.abs(v)); }
  const g = Math.min(obj / Math.sqrt(e / N), 1.6 / m); // los picos que pasen de 0,7 se redondean
  for (let i = 0; i < N; i++) { const v = x[i] * g, s = Math.abs(v); x[i] = s < 0.7 ? v : Math.sign(v) * (0.7 + 0.2 * Math.tanh((s - 0.7) / 0.2)); }
  escribe(id, x); console.log(id, 'media', (20 * Math.log10(g * Math.sqrt(e / N))).toFixed(1), 'dB · pico original', (20 * Math.log10(g * m)).toFixed(1), 'dB');
}
const cl = new Float64Array(N);
for (let k = 0; k < 32; k++) { const i0 = Math.round((PULSOS[k] - PULSOS[0] + ANTES) * SR); for (let i = 0; i < SR * 0.05; i++) cl[(i0 + i) % N] += Math.sin(2 * Math.PI * (k % 4 ? 1100 : 1650) * i / SR) * Math.exp(-i / SR * 95) * 0.8; }
escribe('claqueta', cl);
fs.rmSync(tmp, { recursive: true }); console.log('Bucle de', (N / SR).toFixed(4), 's, desde', BORDE, 's');
