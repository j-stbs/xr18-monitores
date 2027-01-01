// Controles de un parámetro de la consola: barra, botón y lista; conversiones de 0..1 a su unidad.
const { S, el } = XR;

export const lin = (a, b) => (f) => a + (b - a) * f;
export const logm = (a, b) => (f) => a * Math.pow(b / a, f);
export const unlog = (a, b) => (v) => Math.log(v / a) / Math.log(b / a);
export const hz = (v) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz');
export const ms = (v) => (v >= 100 ? Math.round(v) : v.toFixed(v < 10 ? 1 : 0)) + ' ms';
export const dbf = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';

// Dónde están los 0 dB de un control (null si no tiene). Se pregunta antes si llegar ahí puede subir el volumen de golpe;
// las ganancias que se quedan neutras a 0 dB (EQ, ajuste de USB, compensación) van directas.
function ceroDe(toV, fmt) {
  if (!/ dB$/.test(fmt(toV(1)))) return null;
  const a = toV(0), b = toV(1), texto = (f) => fmt(toV(f));
  if (a === 0 && b === 1) return { f: XR.UNIDAD, pregunta: true, texto }; // ley del fader
  if (a > 0 || b < 0) return null;
  const f = -a / (b - a);
  return { f, pregunta: f !== 0 && Math.abs(f - 0.5) > 0.001, texto };
}
export function param(label, addr, toV, fmt, def = 0, cero = ceroDe(toV, fmt)) {
  const row = el('div', 'prm');
  const hs = el('div', 'hs'), hf = el('div', 'hf'), hc = el('div', 'hc'), out = el('output');
  hs.append(hf, hc);
  row.append(el('span', '', label), hs, out);
  XR.bindDrag(hs, addr, { axis: 'x', def, pad: 0, doble: cero && XR.alCero(hs, addr, cero) });
  if (cero) hs.title = cero.centro ? 'Panorama (doble toque: centro)' : 'Desliza para mover · doble toque: 0 dB';
  XR.watch(addr, () => {
    const f = S.state[addr] ?? def;
    hf.style.width = f * 100 + '%';
    hc.style.left = f * 100 + '%';
    out.textContent = fmt(toV(f));
  });
  return row;
}
export function toggle(label, addr, cls = '') {
  const b = el('button', 'tg ' + cls, label);
  b.type = 'button';
  b.onclick = () => XR.send(addr, S.state[addr] ? 0 : 1);
  XR.watch(addr, () => b.classList.toggle('on', !!S.state[addr]));
  return b;
}
export function choice(label, addr, options) {
  const row = el('label', 'sel-row');
  const sel = el('select');
  options.forEach((t, i) => { const o = el('option', '', t); o.value = i; sel.append(o); });
  sel.onchange = () => XR.send(addr, Number(sel.value));
  // Si el valor aún no ha llegado de la consola, en blanco (antes mostraba la primera opción).
  XR.watch(addr, () => { if (S.state[addr] === undefined) sel.selectedIndex = -1; else sel.value = S.state[addr]; });
  row.append(el('span', '', label), sel);
  return row;
}
export const box = (...kids) => { const d = el('div', 'prms'); d.append(...kids); return d; };
export const rowOf = (...kids) => { const d = el('div', 'row'); d.append(...kids); return d; };

// Desactiva un control si la consola no ha dicho cuánto vale (versión de firmware sin ese ajuste).
export const siResponde = (nodo, addr) => { XR.watch(addr, () => { const no = S.state[addr] === undefined; nodo.classList.toggle('sinresp', no); if ('disabled' in nodo) nodo.disabled = no; }); return nodo; };

export function closeBtn(dlg) { const c = el('button', '', 'Cerrar'); c.type = 'button'; c.onclick = () => dlg.close(); const r = rowOf(c); r.classList.add('end'); return r; }
