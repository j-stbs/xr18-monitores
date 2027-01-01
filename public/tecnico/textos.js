// Nombres y formatos que se repiten en varias pantallas.
const { S } = XR;

export const fxName = (f) => S.state[`/fxsend/${f}/config/name`] || `FX ${f}`;

// DCA de la consola: un fader que sube/baja varios canales a la vez (sin medidor propio).
export const dcaName = (d) => S.state[`/dca/${d}/config/name`] || `DCA ${d}`;
// Grupos de mute: 4 botones siempre a mano en la barra de páginas.
export const muteName = (g) => S.muteNombres[g - 1] || String(g);
export const nombreMute = (g) => (S.muteNombres[g - 1] ? `${g} · ${S.muteNombres[g - 1]}` : `Mute ${g}`);
export const salidaNum = (b) => (b === '/lr' ? 0 : Number(b.slice(5)));
export const salidaNombre = (b) => (b === '/lr' ? 'Main LR' : XR.busName(salidaNum(b)));
export const hzf = (v) => (v >= 1000 ? (v / 1000).toFixed(2) + ' kHz' : Math.round(v) + ' Hz');
export const khz = (f) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + 'k' : String(Math.round(f)));
export const sdb = (d) => (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(1) + ' dB';

export const haceCuanto = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`;
};
export const hora = (t) => new Date(t).toLocaleTimeString(XR.idioma, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const mixLabel = (m) => (m ? `Mezcla ${m} · ${XR.busName(m)}` : 'Eligiendo mezcla');
