'use strict';
// Detector de acoples al estilo de un "feedback destroyer".
// Un acople es un tono puro: un pico muy estrecho, muy por encima de lo que lo rodea, que se
// sostiene (o crece) en el tiempo. El detector sigue esos picos trama a trama, calcula su
// frecuencia con precisión (interpolación parabólica; con audio USB, sobre la FFT completa)
// y decide dónde poner una muesca estrecha en la EQ de destino.

const ESCENAS = {
  // Sin música: se sube el volumen poco a poco hasta que aparece el acople.
  prueba: { nombre: 'Prueba de sonido', prom: 10, ms: 600, ratio: 0.8, sube: 3, estable: 3 },
  // Con música: más exigente para no confundir notas largas con acoples.
  vivo: { nombre: 'En vivo', prom: 15, ms: 1000, ratio: 0.9, sube: 4, estable: 1.5 },
};

const freqOf = (i, n) => 20 * Math.pow(1000, i / (n - 1));
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const std = (a) => { const m = avg(a); return Math.sqrt(avg(a.map((v) => (v - m) ** 2))); };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const r1 = (v) => Math.round(v * 10) / 10;
// Zumbido de la red eléctrica: primeros múltiplos de 50/60 Hz (100, 120, 200, 240 Hz…). Es estable como un acople,
// pero no crece; cerca de esas frecuencias solo se acepta un pico que esté subiendo.
const esZumbido = (f) => f < 260 && [50, 60].some((m) => { const n = Math.round(f / m); return n >= 1 && n <= 4 && Math.abs(Math.log2(f / (n * m))) < 0.1; });

class Detector {
  constructor(escena = 'prueba') {
    this.c = ESCENAS[escena] || ESCENAS.prueba;
    this.tracks = [];
    this.pausas = []; // { f, hasta }: zonas que no se vigilan (recién cortadas o ignoradas)
  }

  // spec: dB por banda, rejilla logarítmica 20 Hz–20 kHz de cualquier tamaño.
  // fino(f): devuelve la frecuencia exacta cerca de f (solo con audio USB). Devuelve los acoples confirmados ahora.
  push(spec, t = Date.now(), fino = null) {
    const n = spec.length, c = this.c, top = Math.max(...spec);
    const w = Math.max(4, Math.round(n / 16)); // vecindario de ±~0,6 octavas
    const picos = [];
    for (let i = 3; i < n - 3; i++) {
      const f = freqOf(i, n);
      if (f < 60 || f > 16000) continue;
      const v = spec[i];
      if (v < top - 30 || v < spec[i - 1] || v < spec[i + 1]) continue;
      const vec = [];
      for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) if (Math.abs(j - i) > 2) vec.push(spec[j]);
      const prom = v - median(vec);
      // Estrecho: a ±3 bandas (~1/3 de octava) ya tiene que haber caído mucho.
      const lados = Math.max(spec[i - 3], spec[i + 3]);
      if (prom < c.prom || v - lados < c.prom * 0.6) continue;
      const a = spec[i - 1], b = v, cc = spec[i + 1], den = a - 2 * b + cc;
      const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
      picos.push({ x: i + d, f: freqOf(i + d, n), v, prom });
    }
    for (const p of picos) {
      let tr = this.tracks.find((k) => Math.abs(k.x - p.x) <= 1.5);
      if (!tr) { tr = { x: p.x, ini: t, hits: 0, frames: 0, niveles: [], fs: [], avisado: false }; this.tracks.push(tr); }
      tr.hit = true; tr.x = p.x; tr.ult = t; tr.prom = p.prom;
      tr.niveles.push(p.v); tr.fs.push(p.f);
      if (tr.niveles.length > 80) { tr.niveles.shift(); tr.fs.shift(); }
    }
    for (const tr of this.tracks) { tr.frames++; if (tr.hit) tr.hits++; tr.hit = false; }
    this.tracks = this.tracks.filter((tr) => t - tr.ult < 350);
    this.pausas = this.pausas.filter((p) => p.hasta > t);

