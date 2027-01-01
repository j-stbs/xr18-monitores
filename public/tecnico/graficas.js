// Gráficas: curva de EQ con el analizador y curvas de gate y compresor.
import { ui } from './estado.js';
import { hz, lin, logm, unlog } from './controles.js';

const { S, clamp } = XR;

function canvasCtx(cv) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}
const FMIN = 20, FMAX = 20000;
const fx = (f, w) => (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * w;
const xf = (x, w) => FMIN * Math.pow(FMAX / FMIN, clamp(x / w));

// Respuesta de un filtro bicuadrático (fórmulas RBJ) en dB.
function biquadDb(type, f0, gain, Q, f) {
  const fs = 48000, w0 = (2 * Math.PI * f0) / fs, w = (2 * Math.PI * f) / fs;
  const A = Math.pow(10, gain / 40), cs = Math.cos(w0), al = Math.sin(w0) / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 0) { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; } // low cut (HP)
  else if (type === 5) { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; } // high cut (LP)
  else if (type === 1 || type === 4) {
    const s = type === 1 ? 1 : -1, sq = 2 * Math.sqrt(A) * al;
    b0 = A * ((A + 1) - s * (A - 1) * cs + sq); b1 = s * 2 * A * ((A - 1) - s * (A + 1) * cs); b2 = A * ((A + 1) - s * (A - 1) * cs - sq);
    a0 = (A + 1) + s * (A - 1) * cs + sq; a1 = -s * 2 * ((A - 1) + s * (A + 1) * cs); a2 = (A + 1) + s * (A - 1) * cs - sq;
  } else { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; } // PEQ / VEQ
  const c1 = Math.cos(w), c2 = Math.cos(2 * w), s1 = Math.sin(w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

export const BAND_COLORS = ['#ff6b6b', '#ffd21f', '#3fd25a', '#33b8ff', '#c77dff', '#ff9f43'];
export const EQ = {
  f: logm(20, 20000), uf: unlog(20, 20000),
  g: lin(-15, 15),
  q: logm(10, 0.3),
};
export const HPF = logm(20, 400);

function eqBands(b, st = S.state, nb = 4) {
  return Array.from({ length: nb }, (_, k) => k + 1).map((n) => ({
    n, type: st[`${b}/eq/${n}/type`] ?? 2,
    f: EQ.f(st[`${b}/eq/${n}/f`] ?? 0.5), g: EQ.g(st[`${b}/eq/${n}/g`] ?? 0.5), q: EQ.q(st[`${b}/eq/${n}/q`] ?? 0.5),
  }));
}
// Respuesta total (EQ + paso alto) en dB a la frecuencia f, para un estado dado.
function responseDb(b, st, f, nb = 4) {
  const eqOn = !!st[b + '/eq/on'];
  let db = eqOn ? eqBands(b, st, nb).reduce((a, k) => a + biquadDb(k.type, k.f, k.g, k.q, f), 0) : 0;
  if (st[b + '/preamp/hpon']) db += biquadDb(0, HPF(st[b + '/preamp/hpf'] ?? 0), 0, 0.707, f);
  return db;
}

// opts: { propuesta: estado con los cambios del asistente (se dibuja encima), sinPuntos,
//         nb: bandas de la EQ (6 en buses y LR), canal: canal del espectro, marcas: [{ f, color, texto }] }
export function drawEq(cv, b, opts = {}) {
  const { g, w, h } = canvasCtx(cv);
  const C = (n) => XR.cssVar(n);
  const yOf = (db) => h / 2 - (db / 18) * (h / 2);
  g.strokeStyle = C('--g-grid'); g.lineWidth = 1; g.font = '10px system-ui'; g.fillStyle = C('--g-label');
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = fx(f, w); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 3, h - 5); }
  for (const d of [-12, -6, 0, 6, 12]) { const y = yOf(d); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillText((d > 0 ? '+' : '') + d, 4, y - 3); }

  // Espectro: el suavizado del servidor si es de este canal; si no, el RTA en bruto.
  const nb = opts.nb || 4;
  const num = opts.canal ?? Number(b.slice(-2));
  const an = S.analisis && S.analisis.canal === num ? S.analisis : null;
  const ocupado = S.acoples.activo && typeof num === 'number'; // el detector de acoples usa el analizador
  if ((ui.analizador || opts.canal) && !ocupado && (an || (!opts.canal && S.rta.length))) {
    const vals = an ? an.espectro : S.rta;
    const top = Math.max(...vals) + 6, range = 60;
    const ys = (db) => clamp((top - db) / range) * h;
    g.beginPath(); g.moveTo(0, h);
    vals.forEach((db, i) => g.lineTo((i / (vals.length - 1)) * w, ys(db)));
    g.lineTo(w, h); g.closePath();
    g.fillStyle = C('--g-spec'); g.fill();
    g.beginPath(); vals.forEach((db, i) => { const x = (i / (vals.length - 1)) * w; i ? g.lineTo(x, ys(db)) : g.moveTo(x, ys(db)); });
    g.strokeStyle = C('--g-spec-line'); g.lineWidth = 1.5; g.stroke();
    // Resonancias detectadas por el servidor
    const marcas = opts.marcas || (an ? an.resonancias.map((r) => ({ f: r.f, color: '#e5484d', texto: hz(r.f) })) : []);
    let lastX = -1e9;
    for (const r of [...marcas].sort((a, b) => a.f - b.f)) {
      const x = fx(r.f, w), i = Math.round((Math.log(r.f / 20) / Math.log(1000)) * (vals.length - 1)), y = Math.max(28, ys(vals[i]) - 8);
      g.fillStyle = r.color; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6, y - 10); g.lineTo(x + 6, y - 10); g.closePath(); g.fill();
      if (x - lastX > 62) { g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText(r.texto, x, y - 14); g.textAlign = 'start'; lastX = x; }
    }
  }

  // Lo que hace cada banda, en su color (de la propuesta, si la hay)
  const bandSt = opts.propuesta || S.state;
  if (bandSt[b + '/eq/on']) for (const k of eqBands(b, bandSt, nb)) {
    const corte = k.type === 0 || k.type === 5;
    if (!corte && Math.abs(k.g) < 0.25) continue;
    const col = BAND_COLORS[k.n - 1];
    g.beginPath(); g.moveTo(0, yOf(0));
    for (let x = 0; x <= w; x += 2) g.lineTo(x, clamp(yOf(biquadDb(k.type, k.f, k.g, k.q, xf(x, w))), 0, h));
    g.lineTo(w, yOf(0)); g.closePath();
    g.globalAlpha = 0.16; g.fillStyle = col; g.fill();
    g.globalAlpha = 0.75; g.strokeStyle = col; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
  }

  // Curva total actual (y la propuesta del asistente, si la hay)
  const eqOn = !!S.state[b + '/eq/on'];
  const curve = (st, color, width, dash) => {
    g.beginPath();
    for (let x = 0; x <= w; x += 2) { const y = clamp(yOf(responseDb(b, st, xf(x, w), nb)), 0, h); x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.setLineDash(dash || []); g.strokeStyle = color; g.lineWidth = width; g.stroke(); g.setLineDash([]);
  };
  curve(S.state, eqOn ? C('--g-curve') : C('--g-label'), 2, opts.propuesta ? [5, 4] : null);
  if (opts.propuesta) curve(opts.propuesta, C('--acc'), 3);
  // Puntos de banda
  const bands = eqBands(b, S.state, nb);
  if (!opts.sinPuntos) for (const k of bands) {
    const x = fx(k.f, w), y = k.type === 0 || k.type === 5 ? yOf(0) : yOf(k.g);
    g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fillStyle = BAND_COLORS[k.n - 1]; g.globalAlpha = eqOn ? 1 : 0.4; g.fill(); g.globalAlpha = 1;
    g.fillStyle = '#111'; g.font = 'bold 12px system-ui'; g.textAlign = 'center'; g.fillText(k.n, x, y + 4); g.textAlign = 'start';
  }
  cv._pts = bands.map((k) => ({ n: k.n, x: fx(k.f, w), y: k.type === 0 || k.type === 5 ? yOf(0) : yOf(k.g), cut: k.type === 0 || k.type === 5 }));
  cv._yToDb = (y) => ((h / 2 - y) / (h / 2)) * 18;
}

