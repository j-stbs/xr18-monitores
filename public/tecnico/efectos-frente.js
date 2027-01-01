// Frente de un efecto, como el aparato de rack que simula la consola.
import { geqBox, geqEtiqueta } from './piezas.js';

const { S, el, $, pad2 } = XR;

// ---- Frente del efecto: como el aparato de rack que simula la consola.
// Perillas (arrastrar arriba/abajo), botones con LED, medidores de entrada/salida (/meters/3) y una pantalla
// que dibuja lo que hace el efecto: cola de la reverb, ecos del retardo, onda de la modulación…
const FXH = [[], [], [], []]; // historial de niveles por FX (entrada, salida) para la pantalla
let fxAnim = null;
const fxNivel = (f) => {
  const m = S.fxMet || [], o = (f - 1) * 14;
  const v = (i) => (m[o + i] ?? -128);
  return { inL: v(0), inR: v(1), outL: v(12), outR: v(13), ent: Math.max(v(0), v(1)), sal: Math.max(v(12), v(13)), hay: m.length >= o + 14 };
};
XR.on('fxmeters', () => {
  for (let f = 1; f <= 4; f++) {
    const n = fxNivel(f), h = FXH[f - 1];
    h.push([n.ent, n.sal]);
    if (h.length > 90) h.shift();
  }
});
const fxAddr = (f, k) => `/fx/${f}/par/${pad2(k)}`;
// Valor real del primer parámetro cuyo nombre encaja (null si el efecto no lo tiene o aún no llegó).
function fxVal(f, T, re) {
  const i = T.p.findIndex((p) => re.test(p[0]));
  if (i < 0) return null;
  const x = S.state[fxAddr(f, i + 1)];
  if (x === undefined) return null;
  const p = T.p[i], v = XREfectos.valor(p, x);
  return p[6] ? { v, t: XREfectos.OPC[p[6]]?.[v] } : p[4] === 'ms' ? v / 1000 : v;
}
const fraccion = (t) => { const m = String(t || '').match(/^(\d+)(?:\/(\d+))?/); return m ? Number(m[1]) / Number(m[2] || 1) : 1; };