    const out = [];
    for (const tr of this.tracks) {
      if (tr.avisado || t - tr.ini < c.ms || tr.hits / tr.frames < c.ratio) continue;
      const nv = tr.niveles, k = Math.max(1, Math.floor(nv.length / 4));
      const sube = avg(nv.slice(-k)) - avg(nv.slice(0, k));
      const half = tr.fs.slice(-Math.ceil(tr.fs.length / 2));
      let f = Math.exp(avg(half.map(Math.log)));
      if (esZumbido(f) ? sube < c.sube : !(sube >= c.sube || std(nv) <= c.estable)) continue;
      if (fino) f = fino(f) || f;
      if (this.pausas.some((p) => Math.abs(Math.log2(p.f / f)) < 1 / 6)) continue;
      tr.avisado = true;
      out.push({ f: r1(f), nivel: r1(Math.max(...nv)), prominencia: r1(tr.prom), sube: r1(sube) });
    }
    return out;
  }

  // Deja de vigilar la zona de f durante ms (tras cortar, para que la muesca haga efecto).
  pausa(f, ms, t = Date.now()) {
    this.pausas.push({ f, hasta: t + ms });
    this.tracks = this.tracks.filter((tr) => Math.abs(Math.log2(tr.fs[tr.fs.length - 1] / f)) >= 1 / 6);
  }
}

// ---------------------------------------------------------------- Muescas en la EQ de destino
// La XR18 ajusta la frecuencia en 201 pasos logarítmicos (~1/20 de octava), la ganancia en
// pasos de 0,25 dB, y su Q más estrecho es 10.
const FPASOS = 200;
const vFreq = (f) => Math.round(Math.min(1, Math.max(0, Math.log(f / 20) / Math.log(1000))) * FPASOS) / FPASOS;
const fDe = (v) => 20 * Math.pow(1000, v);
const vGain = (db) => Math.round(((db + 15) / 30) * 120) / 120;

function bandas(base, nb, state) {
  return Array.from({ length: nb }, (_, k) => {
    const n = k + 1;
    return {
      n, type: state[`${base}/eq/${n}/type`] ?? 2,
      g: (state[`${base}/eq/${n}/g`] ?? 0.5) * 30 - 15,
      v: state[`${base}/eq/${n}/f`] ?? 0.5,
      q: 10 * Math.pow(0.03, state[`${base}/eq/${n}/q`] ?? 0.5),
    };
  });
}

// Bandas libres: no son corte (low/high cut) y su ganancia está a 0 dB.
const libre = (b) => b.type !== 0 && b.type !== 5 && Math.abs(b.g) < 0.3;
const contarLibres = (base, nb, state) => bandas(base, nb, state).filter(libre).length;

// Decide la muesca para un acople en f. propias: bandas que puso el detector en este destino.
// Si ya hay una muesca propia muy cerca, la profundiza; si no, usa una banda libre (primero las centrales).
function muesca(base, nb, f, state, propias, { inicial = -6, paso = 3, max = -12 } = {}) {
  const bs = bandas(base, nb, state);
  const vf = vFreq(f);
  const cerca = bs.find((b) => propias.includes(b.n) && (b.type === 2 || b.type === 3) && b.g < -0.2
    && Math.abs(Math.log2(fDe(b.v) / fDe(vf))) < 1 / 12);
  let band, g, estado, v = vf;
  if (cerca) {
    if (cerca.g <= max + 0.1) return { estado: 'limite', banda: cerca.n, f: fDe(cerca.v), g: cerca.g, cambios: [] };
    band = cerca.n; v = cerca.v; g = Math.max(max, cerca.g - paso); estado = 'profundizada';
  } else {
    const orden = [...Array.from({ length: nb - 2 }, (_, k) => k + 2), 1, nb];
    const l = orden.map((n) => bs[n - 1]).find(libre);
    if (!l) return { estado: 'sin-bandas', cambios: [] };
    band = l.n; g = inicial; estado = 'cortada';
  }
  const p = `${base}/eq/${band}`;
  return {
    estado, banda: band, f: fDe(v), g: Math.round(g * 4) / 4, q: 10,
    cambios: [
      { addr: base + '/eq/on', value: 1 },
      { addr: p + '/type', value: 2 },
      { addr: p + '/f', value: v },
      { addr: p + '/g', value: vGain(g) },
      { addr: p + '/q', value: 0 }, // 0 = Q 10, la más estrecha
    ],
  };
}

module.exports = { ESCENAS, Detector, esZumbido, muesca, bandas, contarLibres, vFreq, fDe };
