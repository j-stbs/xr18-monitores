// Fuentes y niveles de USB y Ultranet (los usan Ruteo, Grabar por USB y el historial).
// Ultranet son 16 salidas digitales: una Midas DN4816-O (16 XLR) o mezcladores P16. Las mezclas siguen siendo las de la consola
// (Mezcla 1-6); aquí solo se elige por qué salida sale cada cosa.
const { S, el } = XR;

export const UNX = XRUltranet;
export const nombreCh = (c) => S.state[`/ch/${String(c).padStart(2, '0')}/config/name`];
export function fuenteUn(v) {
  const f = UNX.FUENTES[v];
  if (!f) return v === undefined ? '—' : String(v);
  if (f.tipo === 'ch') return nombreCh(f.n) ? `${f.txt} · ${nombreCh(f.n)}` : f.txt;
  if (f.tipo === 'bus') return `${f.txt} · ${XR.busName(f.n)}`;
  return f.txt;
}
export const RT = UNX.RUTEO;
const nivelTxt = (v) => (v !== undefined && v > -90 ? Math.round(v) + ' dB' : '—');
export const pintaBarra = (r, v) => {
  const on = v !== undefined && v > -90;
  r.barIn.style.width = (on ? 100 - Math.max(0, Math.min(100, (v + 60) / 60 * 100)) : 100) + '%'; // tapa lo que no suena
  r.txt.textContent = nivelTxt(v);
};
export const barra = () => { const bar = el('div', 'unbar'), barIn = el('i'), txt = el('small', '', '—'); bar.append(barIn); return { bar, barIn, txt }; };
