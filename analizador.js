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
  gthr: (db) => clamp((db + 80) / 80, 0, 1),
  range: (db) => clamp((db - 3) / 57, 0, 1),
  hold: (ms) => clamp(Math.log(ms / 0.02) / Math.log(2000 / 0.02), 0, 1),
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

// ---------------------------------------------------------------- Sala (reverberación vista desde el micrófono)
// Con el espectro fotograma a fotograma (la XR18 manda ~9 por segundo) se mira, en cada octava:
//  · claridad: diferencia entre la voz (percentil 90) y lo que queda entre palabras (percentil 10). Donde la
//    sala (o la PA, o el ruido) rellena las pausas, la claridad baja: es la idea del índice STI.
//  · caída: lo rápido que baja el nivel al acabar cada sílaba (dB/s). En una sala viva baja despacio:
//    T ≈ 60 / caída es una reverberación aproximada. Si el analizador suaviza mucho, no se puede medir.
const OCTAVAS = [125, 250, 500, 1000, 2000, 4000, 8000];
const pctl = (arr, p) => { const v = [...arr].sort((a, b) => a - b); return v[clamp(Math.floor(v.length * p), 0, v.length - 1)]; };
const mediana = (arr) => pctl(arr, 0.5);
function serieBanda(frames, fc) {
  const a = idxOf(fc / Math.SQRT2), b = Math.min(N - 1, idxOf(fc * Math.SQRT2));
  return frames.map((f) => { let p = 0; for (let i = a; i <= b; i++) p += Math.pow(10, f[i] / 10); return 10 * Math.log10(p + 1e-12); });
}
function pendiente(pts) { // mínimos cuadrados, dB por ms
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; }
  return sxx ? sxy / sxx : 0;
}
// Caídas tras los picos: desde el fotograma siguiente al pico (ya sin el sonido directo), mientras siga bajando.
function caidas(L, t, piso) {
  const out = [], alto = pctl(L, 0.7);
  for (let i = 1; i < L.length - 3; i++) {
    if (!(L[i] >= L[i - 1] && L[i] > L[i + 1] && L[i] >= alto)) continue;
    let j = i + 1;
    const pts = [[t[j], L[j]]];
    while (j + 1 < L.length && L[j + 1] < L[j] + 0.5 && t[j + 1] - t[i] <= 650 && L[j + 1] > piso + 3) { j++; pts.push([t[j], L[j]]); }
    if (pts.length >= 2 && pts.at(-1)[0] - pts[0][0] >= 90 && pts[0][1] - pts.at(-1)[1] >= 3) {
      const s = pendiente(pts);
      if (s < 0) out.push(-s * 1000);
    }
    i = j;
  }
  return out;
}
function sala(frames, tiempos) {
  if (!frames?.length || frames.length < 40 || tiempos?.length !== frames.length) return null;
  const saltos = []; // bajadas de un fotograma al siguiente, en dB/s: dicen lo rápido que puede caer el analizador
  const bandas = OCTAVAS.map((fc) => {
    const L = serieBanda(frames, fc);
    const piso = pctl(L, 0.1), voz = pctl(L, 0.9);
    const c = caidas(L, tiempos, piso);
    for (let i = 1; i < L.length; i++) if (L[i] < L[i - 1] && tiempos[i] > tiempos[i - 1]) saltos.push((L[i - 1] - L[i]) / (tiempos[i] - tiempos[i - 1]) * 1000);
    const caida = c.length >= 3 ? mediana(c) : null;
    return { f: fc, claridad: round(voz - piso), caida: caida && Math.round(caida), rt: caida ? clamp(round(60 / caida, 0.1), 0.2, 4) : null };
  });
  // Si ni las bajadas más rápidas pasan de 60 dB/s, el analizador está suavizando: no se puede medir la sala.
  const fiable = saltos.length >= 20 && pctl(saltos, 0.95) >= 60;
  const de = (fs, k) => { const v = bandas.filter((b) => fs.includes(b.f) && b[k] != null).map((b) => b[k]); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  const claridad = de([500, 1000, 2000], 'claridad');
  const graves = de([250, 500], 'claridad'), agudos = de([2000, 4000], 'claridad');
  const rt = fiable ? de([500, 1000, 2000], 'rt') : null;
  const rtGraves = fiable ? de([250, 500], 'rt') : null;
  // Con un analizador lento la claridad también sale baja (rellena las pausas): entonces no se clasifica.
  const estado = !fiable ? 'desconocida' : (rt != null && rt >= 1.0) || (rtGraves != null && rtGraves >= 1.0) || claridad < 15 ? 'reverberante' : (rt != null && rt >= 0.6) || claridad < 22 ? 'media' : 'seca';
  return { bandas, fiable, velocidad: Math.round(pctl(saltos, 0.95) || 0), claridad: round(claridad), emborrona: round(Math.max(0, agudos - graves)), rt: rt && round(rt, 0.1), rtGraves: rtGraves && round(rtGraves, 0.1), estado };
}

// ---------------------------------------------------------------- Asistente
const PERFILES = {
  voz: { nombre: 'Voz cantada', hpf: 100, presencia: 3500, ratio: 5, attack: 10, release: 120 },
  coros: { nombre: 'Coros', hpf: 140, presencia: 3000, ratio: 6, attack: 8, release: 100 },
  habla: { nombre: 'Voz hablada', hpf: 120, presencia: 3000, ratio: 4, attack: 15, release: 150 },
  // Instrumentos (micrófono cercano o caja de inyección). ref: banda de referencia (el «cuerpo» del instrumento);
  // en cada banda, «obj» es dónde suele quedar esa zona respecto a ref en un instrumento equilibrado (dB).
  //  corte: si la zona pasa de obj, se corta en su pico · realce: si se queda corta, se realza en f
  //  forma: siempre se propone, alrededor de g · res: la resonancia más marcada de la zona · agudos: estante de agudos (realce si falta, corte si sobra)
  // comp: umbral por picos (golpes) o por nivel medio; gate: puerta para probar (desmarcada).
  // Bombo con pegada: curva marcada desde el principio (golpe grave, hueco en la caja y click). «forma» siempre se propone:
  // parte de g y se corrige con lo medido (obj), sin salirse de min–max.
  bombo: { nombre: 'Bombo', inst: true, hpf: 35, ref: [40, 120], bandas: [
    { n: 1, tipo: 'forma', rango: [48, 80], obj: 5, g: 6, min: 4, max: 8, q: 1.4, por: 'golpe grave' },
    { n: 2, tipo: 'forma', rango: [280, 500], obj: -12, g: -10, min: -12, max: -8, q: 1.2, por: 'quitar caja' },
    { n: 3, tipo: 'forma', f: 4000, rango: [2500, 5500], obj: -22, g: 8, min: 6, max: 10, q: 1.1, por: 'click de la maza' },
    { n: 4, tipo: 'res', rango: [600, 2000] }],
    comp: { ratio: 5, attack: 30, release: 80, picos: true, bajo: 11 }, gate: { rango: 30, attack: 1, hold: 60, release: 140 },
    nota: 'Curva marcada a propósito: es un punto de partida con pegada. Escúchala con el bajo y toda la banda; si es demasiado, usa el perfil «Bombo suave».' },
  'bombo-suave': { nombre: 'Bombo suave', inst: true, hpf: 30, ref: [40, 120], bandas: [
    { n: 1, tipo: 'corte', rango: [250, 500], obj: -12, q: 1.4, max: 6, por: 'quitar caja' },
    { n: 2, tipo: 'res', rango: [120, 1000] },
    { n: 3, tipo: 'realce', f: 3500, rango: [2500, 5000], obj: -22, q: 1.2, max: 5, por: 'ataque (click)' }],
    comp: { ratio: 4, attack: 25, release: 100, picos: true }, gate: { rango: 20, attack: 1, hold: 60, release: 150 } },
  caja: { nombre: 'Caja', inst: true, hpf: 80, ref: [150, 400], bandas: [
    { n: 1, tipo: 'realce', f: 200, rango: [150, 250], obj: 0, q: 1.4, max: 3, por: 'cuerpo' },
    { n: 2, tipo: 'res', rango: [400, 1500] },
    { n: 3, tipo: 'realce', f: 4500, rango: [3000, 6000], obj: -12, q: 1, max: 4, por: 'chasquido' }],
    comp: { ratio: 4, attack: 10, release: 80, picos: true }, gate: { rango: 12, attack: 1, hold: 40, release: 100 } },
  toms: { nombre: 'Tom', inst: true, hpf: 60, ref: [80, 250], bandas: [
    { n: 1, tipo: 'corte', rango: [300, 700], obj: -8, q: 1.4, max: 6, por: 'quitar caja' },
    { n: 2, tipo: 'res', rango: [700, 3000] },
    { n: 3, tipo: 'realce', f: 4000, rango: [3000, 5000], obj: -18, q: 1.2, max: 4, por: 'ataque' }],
    comp: { ratio: 3, attack: 15, release: 120, picos: true }, gate: { rango: 20, attack: 1, hold: 80, release: 250 } },
  overheads: { nombre: 'Overheads / platos', inst: true, hpf: 180, ref: [1000, 8000], bandas: [
    { n: 1, tipo: 'corte', rango: [250, 600], obj: 0, q: 1.2, max: 5, por: 'quitar barro' },
    { n: 2, tipo: 'res', rango: [1500, 6000] },
    { n: 4, tipo: 'agudos', f: 10000, rango: [10000, 14000], obj: -6, max: 3, por: 'brillo de platos' }],
    comp: { ratio: 2, attack: 20, release: 150, picos: true, marcado: false } },
  bajo: { nombre: 'Bajo', inst: true, hpf: 35, ref: [60, 250], bandas: [
    { n: 1, tipo: 'corte', rango: [180, 350], obj: -3, q: 1.4, max: 5, por: 'quitar barro' },
    { n: 2, tipo: 'res', rango: [350, 2500] },
    { n: 3, tipo: 'realce', f: 900, rango: [700, 1200], obj: -12, q: 1.2, max: 4, por: 'definición de las notas' }],
    comp: { ratio: 4, attack: 20, release: 150 } },
  guitarra: { nombre: 'Guitarra eléctrica', inst: true, hpf: 90, ref: [300, 3000], bandas: [
    { n: 1, tipo: 'corte', rango: [150, 350], obj: -2, q: 1.4, max: 5, por: 'quitar barro' },
    { n: 2, tipo: 'res', rango: [1500, 5000] },
    { n: 4, tipo: 'agudos', f: 8000, rango: [6000, 10000], obj: -18, max: 3, por: 'chisporroteo' }],
    comp: { ratio: 2, attack: 20, release: 120, marcado: false } },
  acustica: { nombre: 'Guitarra acústica', inst: true, hpf: 90, ref: [300, 3000], bandas: [
    { n: 1, tipo: 'corte', rango: [100, 250], obj: 2, q: 1.6, max: 6, por: 'quitar retumbe (y acoples graves)' },
    { n: 2, tipo: 'res', rango: [700, 2500] },
    { n: 4, tipo: 'agudos', f: 10000, rango: [8000, 12000], obj: -16, max: 3, por: 'brillo de las cuerdas' }],
    comp: { ratio: 3, attack: 10, release: 100 } },
  teclado: { nombre: 'Teclado / piano', inst: true, hpf: 40, ref: [200, 2000], bandas: [
    { n: 1, tipo: 'corte', rango: [250, 450], obj: 2, q: 1.2, max: 4, por: 'quitar barro' },
    { n: 2, tipo: 'res', rango: [500, 5000] },
    { n: 3, tipo: 'realce', f: 3000, rango: [2000, 5000], obj: -10, q: 1, max: 3, por: 'presencia' }],
    comp: { ratio: 2, attack: 20, release: 150, marcado: false } },
  viento: { nombre: 'Viento (saxo, trompeta, flauta)', inst: true, hpf: 120, ref: [500, 3000], bandas: [
    { n: 1, tipo: 'corte', rango: [150, 350], obj: -6, q: 1.4, max: 5, por: 'quitar barro' },
    { n: 2, tipo: 'res', rango: [500, 1500] },
    { n: 3, tipo: 'realce', f: 3000, rango: [2000, 4000], obj: -6, q: 1, max: 3, por: 'presencia' },
    { n: 4, tipo: 'agudos', f: 10000, rango: [8000, 12000], obj: -18, max: 3, por: 'aire' }],
    comp: { ratio: 3, attack: 15, release: 120 } },
};

// ltas: espectro medio de la toma (dB). niveles: nivel del canal (dBFS) muestreado durante la toma.
// toma: { frames, tiempos } espectros fotograma a fotograma, para analizar la sala.
function asistente(base, perfilId, ltas, niveles, state, toma = {}) {
  const P = PERFILES[perfilId] || PERFILES.voz;
  if (P.inst) return asistenteInstrumento(base, P, ltas, niveles);
  const habla = perfilId === 'habla';
  const R = sala(toma.frames, toma.tiempos);
  const viva = R?.estado === 'reverberante', media = R?.estado === 'media';
  const lv = niveles.filter((v) => v > -90).sort((a, b) => a - b);
  if (lv.length < 10 || lv[Math.floor(lv.length * 0.5)] < -60) {
    return { error: 'No llegó señal suficiente. Comprueba que se esté cantando/hablando por este canal y vuelve a intentarlo.' };
  }
  const pct = (p) => lv[Math.min(lv.length - 1, Math.floor(lv.length * p))];
  const ref = bandAvg(ltas, 300, 3000); // nivel de referencia de la voz
  const rel = (f1, f2) => bandAvg(ltas, f1, f2) - ref;
  const cambios = [];
  const notas = [];
  if (R?.fiable) {
    const txt = { seca: 'seca', media: 'con algo de reverberación', reverberante: 'muy reverberante' }[R.estado];
    notas.push(`Sala ${txt}: claridad ${R.claridad} dB entre voz y pausas${R.rt ? `, reverberación aprox. ${R.rt} s` : ''}${R.emborrona >= 4 ? `; los graves-medios pierden ${R.emborrona} dB de claridad frente a los agudos` : ''}.`);
  } else if (R && habla) notas.push('Se usa un ajuste estándar para voz hablada.');

  // Filtro paso alto. En voz hablada, según la fundamental de quien habla (el pico de 80–300 Hz) y la sala:
  // por debajo de la voz solo hay golpes, ruido y la cola grave de la sala.
  let hpf = P.hpf;
  if (habla) {
    // Dónde empieza la voz: la frecuencia más baja que llega a 6 dB del máximo de 80–400 Hz.
    let pico = -Infinity;
    for (let i = idxOf(80); i <= idxOf(400); i++) pico = Math.max(pico, ltas[i]);
    let fi = idxOf(60);
    while (fi < idxOf(400) && ltas[fi] < pico - 6) fi++;
    const f0 = FREQS[fi];
    // Cerca del inicio de la voz: los golpes de aire de la P y la B (plosivas) quedan por debajo y se cortan.
    hpf = Math.min(200, round(clamp(f0 * 0.9, 100, 170), 5) + (viva ? 20 : media ? 10 : 0));
    notas.push(`La voz empieza hacia ${Math.round(f0)} Hz. Paso alto a ${hpf} Hz para quitar los golpes de aire de la P y la B${viva || media ? ', algo más alto por la sala' : ''}. Si aún se oyen, súbelo de 10 en 10 Hz o usa un antipop.`);
  }
  cambios.push({ addr: base + '/preamp/hpon', value: 1, label: 'Filtro paso alto activado', grupo: 'Filtro' },
    { addr: base + '/preamp/hpf', value: X.hpf(hpf), label: `Paso alto a ${hpf} Hz`, grupo: 'Filtro' });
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
  // En voz hablada se suma lo que la sala emborrona los graves-medios (la cola de la sala vive ahí).
  const sala1 = habla && R ? Math.min(3, Math.max(0, R.emborrona - 4) * 0.4) + (viva ? 1 : 0) : 0;
  const mud = rel(200, 500) - 2 + sala1;
  if (mud > 1.5) {
    let fi = idxOf(200);
    for (let i = idxOf(200); i <= idxOf(500); i++) if (ltas[i] > ltas[fi]) fi = i;
    band(1, 2, round(FREQS[fi], 10), -clamp(round(mud), 1.5, 6), habla ? 1.2 : 1.4, sala1 >= 1 ? 'barro y sala' : 'quitar barro');
  }

  // Banda 2: la resonancia más marcada entre 500 Hz y 8 kHz
  const res = resonancias(ltas, { fmin: 500, fmax: habla ? 5000 : 8000, max: 1 })[0];
  if (res) band(2, 2, res.f, res.ganancia, res.q, 'resonancia');

  // Banda 3: presencia (inteligibilidad). En una voz típica, 2.5–5 kHz queda ~10 dB por debajo de los medios.
  // En voz hablada importa más la inteligibilidad (consonantes, 2–4 kHz): objetivo algo más brillante,
  // y más aún en una sala viva, donde la cola tapa las consonantes.
  if (habla) {
    const objetivo = viva ? -6 : media ? -7 : -8;
    const pres = objetivo - rel(2000, 4000);
    if (pres > 1.5) band(3, 2, P.presencia, clamp(round(pres), 1, viva ? 5 : 4), 1.2, 'inteligibilidad');
  } else {
    const pres = -10 - rel(2500, 5000);
    if (pres > 2) band(3, 2, P.presencia, clamp(round(pres - 1), 1, 4), 1, 'presencia');
  }

  // Banda 4. Voz hablada: sibilancia (5–9 kHz) antes que aire; en sala viva, nada de aire (realza las eses que rebotan).
  if (habla) {
    const sib = rel(5000, 9000) + 16;
    if (sib > 3) {
      let fi = idxOf(5000);
      for (let i = idxOf(5000); i <= idxOf(9000); i++) if (ltas[i] > ltas[fi]) fi = i;
      band(4, 2, round(FREQS[fi], 100), -clamp(round(sib - 1), 2, 5), 2, 'sibilancia');
    } else if (!viva) {
      const air = -24 - rel(8000, 14000);
      if (air > 3) band(4, 4, 10000, clamp(round(air - 2), 1, 2), 0.7, 'aire');
    }
  } else {
    // Banda 4: aire. En una voz típica, 8–14 kHz queda ~22 dB por debajo de los medios.
    const air = -22 - rel(8000, 14000);
    if (air > 3) band(4, 4, 10000, clamp(round(air - 2), 1, 4), 0.7, 'aire');
  }
  if (cambios.length === 3) notas.push('El EQ tonal ya está equilibrado: no se proponen cambios de bandas.');

  // Compresor: umbral según la dinámica medida
  // En voz hablada y sala viva se comprime menos: la compensación sube también la sala entre palabras.
  const ratioIdx = habla && viva ? 4 : P.ratio;
  const thr = clamp(round(habla ? pct(0.7) - 2 : pct(0.6) - 3), -40, -6);
  const r = RATIOS[ratioIdx];
  const mg = clamp(round((-thr) * (1 - 1 / r) * (habla ? (viva ? 0.2 : 0.3) : 0.35)), 0, habla ? 6 : 9);
  cambios.push(
    { addr: base + '/dyn/on', value: 1, label: 'Compresor activado', grupo: 'Compresor' },
    { addr: base + '/dyn/thr', value: X.thr(thr), label: `Umbral ${thr} dB`, grupo: 'Compresor' },
    { addr: base + '/dyn/ratio', value: ratioIdx, label: `Ratio ${r}:1`, grupo: 'Compresor' },
    { addr: base + '/dyn/attack', value: X.attack(P.attack), label: `Ataque ${P.attack} ms`, grupo: 'Compresor' },
    { addr: base + '/dyn/release', value: X.release(habla && viva ? 200 : P.release), label: `Release ${habla && viva ? 200 : P.release} ms`, grupo: 'Compresor' },
    { addr: base + '/dyn/knee', value: X.knee(2), label: 'Knee 2', grupo: 'Compresor', oculto: true },
    { addr: base + '/dyn/mgain', value: X.mgain(mg), label: `Ganancia de compensación +${mg} dB`, grupo: 'Compresor' },
  );
  // Voz hablada: un expansor suave baja la sala y el ruido entre palabras. Se propone desmarcado.
  // Solo si las caídas se pudieron medir: con medidores lentos las pausas parecen llenas.
  if (habla && R?.fiable) {
    const todo = niveles.filter((v) => v > -120).sort((a, b) => a - b);
    const q = (p) => todo[Math.min(todo.length - 1, Math.floor(todo.length * p))];
    const pausas = q(0.15), voz = q(0.8), hueco = voz - pausas;
    if (hueco < 6) {
      notas.push('Entre palabras el micrófono capta casi tanto (sala, PA, monitores) como la voz: acerca el micrófono o baja lo que le llega; ningún ajuste lo arregla del todo.');
    } else if (hueco < 22 || viva) {
      const gthr = round(pausas + hueco * 0.4), rango = viva ? 10 : 6;
      cambios.push(
        { addr: base + '/gate/on', value: 1, label: `Expansor suave: −${rango} dB entre palabras (umbral ${gthr} dB)`, grupo: 'Expansor', marcado: false },
        { addr: base + '/gate/mode', value: 0, label: 'Expansor 1:2', grupo: 'Expansor', oculto: true },
        { addr: base + '/gate/thr', value: X.gthr(gthr), label: '', grupo: 'Expansor', oculto: true },
        { addr: base + '/gate/range', value: X.range(rango), label: '', grupo: 'Expansor', oculto: true },
        { addr: base + '/gate/attack', value: X.attack(2), label: '', grupo: 'Expansor', oculto: true },
        { addr: base + '/gate/hold', value: X.hold(60), label: '', grupo: 'Expansor', oculto: true },
        { addr: base + '/gate/release', value: X.release(300), label: '', grupo: 'Expansor', oculto: true },
      );
      notas.push(`Entre palabras queda ${round(hueco)} dB por debajo de la voz. El expansor (desmarcado) lo baja otros ${rango} dB; si corta finales de palabra, baja su umbral.`);
    }
  }
  notas.push(`Nivel medido: medio ${round(pct(0.5))} dBFS, picos ${round(pct(0.95))} dBFS.`);
  if (pct(0.95) > -3) notas.push('Los picos rozan 0 dBFS: baja un poco la ganancia de entrada.');
  // Por los picos y no por la media: con pausas (voz hablada) la media cae aunque la ganancia esté bien.
  // −30: 12 dB por debajo del objetivo más prudente del asistente de ganancia (pico −18).
  if (pct(0.95) < -30) notas.push('La señal llega baja: sube la ganancia de entrada antes de comprimir.');

  return { perfil: P.nombre, cambios, notas, resonancias: resonancias(ltas), sala: R };
}

// Instrumentos: paso alto fijo, 3-4 bandas según PERFILES (pasos pequeños: es un punto de partida), compresor y,
// en la batería, una puerta para probar.
function asistenteInstrumento(base, P, ltas, niveles) {
  const lv = niveles.filter((v) => v > -90).sort((a, b) => a - b);
  // Los golpes (batería) dejan silencio entre medias: basta con que haya picos claros.
  if (lv.length < 10 || (P.comp?.picos ? lv[Math.floor(lv.length * 0.95)] : lv[Math.floor(lv.length * 0.5)]) < -55) {
    return { error: 'No llegó señal suficiente. Comprueba que esté sonando el instrumento por este canal y vuelve a intentarlo.' };
  }
  const pct = (p) => lv[Math.min(lv.length - 1, Math.floor(lv.length * p))];
  const ref = bandAvg(ltas, P.ref[0], P.ref[1]);
  const rel = (f1, f2) => bandAvg(ltas, f1, f2) - ref;
  const picoEn = (f1, f2) => { let fi = idxOf(f1); for (let i = idxOf(f1); i <= idxOf(f2); i++) if (ltas[i] > ltas[fi]) fi = i; return FREQS[fi]; };
  const cambios = [], notas = [];
  cambios.push({ addr: base + '/preamp/hpon', value: 1, label: 'Filtro paso alto activado', grupo: 'Filtro' },
    { addr: base + '/preamp/hpf', value: X.hpf(P.hpf), label: `Paso alto a ${P.hpf} Hz`, grupo: 'Filtro' });
  if (P.hpf <= 40) notas.push(`Paso alto bajo (${P.hpf} Hz): solo quita lo que no se oye y ensucia; el cuerpo del ${P.nombre.split(' ')[0].toLowerCase()} queda intacto.`);
  cambios.push({ addr: base + '/eq/on', value: 1, label: 'EQ activado', grupo: 'EQ' });
  const band = (n, type, f, g, q, why) => {
    const p = `${base}/eq/${n}`;
    cambios.push({ addr: p + '/type', value: type, label: `Banda ${n}: ${['Low cut', 'Low shelf', 'paramétrico', 'vintage', 'high shelf', 'High cut'][type]}`, grupo: 'EQ', oculto: true },
      { addr: p + '/f', value: X.freq(f), label: `Banda ${n}: ${hz(f)}`, grupo: 'EQ', oculto: true },
      { addr: p + '/g', value: X.gain(g), label: `Banda ${n}: ${why} ${g > 0 ? '+' : ''}${g} dB en ${hz(f)}`, grupo: 'EQ' },
      { addr: p + '/q', value: X.q(q), label: `Banda ${n}: Q ${q}`, grupo: 'EQ', oculto: true });
  };
  for (const B of P.bandas) {
    const [f1, f2] = B.rango;
    if (B.tipo === 'forma') {
      const g = clamp(round(B.g + clamp((B.obj - rel(f1, f2)) * 0.5, -4, 4)), B.min, B.max);
      band(B.n, 2, B.f || round(picoEn(f1, f2), f1 < 100 ? 1 : 10), g, B.q, B.por);
    } else if (B.tipo === 'corte') {
      const exceso = rel(f1, f2) - B.obj;
      if (exceso > 1.5) band(B.n, 2, round(picoEn(f1, f2), 10), -clamp(round(exceso), 1.5, B.max), B.q, B.por);
    } else if (B.tipo === 'realce') {
      const falta = B.obj - rel(f1, f2);
      if (falta > 2) band(B.n, 2, B.f, clamp(round(falta - 1), 1, B.max), B.q, B.por);
    } else if (B.tipo === 'res') {
      const r = resonancias(ltas, { fmin: f1, fmax: f2, max: 1 })[0];
      if (r) band(B.n, 2, r.f, r.ganancia, r.q, 'resonancia');
    } else if (B.tipo === 'agudos') {
      const d = B.obj - rel(f1, f2);
      if (d > 3) band(B.n, 4, B.f, clamp(round(d - 2), 1, B.max), 0.7, B.por);
      else if (d < -4) band(B.n, 4, B.f, -clamp(round(-d - 2), 1, B.max), 0.7, B.por.startsWith('chisp') ? 'quitar chisporroteo' : 'suavizar agudos');
    }
  }
  if (cambios.length === 3) notas.push('El EQ tonal ya está equilibrado: no se proponen cambios de bandas.');
  if (P.nota) notas.push(P.nota);

  // Compresor. Golpes: umbral bajo los picos para controlarlos, con ataque lento para que pase el golpe.
  if (P.comp) {
    const C = P.comp;
    const thr = clamp(round(C.picos ? pct(0.97) - (C.bajo || 8) : pct(0.7) - 3), -40, -6);
    const ri = RATIOS.indexOf(C.ratio), r = C.ratio; // en PERFILES va la relación (4 = 4:1); la consola usa el índice
    const mg = clamp(round((-thr) * (1 - 1 / r) * 0.3), 0, 8);
    const m = C.marcado;
    cambios.push(
      { addr: base + '/dyn/on', value: 1, label: 'Compresor activado' + (m === false ? ' (opcional)' : ''), grupo: 'Compresor', marcado: m },
      { addr: base + '/dyn/thr', value: X.thr(thr), label: `Umbral ${thr} dB`, grupo: 'Compresor', marcado: m },
      { addr: base + '/dyn/ratio', value: ri, label: `Ratio ${r}:1`, grupo: 'Compresor', marcado: m },
      { addr: base + '/dyn/attack', value: X.attack(C.attack), label: `Ataque ${C.attack} ms${C.picos ? ' (deja pasar el golpe)' : ''}`, grupo: 'Compresor', marcado: m },
      { addr: base + '/dyn/release', value: X.release(C.release), label: `Release ${C.release} ms`, grupo: 'Compresor', marcado: m },
      { addr: base + '/dyn/knee', value: X.knee(2), label: 'Knee 2', grupo: 'Compresor', oculto: true },
      { addr: base + '/dyn/mgain', value: X.mgain(mg), label: `Ganancia de compensación +${mg} dB`, grupo: 'Compresor', marcado: m },
    );
    if (m === false) notas.push('El compresor llega desmarcado: en este instrumento suele bastar con poco o nada. Márcalo si los cambios de volumen molestan.');
  }
  // Puerta (batería): corta el sangrado de los demás tambores entre golpes. Desmarcada: hay que probarla.
  if (P.gate) {
    const piso = pct(0.15), golpe = pct(0.97), hueco = golpe - piso;
    if (hueco >= 15) {
      const G = P.gate, gthr = round(piso + hueco * 0.45);
      cambios.push(
        { addr: base + '/gate/on', value: 1, label: `Puerta: −${G.rango} dB entre golpes (umbral ${gthr} dB)`, grupo: 'Puerta', marcado: false },
        { addr: base + '/gate/mode', value: 3, label: 'Modo puerta', grupo: 'Puerta', oculto: true },
        { addr: base + '/gate/thr', value: X.gthr(gthr), label: '', grupo: 'Puerta', oculto: true },
        { addr: base + '/gate/range', value: X.range(G.rango), label: '', grupo: 'Puerta', oculto: true },
        { addr: base + '/gate/attack', value: X.attack(G.attack), label: '', grupo: 'Puerta', oculto: true },
        { addr: base + '/gate/hold', value: X.hold(G.hold), label: '', grupo: 'Puerta', oculto: true },
        { addr: base + '/gate/release', value: X.release(G.release), label: '', grupo: 'Puerta', oculto: true },
      );
      notas.push(`Entre golpes el micrófono queda ${round(hueco)} dB por debajo: la puerta (desmarcada) baja el sangrado de los demás tambores. Si se comen golpes suaves, baja su umbral.`);
    } else notas.push('Entre golpes llega casi tanto sangrado como golpe: no se propone puerta (cortaría golpes). Acerca o reorienta el micrófono.');
  }
  notas.push(P.comp?.picos ? `Nivel medido: golpes ${round(pct(0.95))} dBFS, entre golpes ${round(pct(0.15))} dBFS.` : `Nivel medido: medio ${round(pct(0.5))} dBFS, picos ${round(pct(0.95))} dBFS.`);
  if (pct(0.95) > -3) notas.push('Los picos rozan 0 dBFS: baja un poco la ganancia de entrada.');
  if (pct(0.95) < -30) notas.push('La señal llega baja: sube la ganancia de entrada.');
  return { perfil: P.nombre, cambios, notas, resonancias: resonancias(ltas), sala: null };
}

module.exports = { N, FREQS, toGrid, smooth, powerMean, resonancias, corteResonancia, asistente, sala, PERFILES };