// Arrastrar los puntos de la curva de EQ: horizontal = frecuencia, vertical = ganancia.
export function bindEqCanvas(cv, b) {
  let drag = null, toque = { n: 0, t: 0 };
  cv.addEventListener('pointerdown', (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 40;
    for (const p of cv._pts || []) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
    if (!best) return;
    drag = { p: best, id: e.pointerId, x: e.clientX, y: e.clientY, movido: false };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.movido && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.movido = true;
    const r = cv.getBoundingClientRect(), x = clamp(e.clientX - r.left, 0, r.width), y = e.clientY - r.top;
    XR.send(`${b}/eq/${drag.p.n}/f`, clamp(EQ.uf(xf(x, r.width))));
    if (!drag.p.cut) XR.send(`${b}/eq/${drag.p.n}/g`, clamp((clamp(cv._yToDb(y), -15, 15) + 15) / 30));
    drawEq(cv, b);
  });
  const end = () => (drag = null);
  cv.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { p, movido } = drag, t = Date.now();
    drag = null;
    if (movido || p.cut) { toque = { n: 0, t: 0 }; return; }
    if (toque.n === p.n && t - toque.t < 400) { toque = { n: 0, t: 0 }; XR.send(`${b}/eq/${p.n}/g`, 0.5); drawEq(cv, b); } // doble toque en un punto: 0 dB
    else toque = { n: p.n, t };
  });
  cv.addEventListener('pointercancel', end);
}

