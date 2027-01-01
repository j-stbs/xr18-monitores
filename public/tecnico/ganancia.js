// Asistente de ganancia.
import { rowOf } from './controles.js';

const { S, el, $, pad2, clamp } = XR;

// Mide el pico de cada entrada mientras tocan y propone la ganancia para dejar el pico en el objetivo.
const GAIN = { a: -12, b: 60 }; // rango del preamp de la XR18 (dB)
export const gainDb = (f) => GAIN.a + (GAIN.b - GAIN.a) * f;
const gainF = (db) => (db - GAIN.a) / (GAIN.b - GAIN.a);
// solo: número de canal (acceso directo desde la pestaña Entrada): solo ese canal, y empieza a medir.
export function openGanancia(solo = 0) {
  const dlg = $('gainDlg');
  const N = 16;
  let soloVer = solo;
  let picos = new Array(N).fill(-200), midiendo = false, desde = 0, objetivo = -12, timer = null;
  const marcados = new Set();
  const tocados = new Set(); // casillas que el técnico tocó a mano: no las reescribimos
  dlg.innerHTML = '';
  const f = el('div', 'dbody');
  const status = el('p', 'note');
  const go = el('button', 'primary', 'Empezar a medir');
  go.type = 'button';
  const target = el('div', 'seg sm');
  for (const [v, t] of [[-12, 'Pico −12 dB'], [-18, 'Pico −18 dB (más margen)']]) {
    const b = el('button', v === objetivo ? 'sel' : '', t);
    b.type = 'button';
    b.onclick = () => { objetivo = v; [...target.children].forEach((x) => x.classList.toggle('sel', x === b)); paint(); };
    target.append(b);
  }
  const table = el('div', 'gtab');
  const rows = [];
  for (let i = 0; i < N; i++) {
    const s = S.strips[i];
    const r = el('label', 'grow');
    const cb = el('input'); cb.type = 'checkbox';
    cb.onchange = () => { tocados.add(i); cb.checked ? marcados.add(i) : marcados.delete(i); };
    const bar = el('span', 'gbar'), fill = el('i'), pk = el('b');
    bar.append(fill, pk);
    const zone = el('u'); zone.style.left = (42 / 60) * 100 + '%'; zone.style.width = (12 / 60) * 100 + '%'; bar.append(zone);
    const c1 = el('span', 'gname', XR.stripName(s)), c2 = el('span', 'gval'), c3 = el('span', 'gval gcur'), c4 = el('span', 'gprop');
    r.append(cb, c1, bar, c2, c3, c4);
    table.append(r);
    rows.push({ cb, fill, pk, c2, c3, c4, r });
  }
  const verFilas = () => rows.forEach((R, i) => (R.r.style.display = soloVer && i !== soloVer - 1 ? 'none' : ''));
  verFilas();
  const head = el('div', 'grow ghead');
  head.append(el('span'), el('span', '', 'Canal'), el('span', 'gbarh', 'Nivel (pico)'), el('span', 'gval', 'Pico'), el('span', 'gval gcur', 'Ganancia'), el('span', 'gprop', 'Propuesta'));
  const apply = el('button', '', 'Aplicar a los marcados');
  apply.type = 'button';
  const propuesta = (i) => {
    const p = picos[i];
    if (p < -50) return null;
    const cur = gainDb(S.state[`/headamp/${pad2(i + 1)}/gain`] ?? 0.5);
    const nuevo = Math.round(Math.max(GAIN.a, Math.min(GAIN.b, cur + (objetivo - p))) * 2) / 2;
    return { cur, nuevo, delta: nuevo - cur };
  };
  function paint() {
    const now = Date.now();
    for (let i = 0; i < N; i++) {
      const R = rows[i];
      const live = S.meters[i] ?? -200;
      if (midiendo && live > picos[i]) picos[i] = live;
      const pos = (d) => clamp((d + 60) / 60) * 100 + '%';
      R.fill.style.width = pos(live);
      R.fill.className = live > -3 ? 'hot' : live > -12 ? 'warm' : '';
      R.pk.style.left = pos(picos[i]);
      R.pk.hidden = picos[i] < -60;
      const cur = gainDb(S.state[`/headamp/${pad2(i + 1)}/gain`] ?? 0.5);
      R.c2.textContent = picos[i] < -60 ? '—' : picos[i].toFixed(1);
      R.c2.classList.toggle('clip', picos[i] >= -1);
      R.c3.textContent = (cur > 0 ? '+' : '') + cur.toFixed(1);
      const pr = propuesta(i);
      R.c4.textContent = !pr ? (desde ? 'sin señal' : '') : Math.abs(pr.delta) < 1.5 ? 'bien ✓' : `${pr.nuevo > 0 ? '+' : ''}${pr.nuevo.toFixed(1)} (${pr.delta > 0 ? '+' : ''}${pr.delta.toFixed(1)})`;
      R.c4.className = 'gprop ' + (!pr ? 'muted' : Math.abs(pr.delta) < 1.5 ? 'ok' : pr.delta < 0 ? 'down' : 'up');
      // Por defecto se marca lo que tiene señal y se aleja más de 1.5 dB del objetivo (con un solo canal, solo ese).
      if (!tocados.has(i)) { const want = !!pr && Math.abs(pr.delta) >= 1.5 && (!soloVer || i === soloVer - 1); want ? marcados.add(i) : marcados.delete(i); }
      R.cb.checked = marcados.has(i);
      R.cb.disabled = !pr;
      R.r.classList.toggle('off', !pr && !!desde);
    }
    const seg = desde ? Math.round(((midiendo ? now : desde.fin) - desde.t) / 1000) : 0;
    const quien = soloVer ? XR.stripName(S.strips[soloVer - 1]) : '';
    status.textContent = midiendo ? (soloVer ? `Midiendo ${quien}… ${seg} s. Que cante o toque como en la parte más fuerte de una canción; pulsa Parar al terminar.` : `Midiendo… ${seg} s. Que cada músico toque/cante a su volumen más fuerte.`)
      : desde ? `Medido durante ${seg} s. Revisa la propuesta y pulsa Aplicar.` : soloVer ? `Pide que cante o toque fuerte por ${quien} y pulsa Empezar.` : 'Pide a todos que toquen o canten como en el momento más fuerte de una canción y pulsa Empezar.';
    apply.disabled = midiendo || !marcados.size;
  }
  go.onclick = () => {
    if (midiendo) { midiendo = false; desde.fin = Date.now(); go.textContent = 'Volver a medir'; }
    else { picos = new Array(N).fill(-200); tocados.clear(); midiendo = true; desde = { t: Date.now() }; go.textContent = 'Parar'; }
    paint();
  };
  apply.onclick = () => {
    let n = 0;
    for (const i of marcados) { const pr = propuesta(i); if (pr) { XR.send(`/headamp/${pad2(i + 1)}/gain`, gainF(pr.nuevo)); picos[i] += pr.delta; n++; } }
    tocados.clear();
    status.textContent = `Aplicado en ${n} canal${n === 1 ? '' : 'es'}. Puedes volver a medir para comprobar (y deshacerlo desde el Historial).`;
    setTimeout(paint, 300);
  };
  const close = el('button', '', 'Cerrar');
  close.type = 'button';
  close.onclick = () => dlg.close();
  const todos = el('button', '', 'Ver todos los canales');
  todos.type = 'button';
  todos.hidden = !solo;
  todos.onclick = () => { soloVer = 0; todos.hidden = true; titulo.textContent = 'Asistente de ganancia'; tocados.clear(); verFilas(); paint(); };
  const actions = rowOf(go, apply, todos, el('span', 'sp'), close);
  const titulo = el('h2', '', solo ? `Asistente de ganancia · ${XR.stripName(S.strips[solo - 1])}` : 'Asistente de ganancia');
  f.append(titulo, status, target, head, table, actions,
    el('p', 'note', 'Ojo: las mezclas de monitores toman la señal después de la ganancia; al cambiarla también cambian los monitores. Mejor hacerlo en la prueba de sonido, antes de ajustar los monitores.'));
  dlg.append(f);
  dlg.showModal();
  if (solo) go.onclick(); // acceso directo: empieza a medir ya
  paint();
  clearInterval(gainTimer);
  timer = gainTimer = setInterval(() => { if (!dlg.open) { clearInterval(timer); return; } paint(); }, 100);
}
let gainTimer = null;
