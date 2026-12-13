'use strict';
// Analizador del servidor: espectro suavizado, detector de resonancias y asistente de punto de partida.
// Trabaja sobre una rejilla logarítmica común (N bandas de 20 Hz a 20 kHz), venga el audio
// del RTA de la XR18 (100 bandas) o del USB (FFT propia, ver usb.js).

const N = 120; // ~1/12 de octava
const FREQS = Array.from({ length: N }, (_, i) => 20 * Math.pow(1000, i / (N - 1)));
const idxOf = (f) => Math.round((Math.log(f / 20) / Math.log(1000)) * (N - 1));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round = (v, s = 0.5) => Number((Math.round(v / s) * s).toFixed(2));

// Lleva un espectro (dB) de cualquier rejilla logarítmica 20 Hz–20 kHz a la común.
function toGrid(values) {
  const n = values.length;
  if (n === N) return values.slice();
  const out = new Array(N);
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * (n - 1), a = Math.floor(x), b = Math.min(n - 1, a + 1), t = x - a;
    out[i] = values[a] * (1 - t) + values[b] * t;
  }
  return out;
}

// Media móvil en dB con ventana de ±w bandas.
function smooth(s, w) {
  return s.map((_, i) => {
    let sum = 0, k = 0;
    for (let j = Math.max(0, i - w); j <= Math.min(N - 1, i + w); j++) { sum += s[j]; k++; }
    return sum / k;
  });
}

// Media de potencia de una lista de espectros en dB.
function powerMean(frames) {
  const acc = new Array(N).fill(0);
  for (const f of frames) for (let i = 0; i < N; i++) acc[i] += Math.pow(10, f[i] / 10);
  return acc.map((p) => 10 * Math.log10(p / frames.length + 1e-12));
}

const bandAvg = (s, f1, f2) => { const a = idxOf(f1), b = idxOf(f2); let t = 0; for (let i = a; i <= b; i++) t += s[i]; return t / (b - a + 1); };

// ---------------------------------------------------------------- Resonancias
// Picos que sobresalen de la tendencia (±1/2 octava) de forma estable.
function resonancias(s, { min = 5, fmin = 120, fmax = 12000, max = 3 } = {}) {
  const trend = smooth(s, 6);
  const top = Math.max(...s);
  const ex = s.map((v, i) => v - trend[i]);
  const out = [];
  for (let i = 2; i < N - 2; i++) {
    const f = FREQS[i];
    if (f < fmin || f > fmax || s[i] < top - 40) continue;
    if (ex[i] < min || ex[i] < ex[i - 1] || ex[i] < ex[i + 1]) continue;
    // ancho a media altura -> Q
    let l = i, r = i;
    while (l > 0 && ex[l] > ex[i] / 2) l--;
    while (r < N - 1 && ex[r] > ex[i] / 2) r++;
    const q = clamp(f / Math.max(1, FREQS[r] - FREQS[l]), 1.5, 10);
    out.push({ f: Math.round(f), exceso: round(ex[i], 0.1), q: round(q, 0.1), ganancia: -clamp(round(ex[i] * 0.7), 2, 9) });
  }
  // quedarse con las mayores, separadas al menos 1/3 de octava
  out.sort((a, b) => b.exceso - a.exceso);
  const sel = [];
  for (const r of out) if (sel.every((o) => Math.abs(Math.log2(o.f / r.f)) > 1 / 3)) sel.push(r);
  return sel.slice(0, max).sort((a, b) => a.f - b.f);
}

