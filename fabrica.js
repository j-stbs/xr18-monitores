// Valores de fábrica de un canal de la XR18. X AIR Edit no tiene esta función y Behringer no publica la lista: salen de leer
// una XR18 real (firmware 1.16) con canales que nadie había tocado. La excepción son los grupos de mute, el ajuste de USB y
// la pareja de entrada y retorno USB de cada canal, que son los neutros (ninguno, 0 dB y la suya).
// No se tocan el filtro ni la fuente externa del gate ni el automix: la app no los maneja.
const pad2 = (n) => String(n).padStart(2, '0');

// Por orden de escritura: primero bajan el fader y los envíos (nada suena mientras cambia lo demás) y al final se quita el mute.
const PARTES = {
  mezcla: (c, b) => [[b + '/mix/fader', 0], ...Array.from({ length: 10 }, (_, i) => [`${b}/mix/${pad2(i + 1)}/level`, 0]),
    [b + '/mix/pan', 0.5], ...[1, 3, 5].map((n) => [`${b}/mix/${pad2(n)}/pan`, 0.5])],
  entrada: (c, b) => [[`/headamp/${pad2(c)}/gain`, 12 / 72], [`/headamp/${pad2(c)}/phantom`, 0], [b + '/preamp/invert', 0], [b + '/preamp/rtntrim', 0.5],
    [b + '/config/insrc', c - 1], [b + '/config/rtnsrc', c - 1], [b + '/preamp/rtnsw', 0]], // ganancia 0 dB
  gate: (c, b) => [['on', 0], ['mode', 3], ['thr', 0], ['range', 1], ['attack', 1 / 120], ['hold', 0.88], ['release', 0.79]].map(([k, v]) => [`${b}/gate/${k}`, v]),
  eq: (c, b) => [[b + '/preamp/hpon', 0], [b + '/preamp/hpf', 0], [b + '/eq/on', 1],
    ...[[2, 0.265], [2, 0.465], [2, 0.665], [4, 0.9]].flatMap(([tipo, f], i) => [['type', tipo], ['f', f], ['g', 0.5], ['q', 33 / 71]].map(([k, v]) => [`${b}/eq/${i + 1}/${k}`, v]))],
  dyn: (c, b) => [...[['on', 0], ['mode', 0], ['det', 0], ['env', 1], ['thr', 1], ['ratio', 5], ['knee', 0.2], ['mgain', 0], ['attack', 1 / 12], ['hold', 0.54],
    ['release', 0.51], ['mix', 1], ['auto', 0], ['keysrc', 0], ['filter/on', 0], ['filter/type', 6], ['filter/f', 0.565]].map(([k, v]) => [`${b}/dyn/${k}`, v]),
    [b + '/insert/on', 0], [b + '/insert/sel', 0]],
  grupos: (c, b) => [[b + '/grp/dca', 0], [b + '/grp/mute', 0]],
  nombre: (c, b) => [[b + '/config/name', ''], [b + '/config/color', 0]],
};

function valores(canal, partes = Object.keys(PARTES)) {
  const b = '/ch/' + pad2(canal), l = Object.keys(PARTES).filter((p) => partes.includes(p)).flatMap((p) => PARTES[p](canal, b));
  if (partes.includes('mezcla')) l.push([b + '/mix/lr', 1], [b + '/mix/on', 1]);
  return l;
}
module.exports = { PARTES: Object.keys(PARTES), valores };
