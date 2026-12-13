'use strict';
// Fuente de audio USB (opcional): el Mac conectado por USB a la XR18.
// Usa ffmpeg (brew install ffmpeg) para leer el canal elegido y calcula el espectro con una FFT propia.
// Se activa con "audioUSB": { "activo": true, "dispositivo": "XR18" } en config.json.

const { spawn, spawnSync } = require('child_process');
const { N, FREQS } = require('./analizador');

const SIZE = 8192, RATE = 48000;

// FFT radix-2 in situ (re, im: Float64Array de tamaño potencia de 2).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const HANN = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SIZE - 1)));
// Límites de cada banda de la rejilla común, en bins de la FFT.
const EDGES = FREQS.map((f, i) => {
  const lo = i ? Math.sqrt(FREQS[i - 1] * f) : f / 1.03, hi = i < N - 1 ? Math.sqrt(FREQS[i + 1] * f) : f * 1.03;
  return [Math.max(1, Math.floor((lo / RATE) * SIZE)), Math.max(1, Math.ceil((hi / RATE) * SIZE))];
});

// Espectro (dBFS por banda) de un bloque de SIZE muestras.
function spectrum(samples) {
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  for (let i = 0; i < SIZE; i++) re[i] = samples[i] * HANN[i];
  fft(re, im);
  const norm = 32 / (3 * SIZE * SIZE); // ventana Hann (lóbulo de 1,5 bins): seno a 0 dBFS = 0 dB
  const out = EDGES.map(([a, b]) => {
    let p = 0;
    for (let k = a; k <= b; k++) p += (re[k] * re[k] + im[k] * im[k]) * norm;
    return 10 * Math.log10(p + 1e-12);
  });
  // Frecuencia exacta del pico más fuerte cerca de f (±1/12 de octava), con interpolación parabólica
  // sobre los bins de la FFT: precisión de fracciones de Hz. La usa el detector de acoples.
  out.fino = (f) => {
    const lo = Math.max(1, Math.floor((f / 1.06) * SIZE / RATE)), hi = Math.min(SIZE / 2 - 2, Math.ceil((f * 1.06) * SIZE / RATE));
    const P = (k) => Math.log(re[k] * re[k] + im[k] * im[k] + 1e-20);
    let best = lo;
    for (let k = lo; k <= hi; k++) if (P(k) > P(best)) best = k;
    const a = P(best - 1), b = P(best), c = P(best + 1), den = a - 2 * b + c;
    const d = den < 0 ? (0.5 * (a - c)) / den : 0;
    return ((best + d) * RATE) / SIZE;
  };
  return out;
}

const hasFfmpeg = () => { try { return spawnSync('ffmpeg', ['-version']).status === 0; } catch { return false; } };

// Lanza ffmpeg para el canal (1-18) y llama onFrame(espectro) ~12 veces por segundo.
function start(cfg, canal, onFrame) {
  const dev = cfg.dispositivo || 'XR18';
  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'avfoundation', '-i', `:${dev}`,
    '-af', `pan=mono|c0=c${canal - 1}`, '-ar', String(RATE), '-f', 'f32le', '-'];
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = Buffer.alloc(0);
  const hop = 4096 * 4; // 50 % de solape
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= SIZE * 4) {
      const s = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + SIZE * 4));
      onFrame(spectrum(s));
      buf = buf.subarray(hop);
    }
  });
  p.stderr.on('data', (d) => console.error('USB/ffmpeg:', String(d).trim()));
  p.on('exit', (code) => code && console.error(`USB/ffmpeg terminó (código ${code}). ¿Está la XR18 conectada por USB?`));
  return () => p.kill();
}

module.exports = { fft, spectrum, SIZE, RATE, hasFfmpeg, start };