function knob(f, k, p) {
  const a = fxAddr(f, k);
  const w = el('div', 'kn'), dial = el('div', 'knd'), out = el('output');
  dial.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="kt" cx="32" cy="32" r="26" pathLength="100" transform="rotate(135 32 32)"/>'
    + '<circle class="kv" cx="32" cy="32" r="26" pathLength="100" transform="rotate(135 32 32)"/><circle class="kc" cx="32" cy="32" r="19"/>'
    + '<line class="kp" x1="32" y1="31" x2="32" y2="17"/></svg>';
  dial.title = p[0] + ' (arrastra arriba o abajo)';
  w.append(dial, out, el('span', '', p[0]));
  const kv = dial.querySelector('.kv'), kp = dial.querySelector('.kp');
  // Parámetros con cero en medio (dB, panorama): el arco sale del centro.
  const centro = p[5] === 'f' && p[1] < 0 && p[2] > 0 && p[3] >= 0 ? XREfectos.osc(p, 0) : 0;
  const f0 = p[5] === 'f' && p[1] <= 0 && p[2] >= 0 && p[3] >= 0 && (p[4] === 'dB' || centro) ? XREfectos.osc(p, 0) : null;
  if (f0 !== null) dial.title = `${p[0]} (arrastra arriba o abajo; doble toque: ${p[4] === 'dB' ? '0 dB' : 'centro'})`;
  XR.bindDrag(dial, a, { axis: 'y', def: 0.5, pad: -120,
    doble: f0 !== null && XR.alCero(dial, a, { f: f0, pregunta: f0 > 0.6, texto: (x) => XREfectos.texto(p, x) }) });
  XR.watch(a, () => {
    const x = S.state[a];
    const v = x === undefined ? 0 : Math.max(0, Math.min(1, x));
    const ini = Math.min(v, centro), len = Math.abs(v - centro);
    kv.setAttribute('stroke-dasharray', `0 ${(75 * ini).toFixed(2)} ${(75 * len).toFixed(2)} 100`);
    kp.setAttribute('transform', `rotate(${-135 + 270 * v} 32 32)`);
    out.textContent = XREfectos.texto(p, x);
  });
  return w;
}
function boton(f, k, p) {
  const a = fxAddr(f, k);
  const b = el('button', 'kbtn');
  b.type = 'button';
  b.append(el('i'), el('span', '', p[0]));
  b.onclick = () => XR.send(a, S.state[a] ? 0 : 1);
  XR.watch(a, () => b.classList.toggle('on', !!S.state[a]));
  return b;
}
function selector(f, k, p) {
  const a = fxAddr(f, k);
  const o = p[6] ? XREfectos.OPC[p[6]] : Array.from({ length: p[2] - p[1] + 1 }, (_, i) => String(p[1] + i));
  const w = el('div', 'ksel');
  if (o.length <= 4) {
    const seg = el('div', 'kseg');
    const bs = o.map((t, i) => { const b = el('button', '', t); b.type = 'button'; b.onclick = () => XR.send(a, i); seg.append(b); return b; });
    XR.watch(a, () => bs.forEach((b, i) => b.classList.toggle('on', S.state[a] === i)));
    w.append(seg);
  } else {
    const sel = el('select');
    o.forEach((t, i) => { const op = el('option', '', t); op.value = i; sel.append(op); });
    sel.onchange = () => XR.send(a, Number(sel.value));
    XR.watch(a, () => { if (S.state[a] === undefined) sel.selectedIndex = -1; else sel.value = S.state[a]; });
    w.append(sel);
  }
  w.append(el('span', '', p[0]));
  return w;
}
const mando = (f, k, p) => (p[5] === 'i' ? (p[6] === 'onoff' ? boton(f, k, p) : selector(f, k, p)) : knob(f, k, p));
// Efectos dobles: dos bloques (A y B, o 1 y 2) y lo común aparte.
function gruposFx(T) {
  const todos = T.p.map((_, i) => i);
  if (!/^(Dual|M\/S)/.test(T.n)) return [{ t: '', ks: todos }];
  if (!T.g) {
    const suf = T.p.map((p) => (p[0].match(/ ([AB12])$/) || [])[1]);
    if (suf.filter(Boolean).length >= 2) {
      const g = { A: [], B: [], C: [] };
      suf.forEach((s, i) => g[s === 'A' || s === '1' ? 'A' : s === 'B' || s === '2' ? 'B' : 'C'].push(i));
      const num = suf.includes('1');
      return [['A', num ? 'Voz 1' : 'Lado A'], ['B', num ? 'Voz 2' : 'Lado B'], ['C', 'Común']].filter(([k]) => g[k].length).map(([k, t]) => ({ t, ks: g[k] }));
    }
  }
  const m = Math.ceil(T.p.length / 2);
  return [{ t: T.n.startsWith('M/S') ? 'Medio (M)' : 'Lado A', ks: todos.slice(0, m) }, { t: T.n.startsWith('M/S') ? 'Lados (S)' : 'Lado B', ks: todos.slice(m) }];
}