export const RATIOS = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100];
export function drawTransfer(cv, kind, b, meterIdx) {
  const { g, w, h } = canvasCtx(cv);
  const lo = kind === 'gate' ? -80 : -60;
  const X = (d) => ((d - lo) / -lo) * w, Y = (d) => h - ((d - lo) / -lo) * h;
  g.strokeStyle = XR.cssVar('--g-grid'); g.fillStyle = XR.cssVar('--g-label'); g.font = '10px system-ui';
  for (let d = lo; d <= 0; d += 10) { g.beginPath(); g.moveTo(X(d), 0); g.lineTo(X(d), h); g.moveTo(0, Y(d)); g.lineTo(w, Y(d)); g.stroke(); g.fillText(d, X(d) + 2, h - 3); }
  g.strokeStyle = XR.cssVar('--g-grid'); g.beginPath(); g.moveTo(X(lo), Y(lo)); g.lineTo(X(0), Y(0)); g.stroke();
  const st = (k, d) => S.state[`${b}/${kind}/${k}`] ?? d;
  const isOn = !!st('on', 0);
  let curve;
  if (kind === 'dyn') {
    const thr = lin(-60, 0)(st('thr', 1)), r = RATIOS[st('ratio', 0)] || 2, mg = lin(0, 24)(st('mgain', 0));
    curve = (i) => (i <= thr ? i : thr + (i - thr) / r) + mg;
  } else {
    const thr = lin(-80, 0)(st('thr', 0)), range = lin(3, 60)(st('range', 1)), mode = st('mode', 3);
    const r = [2, 3, 4][mode];
    curve = mode === 3 ? (i) => (i < thr ? i - range : i)
      : mode === 4 ? (i) => (i > thr ? i - range : i)
      : (i) => (i < thr ? Math.max(thr + (i - thr) * r, i - range) : i);
  }
  g.beginPath();
  for (let x = 0; x <= w; x += 2) { const i = lo + (x / w) * -lo; const y = Y(isOn ? curve(i) : i); x ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.strokeStyle = isOn ? (kind === 'dyn' ? XR.cssVar('--acc') : '#1fae63') : XR.cssVar('--g-label'); g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
  const lvl = XR.meterDb(meterIdx);
  if (lvl > lo) { const o = isOn ? curve(lvl) : lvl; g.beginPath(); g.arc(X(lvl), Y(clamp(o, lo, 0)), 6, 0, Math.PI * 2); g.fillStyle = XR.cssVar('--g-curve'); g.fill(); }
}