// ---------------------------------------------------------------- Conversión a valores OSC (0..1) de la XR18
const X = {
  freq: (hz) => clamp(Math.log(hz / 20) / Math.log(1000), 0, 1),
  gain: (db) => clamp((db + 15) / 30, 0, 1),
  q: (q) => clamp(Math.log(q / 10) / Math.log(0.3 / 10), 0, 1),
  hpf: (hz) => clamp(Math.log(hz / 20) / Math.log(20), 0, 1),
  thr: (db) => clamp((db + 60) / 60, 0, 1),
  attack: (ms) => clamp(ms / 120, 0, 1),
  release: (ms) => clamp(Math.log(ms / 5) / Math.log(800), 0, 1),
  knee: (k) => clamp(k / 5, 0, 1),
  mgain: (db) => clamp(db / 24, 0, 1),
};
const RATIOS = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100];
const hz = (v) => (v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz');

// Cambios para cortar una resonancia en una banda de EQ libre (o la más cercana).
function corteResonancia(base, r, state) {
  const bands = [1, 2, 3, 4].map((n) => ({
    n, type: state[`${base}/eq/${n}/type`] ?? 2, g: (state[`${base}/eq/${n}/g`] ?? 0.5) * 30 - 15,
    f: 20 * Math.pow(1000, state[`${base}/eq/${n}/f`] ?? 0.5),
  }));
  const free = bands.filter((b) => (b.type === 2 || b.type === 3) && Math.abs(b.g) < 0.5);
  const pool = free.length ? free : bands.filter((b) => b.n === 2 || b.n === 3);
  const band = pool.sort((a, b) => Math.abs(Math.log(a.f / r.f)) - Math.abs(Math.log(b.f / r.f)))[0];
  const p = `${base}/eq/${band.n}`;
  return [
    { addr: base + '/eq/on', value: 1, label: 'EQ activado', grupo: 'EQ' },
    { addr: p + '/type', value: 2, label: `Banda ${band.n}: paramétrico`, grupo: 'EQ' },
    { addr: p + '/f', value: X.freq(r.f), label: `Banda ${band.n}: ${hz(r.f)}`, grupo: 'EQ' },
    { addr: p + '/g', value: X.gain(r.ganancia), label: `Banda ${band.n}: ${r.ganancia} dB`, grupo: 'EQ' },
    { addr: p + '/q', value: X.q(r.q), label: `Banda ${band.n}: Q ${r.q}`, grupo: 'EQ' },
  ];
}

// ---------------------------------------------------------------- Asistente
const PERFILES = {
  voz: { nombre: 'Voz cantada', hpf: 100, presencia: 3500, ratio: 5, attack: 10, release: 120 },
  coros: { nombre: 'Coros', hpf: 140, presencia: 3000, ratio: 6, attack: 8, release: 100 },
  habla: { nombre: 'Voz hablada', hpf: 120, presencia: 3000, ratio: 4, attack: 15, release: 150 },
};

// ltas: espectro medio de la toma (dB). niveles: nivel del canal (dBFS) muestreado durante la toma.
function asistente(base, perfilId, ltas, niveles, state) {
  const P = PERFILES[perfilId] || PERFILES.voz;
  const lv = niveles.filter((v) => v > -90).sort((a, b) => a - b);
  if (lv.length < 10 || lv[Math.floor(lv.length * 0.5)] < -60) {
    return { error: 'No llegó señal suficiente. Comprueba que se esté cantando/hablando por este canal y vuelve a intentarlo.' };
  }
  const pct = (p) => lv[Math.min(lv.length - 1, Math.floor(lv.length * p))];
  const ref = bandAvg(ltas, 300, 3000); // nivel de referencia de la voz
  const rel = (f1, f2) => bandAvg(ltas, f1, f2) - ref;
  const cambios = [];
  const notas = [];

  // Filtro paso alto
  cambios.push({ addr: base + '/preamp/hpon', value: 1, label: 'Filtro paso alto activado', grupo: 'Filtro' },
    { addr: base + '/preamp/hpf', value: X.hpf(P.hpf), label: `Paso alto a ${P.hpf} Hz`, grupo: 'Filtro' });
  if (rel(40, 90) > -12) notas.push('Mucha energía por debajo de 90 Hz (golpes, ruido de escenario): el paso alto lo limpia.');

  cambios.push({ addr: base + '/eq/on', value: 1, label: 'EQ activado', grupo: 'EQ' });
  const band = (n, type, f, g, q, why) => {
    const p = `${base}/eq/${n}`;
    cambios.push({ addr: p + '/type', value: type, label: `Banda ${n}: ${['Low cut', 'Low shelf', 'paramétrico', 'vintage', 'high shelf', 'High cut'][type]}`, grupo: 'EQ', oculto: true },
      { addr: p + '/f', value: X.freq(f), label: `Banda ${n}: ${hz(f)}`, grupo: 'EQ', oculto: true },
      { addr: p + '/g', value: X.gain(g), label: `Banda ${n}: ${why} ${g > 0 ? '+' : ''}${g} dB en ${hz(f)}`, grupo: 'EQ' },
      { addr: p + '/q', value: X.q(q), label: `Banda ${n}: Q ${q}`, grupo: 'EQ', oculto: true });
  };

  // Banda 1: barro en graves-medios (200–500 Hz)
  const mud = rel(200, 500) - 2;
  if (mud > 1.5) {
    let fi = idxOf(200);
    for (let i = idxOf(200); i <= idxOf(500); i++) if (ltas[i] > ltas[fi]) fi = i;
    band(1, 2, round(FREQS[fi], 10), -clamp(round(mud), 1.5, 6), 1.4, 'quitar barro');
  }

  // Banda 2: la resonancia más marcada entre 500 Hz y 8 kHz
  const res = resonancias(ltas, { fmin: 500, fmax: 8000, max: 1 })[0];
  if (res) band(2, 2, res.f, res.ganancia, res.q, 'resonancia');

  // Banda 3: presencia (inteligibilidad). En una voz típica, 2.5–5 kHz queda ~10 dB por debajo de los medios.
  const pres = -10 - rel(2500, 5000);
  if (pres > 2) band(3, 2, P.presencia, clamp(round(pres - 1), 1, 4), 1, 'presencia');

  // Banda 4: aire. En una voz típica, 8–14 kHz queda ~22 dB por debajo de los medios.
  const air = -22 - rel(8000, 14000);
  if (air > 3) band(4, 4, 10000, clamp(round(air - 2), 1, 4), 0.7, 'aire');
  if (cambios.length === 3) notas.push('El EQ tonal ya está equilibrado: no se proponen cambios de bandas.');

  // Compresor: umbral según la dinámica medida
  const thr = clamp(round(pct(0.6) - 3), -40, -6);
  const r = RATIOS[P.ratio];
  const mg = clamp(round((-thr) * (1 - 1 / r) * 0.35), 0, 9);
  cambios.push(
    { addr: base + '/dyn/on', value: 1, label: 'Compresor activado', grupo: 'Compresor' },
    { addr: base + '/dyn/thr', value: X.thr(thr), label: `Umbral ${thr} dB`, grupo: 'Compresor' },
    { addr: base + '/dyn/ratio', value: P.ratio, label: `Ratio ${r}:1`, grupo: 'Compresor' },
    { addr: base + '/dyn/attack', value: X.attack(P.attack), label: `Ataque ${P.attack} ms`, grupo: 'Compresor' },
    { addr: base + '/dyn/release', value: X.release(P.release), label: `Release ${P.release} ms`, grupo: 'Compresor' },
    { addr: base + '/dyn/knee', value: X.knee(2), label: 'Knee 2', grupo: 'Compresor', oculto: true },
    { addr: base + '/dyn/mgain', value: X.mgain(mg), label: `Ganancia de compensación +${mg} dB`, grupo: 'Compresor' },
  );
  notas.push(`Nivel medido: medio ${round(pct(0.5))} dBFS, picos ${round(pct(0.95))} dBFS.`);
  if (pct(0.95) > -3) notas.push('Los picos rozan 0 dBFS: baja un poco la ganancia de entrada.');
  if (pct(0.5) < -40) notas.push('La señal llega baja: sube la ganancia de entrada antes de comprimir.');

  return { perfil: P.nombre, cambios, notas, resonancias: resonancias(ltas) };
}

module.exports = { N, FREQS, toGrid, smooth, powerMean, resonancias, corteResonancia, asistente, PERFILES };