// ---- Pantalla
function lienzo(cv) {
  const r = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  const c = cv.getContext('2d');
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}
const LCD = '#5fe3e8', LCD2 = 'rgba(95,227,232,.35)', LCDG = 'rgba(95,227,232,.08)';
const tSeg = (s) => (s >= 1 ? s.toFixed(s >= 10 ? 0 : 1) + ' s' : Math.round(s * 1000) + ' ms');
function rejilla(c, w, h, pie) {
  c.strokeStyle = LCDG; c.lineWidth = 1;
  for (let i = 1; i < 4; i++) { const y = Math.round((h - 16) * i / 4) + 0.5; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  c.fillStyle = LCD2; c.font = '10px ui-monospace, Menlo, monospace'; c.textBaseline = 'alphabetic';
  if (pie) { c.textAlign = 'left'; c.fillText(pie[0], 6, h - 4); c.textAlign = 'right'; c.fillText(pie[1], w - 6, h - 4); }
}
function rotulo(c, w, txt, act) {
  c.fillStyle = LCD; c.font = '600 12px ui-monospace, Menlo, monospace'; c.textAlign = 'left'; c.textBaseline = 'top';
  c.globalAlpha = 0.85 + 0.15 * act; c.fillText(txt, 8, 7); c.globalAlpha = 1;
}
// Reverb: nivel de la cola en dB, de 0 a −60 dB en el tiempo de decaimiento (RT60), tras el predelay.
function pintaReverb(c, w, h, pre, dec, act, conEcos) {
  const H = h - 18, tmax = Math.max(0.4, pre + dec * 1.15 + (conEcos ? conEcos.span : 0));
  const x = (t) => 6 + (t / tmax) * (w - 12), y = (db) => 24 + ((-db) / 60) * (H - 24);
  rejilla(c, w, h, ['0', tSeg(tmax)]);
  if (conEcos) pintaEcos(c, w, h, conEcos, tmax, act, true);
  const g = c.createLinearGradient(0, y(0), 0, y(-60));
  g.addColorStop(0, `rgba(95,227,232,${0.25 + 0.5 * act})`); g.addColorStop(1, 'rgba(95,227,232,0)');
  c.beginPath(); c.moveTo(x(pre), y(-60)); c.lineTo(x(pre), y(0)); c.lineTo(x(pre + dec), y(-60)); c.closePath();
  c.fillStyle = g; c.fill();
  c.strokeStyle = LCD; c.lineWidth = 2; c.shadowColor = LCD; c.shadowBlur = 6 * act;
  c.beginPath(); c.moveTo(x(0), y(-60)); c.lineTo(x(pre), y(-60)); c.lineTo(x(pre), y(0)); c.lineTo(x(pre + dec), y(-60)); c.lineTo(w - 6, y(-60)); c.stroke();
  c.shadowBlur = 0;
  // Primeras reflexiones: pocas líneas justo tras el predelay.
  c.strokeStyle = LCD2; c.lineWidth = 1.5;
  for (let i = 1; i <= 6; i++) { const t = pre + dec * 0.025 * i * (1 + (i % 2) * 0.4); c.beginPath(); c.moveTo(x(t), y(-60)); c.lineTo(x(t), y(-6 - i * 4)); c.stroke(); }
  if (pre > 0.002) { c.fillStyle = LCD2; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.font = '10px ui-monospace, Menlo, monospace'; c.fillText('pre', x(pre / 2), y(-60) - 2); }
}
// Retardo: cada eco con su nivel; la realimentación hace que se repitan cada vez más bajos.
function pintaEcos(c, w, h, e, tmax, act, suave) {
  const H = h - 18, x = (t) => 6 + (t / tmax) * (w - 12), y = (db) => 24 + ((-db) / 60) * (H - 24);
  if (!suave) rejilla(c, w, h, ['0', tSeg(tmax)]);
  c.lineWidth = suave ? 2 : 3; c.lineCap = 'round';
  for (const tap of e.taps) {
    let db = tap.db;
    for (let n = 1; n <= 24 && tap.t * n <= tmax; n++) {
      if (db < -60) break;
      c.strokeStyle = n === 1 ? LCD : LCD2; c.shadowColor = LCD; c.shadowBlur = n === 1 ? 6 * act : 0;
      c.beginPath(); c.moveTo(x(tap.t * n), y(-60)); c.lineTo(x(tap.t * n), y(db)); c.stroke();
      db += e.fbDb;
      if (!(e.fbDb > -60)) break;
    }
  }
  c.shadowBlur = 0;
  c.fillStyle = LCD; c.beginPath(); c.arc(x(0), y(0), 3, 0, 7); c.fill();
}
function ecosDe(f, T) {
  const t0 = fxVal(f, T, /^Tiempo$/);
  if (!t0) return null;
  const fb = fxVal(f, T, /^Realimentación$/) ?? (((fxVal(f, T, /^Realim\. L$/) || 0) + (fxVal(f, T, /^Realim\. R$/) || 0)) / 2);
  const fbDb = fb > 0 ? 20 * Math.log10(fb / 100) : -999;
  const taps = [];
  const fac = (re) => { const o = fxVal(f, T, re); return o ? fraccion(o.t) : null; };
  if (T.id === 'DLY') { taps.push({ t: t0 * (fac(/^Factor L$/) ?? 1), db: 0 }, { t: t0 * (fac(/^Factor R$/) ?? 1), db: -2 }); }
  else if (T.id === 'MODD') taps.push({ t: t0 * (fac(/^Factor$/) ?? 1), db: 0 });
  else {
    taps.push({ t: t0, db: 0 });
    for (const L of ['A', 'B', 'C']) {
      const fa = fac(new RegExp('^Factor ' + L + '$'));
      if (fa === null) continue;
      const g = fxVal(f, T, new RegExp('^Ganancia ' + L + '$'));
      taps.push({ t: t0 * fa, db: g > 0 ? 20 * Math.log10(g / 100) : -60 });
    }
  }
  const span = Math.min(3, Math.max(...taps.map((x) => x.t)) * (fbDb > -60 ? 4 : 1.3));
  const tiempos = [...new Set(taps.map((x) => tSeg(x.t)))].join(' / ');
  return { taps, fbDb, span, txt: `ECOS ${tiempos}  ·  REALIM. ${Math.round(fb || 0)} %` };
}
// Modulación: la onda del LFO desplazándose a su velocidad (L brillante, R tenue con su desfase).
const ONDA = { TRI: (u) => 1 - 4 * Math.abs(((u + 0.25) % 1) - 0.5), SIN: (u) => Math.sin(2 * Math.PI * u), SAW: (u) => 2 * (u % 1) - 1, 'SAW-': (u) => 1 - 2 * (u % 1), RMP: (u) => 2 * (u % 1) - 1, SQU: (u) => ((u % 1) < 0.5 ? 1 : -1), RND: (u) => Math.sin(2 * Math.PI * u) * Math.cos(5.3 * u) };
function pintaLfo(c, w, h, f, T, t, act) {
  const vel = fxVal(f, T, /^Velocidad$/) || 1, prof = fxVal(f, T, /^Profundidad( L)?$/) ?? 50;
  const fase = fxVal(f, T, /^Fase$/) || 0, ondaO = fxVal(f, T, /^Onda$/);
  const fn = ondaO && ondaO.t ? ONDA[ondaO.t] || ONDA.SIN : ONDA.SIN;
  const H = h - 18, mid = 24 + (H - 24) / 2, amp = ((H - 24) / 2 - 2) * Math.max(0.05, Math.min(1, prof / 100));
  const seg = 2; // segundos visibles
  rejilla(c, w, h, ['−2 s', 'ahora']);
  for (const [off, col, lw] of [[fase / 360, LCD2, 1.5], [0, LCD, 2]]) {
    c.strokeStyle = col; c.lineWidth = lw; c.shadowColor = LCD; c.shadowBlur = col === LCD ? 6 * act : 0;
    c.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const u = (t - seg + (px / w) * seg) * vel + off;
      const yy = mid - amp * fn(((u % 1) + 1) % 1);
      if (px) c.lineTo(px, yy); else c.moveTo(px, yy);
    }
    c.stroke();
  }
  c.shadowBlur = 0;
  return `VEL ${vel.toFixed(2)} Hz  ·  PROF ${Math.round(prof)} %`;
}
function pintaRotor(c, w, h, f, T, dt, act, st) {
  const parado = fxVal(f, T, /^Rotor$/)?.v === 1, rapido = fxVal(f, T, /^Velocidad rotor$/)?.v === 1;
  const obj = parado ? 0 : (rapido ? fxVal(f, T, /^Vel\. rápida$/) : fxVal(f, T, /^Vel\. lenta$/)) || 1;
  st.vel = (st.vel ?? obj) + (obj - (st.vel ?? obj)) * Math.min(1, dt * 1.5); // acelera poco a poco, como el real
  st.ang = ((st.ang || 0) + st.vel * dt * 2 * Math.PI) % (2 * Math.PI);
  const cx = w / 2, cy = (h - 4) / 2 + 8, r = Math.min(w / 4, (h - 30) / 2);
  c.strokeStyle = LCD2; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke();
  c.strokeStyle = LCD; c.lineWidth = 3; c.shadowColor = LCD; c.shadowBlur = 8 * act;
  for (const s of [0, Math.PI]) { c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + r * Math.cos(st.ang + s), cy + r * Math.sin(st.ang + s)); c.stroke(); }
  c.shadowBlur = 0;
  return parado ? 'ROTOR PARADO' : `${rapido ? 'RÁPIDO' : 'LENTO'}  ${st.vel.toFixed(1)} Hz`;
}
// Historial de entrada (relleno tenue) y salida (línea) de los últimos segundos.
function pintaNiveles(c, w, h, f) {
  const hst = FXH[f - 1], H = h - 18;
  const yy = (db) => 24 + ((-Math.max(-60, Math.min(0, db))) / 60) * (H - 24);
  rejilla(c, w, h, ['−7 s', 'ahora']);
  if (hst.length < 2) return;
  const x = (i) => w - 4 - (hst.length - 1 - i) * ((w - 8) / 89);
  c.fillStyle = 'rgba(95,227,232,.16)'; c.beginPath(); c.moveTo(x(0), yy(-60));
  hst.forEach((v, i) => c.lineTo(x(i), yy(v[0]))); c.lineTo(x(hst.length - 1), yy(-60)); c.closePath(); c.fill();
  c.strokeStyle = LCD; c.lineWidth = 2; c.beginPath();
  hst.forEach((v, i) => (i ? c.lineTo(x(i), yy(v[1])) : c.moveTo(x(i), yy(v[1])))); c.stroke();
}

export function frente(f, T, tipo, ins) {
  const rack = el('div', 'rack');
  const oreja = () => { const o = el('div', 'rk-ear'); o.append(el('i'), el('i')); return o; };
  const cuerpo = el('div', 'rk-body');
  const top = el('div', 'rk-top');
  const marca = el('div', 'rk-brand');
  marca.append(el('b', 'rk-slot', 'FX ' + f), el('strong', '', T.n), el('small', '', XREfectos.familia(tipo)));
  const leds = el('div', 'rk-leds');
  const led = (t) => { const d = el('span', 'rk-led'); d.append(el('i'), document.createTextNode(t)); leds.append(d); return d; };
  const ledIn = led('Entrada'), ledOut = led('Salida');
  leds.append(el('span', 'rk-modo', ins.length ? 'Insertado' : 'Envío'));
  top.append(marca, leds);
  const medidor = (lado) => { const m = el('div', 'rk-met ' + lado); const a = el('div', 'rk-bar'), b = el('div', 'rk-bar'); a.append(el('i')); b.append(el('i')); m.append(a, b, el('small', '', lado === 'in' ? 'ENT' : 'SAL')); return m; };
  const mIn = medidor('in'), mOut = medidor('out');
  const mid = el('div', 'rk-mid');
  const geq = XREfectos.ES_GEQ(tipo);
  let cv = null;
  if (geq) {
    const centro = el('div', 'rk-geq');
    const lados = tipo === 27 || tipo === 29 ? [0, 1] : [0];
    for (const l of lados) {
      if (lados.length > 1) centro.append(el('h4', 'sub', l ? 'Lado B' : 'Lado A'));
      centro.append(geqBox(XREfectos.GEQ_BANDAS.map((_, i) => fxAddr(f, l * 32 + i + 1)), XREfectos.GEQ_BANDAS.map(geqEtiqueta)));
    }
    mid.append(mIn, centro, mOut);
  } else {
    cv = el('canvas', 'rk-lcd');
    mid.append(mIn, cv, mOut);
  }
  const mandos = el('div', 'rk-ctl');
  for (const g of gruposFx(T)) {
    const ks = geq ? g.ks.filter((i) => i % 32 === 31) : g.ks;
    if (!ks.length) continue;
    const fila = el('div', 'rk-grp');
    if (g.t) fila.append(el('div', 'rk-gt', g.t));
    const cel = el('div', 'rk-knobs');
    for (const i of ks) cel.append(mando(f, i + 1, T.p[i]));
    fila.append(cel);
    mandos.append(fila);
  }
  cuerpo.append(top, mid, mandos);
  rack.append(oreja(), cuerpo, oreja());

  // Animación: medidores, LEDs y pantalla.
  const barra = (m, l, r) => {
    const [a, b] = m.querySelectorAll('.rk-bar i');
    const pc = (db) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
    a.style.height = 100 - pc(l) + '%'; b.style.height = 100 - pc(r) + '%';
  };
  const st = {};
  let last = performance.now(), t = 0;
  const dinamica = XREfectos.familia(tipo) === 'Dinámica' || /^DES/.test(T.id);
  const paso = (now) => {
    if (!rack.isConnected || !$('chDlg').open) { fxAnim = null; return; }
    const dt = Math.min(0.1, (now - last) / 1000); last = now; t += dt;
    const n = fxNivel(f);
    barra(mIn, n.inL, n.inR); barra(mOut, n.outL, n.outR);
    ledIn.classList.toggle('on', n.ent > -55); ledIn.classList.toggle('clip', n.ent > -1);
    ledOut.classList.toggle('on', n.sal > -55); ledOut.classList.toggle('clip', n.sal > -1);
    if (cv && cv.clientWidth) {
      const act = Math.max(0, Math.min(1, (n.sal + 55) / 45));
      const { c, w, h } = lienzo(cv);
      let txt = '';
      const ecos = ecosDe(f, T), dec = fxVal(f, T, /^Decaimiento$/);
      if (T.id === 'ROTA') txt = pintaRotor(c, w, h, f, T, dt, act, st);
      else if (dec && T.id !== 'MODD') {
        const pre = fxVal(f, T, /^(Predelay|Retardo reverb)$/) || 0;
        pintaReverb(c, w, h, pre, dec, act, ecos && tipo >= 21 ? ecos : null);
        txt = `PRE ${tSeg(pre)}  ·  DECAY ${tSeg(dec)}`;
      } else if (ecos) {
        const tmax = Math.max(0.3, ecos.span);
        pintaEcos(c, w, h, ecos, tmax, act, false);
        txt = ecos.txt;
      } else if (fxVal(f, T, /^Velocidad$/) !== null) txt = pintaLfo(c, w, h, f, T, t, act);
      else if (/^PIT/.test(T.id)) {
        pintaNiveles(c, w, h, f);
        const s1 = fxVal(f, T, /^Semitonos( 1)?$/), s2 = fxVal(f, T, /^Semitonos 2$/), c1 = fxVal(f, T, /^Cents( 1)?$/);
        const fmt = (s) => (s > 0 ? '+' : s < 0 ? '−' : '±') + Math.abs(Math.round(s ?? 0));
        c.fillStyle = LCD; c.font = '700 26px ui-monospace, Menlo, monospace'; c.textAlign = 'right'; c.textBaseline = 'top';
        c.fillText(fmt(s1) + (s2 !== null ? ' / ' + fmt(s2) : '') + ' st', w - 10, 6);
        txt = c1 !== null ? `CENTS ${Math.round(c1)}` : '';
      } else {
        pintaNiveles(c, w, h, f);
        txt = dinamica && n.ent > -55 ? `SALIDA − ENTRADA ${(n.sal - n.ent).toFixed(1)} dB` : dinamica ? 'SIN SEÑAL' : 'ENTRADA Y SALIDA';
      }
      rotulo(c, w, txt, act);
      if (!n.hay) { c.fillStyle = LCD2; c.textAlign = 'right'; c.textBaseline = 'top'; c.font = '10px ui-monospace, Menlo, monospace'; c.fillText('esperando medidores…', w - 8, 26); }
    }
    fxAnim = requestAnimationFrame(paso);
  };
  if (fxAnim) cancelAnimationFrame(fxAnim);
  fxAnim = requestAnimationFrame(paso);
  return rack;
}
