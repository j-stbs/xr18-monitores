// Historial de cambios y deshacer.
import { vistas } from './estado.js';
import { closeBtn, dbf, hz } from './controles.js';
import { dcaName, fxName, hora, mixLabel, muteName } from './textos.js';
import { fuenteUn } from './usb.js';
import { gainDb } from './ganancia.js';

const { S, el, $ } = XR;

XR.on('historial', () => vistas.hist?.());

function nombreDe(base) {
  let m;
  if ((m = base.match(/^\/headamp\/(\d\d)$/))) base = '/ch/' + m[1];
  const s = S.strips.find((x) => x.base === base);
  if (s) return XR.stripName(s);
  if ((m = base.match(/^\/bus\/(\d)$/))) return XR.busName(Number(m[1]));
  if ((m = base.match(/^\/fxsend\/(\d)$/))) return fxName(Number(m[1]));
  if ((m = base.match(/^\/dca\/(\d)$/))) return dcaName(Number(m[1]));
  if (base === '/lr') return 'Main LR';
  return base;
}
// Traduce una dirección OSC a algo legible: [qué, formato del valor]
function describir(addr) {
  let m;
  const db = (v) => XR.fmtDb(v) + ' dB';
  const onoff = (v) => (v ? 'encendido' : 'apagado');
  if ((m = addr.match(/^(\/.+?)\/mix\/(\d\d)\/level$/))) {
    const n = Number(m[2]);
    return [`${nombreDe(m[1])} → ${n <= 6 ? 'mezcla ' + XR.busName(n) : 'FX ' + fxName(n - 6)}`, db];
  }
  if ((m = addr.match(/^(\/.+?)\/mix\/(\d\d)\/pan$/))) return [`${nombreDe(m[1])}: panorama en ${XR.busName(Number(m[2]))}`, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L' : 'R') + Math.round(Math.abs(v - 0.5) * 200))];
  if ((m = addr.match(/^\/bus\/(\d)\/mix\/fader$/))) return [`Mezcla ${XR.busName(Number(m[1]))}: volumen general`, db];
  if ((m = addr.match(/^(\/.+?)\/mix\/fader$/))) return [`${nombreDe(m[1])}: fader`, db];
  if ((m = addr.match(/^(\/.+?)\/mix\/on$/))) return [`${nombreDe(m[1])}: mute`, (v) => (v === 0 ? 'MUTE' : 'sonando')];
  if ((m = addr.match(/^(\/.+?)\/mix\/pan$/))) return [`${nombreDe(m[1])}: panorama`, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L' : 'R') + Math.round(Math.abs(v - 0.5) * 200))];
  if ((m = addr.match(/^(\/.+?)\/mix\/lr$/))) return [`${nombreDe(m[1])}: envío a Main LR`, onoff];
  if ((m = addr.match(/^\/config\/chlink\/(\d+)-(\d+)$/))) return [`Canales ${m[1]} y ${m[2]}: enlace estéreo`, onoff];
  if ((m = addr.match(/^(\/.+?)\/preamp\/rtntrim$/))) return [`${nombreDe(m[1])}: ajuste de USB`, (v) => dbf(v * 36 - 18)];
  if ((m = addr.match(/^(\/.+?)\/preamp\/rtnsw$/))) return [`${nombreDe(m[1])}: retorno USB`, onoff];
  if ((m = addr.match(/^(\/.+?)\/config\/name$/))) return [`${nombreDe(m[1])}: nombre`, (v) => `«${v}»`];
  if ((m = addr.match(/^(\/.+?)\/config\/color$/))) return [`${nombreDe(m[1])}: color`, (v) => String(v)];
  if ((m = addr.match(/^\/headamp\/(\d\d)\/gain$/))) return [`${nombreDe('/ch/' + m[1])}: ganancia`, (v) => dbf(gainDb(v))];
  if ((m = addr.match(/^\/headamp\/(\d\d)\/phantom$/))) return [`${nombreDe('/ch/' + m[1])}: 48V`, onoff];
  if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/g$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} ganancia`, (v) => dbf(v * 30 - 15)];
  if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/f$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} frecuencia`, (v) => hz(20 * Math.pow(1000, v))];
  if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/(\w+)$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} ${m[3]}`, (v) => (+v).toFixed(2)];
  if ((m = addr.match(/^(\/.+?)\/(eq|gate|dyn)\/on$/))) return [`${nombreDe(m[1])}: ${{ eq: 'EQ', gate: 'gate', dyn: 'compresor' }[m[2]]}`, onoff];
  if ((m = addr.match(/^(\/.+?)\/(gate|dyn|preamp)\/(\w+)$/))) return [`${nombreDe(m[1])}: ${{ gate: 'gate', dyn: 'compresor', preamp: 'preamp' }[m[2]]} ${m[3]}`, (v) => (+v).toFixed(2)];
  if ((m = addr.match(/^(\/.+?)\/grp\/(dca|mute)$/))) return [`${nombreDe(m[1])}: ${m[2] === 'dca' ? 'DCA' : 'grupos de mute'}`, (v) => [1, 2, 3, 4].filter((g) => v & (1 << (g - 1))).join(', ') || 'ninguno'];
  if ((m = addr.match(/^\/config\/mute\/(\d)$/))) return [`Grupo de mute ${muteName(Number(m[1]))}`, (v) => (v ? 'MUTE' : 'sonando')];
  if ((m = addr.match(/^\/fx\/(\d)\/type$/))) return [`${fxName(Number(m[1]))}: tipo de efecto`, (v) => XREfectos.nombre(v)];
  if ((m = addr.match(/^\/fx\/(\d)\/par\/(\d\d)$/))) {
    const p = XREfectos.TIPOS[S.state[`/fx/${m[1]}/type`]]?.p[Number(m[2]) - 1];
    return [`${fxName(Number(m[1]))}: ${p ? p[0] : 'parámetro ' + Number(m[2])}`, (v) => (p ? XREfectos.texto(p, v) : String(+(+v).toFixed(3)))];
  }
  if ((m = addr.match(/^(\/.+?)\/geq\/(.+)$/))) return [`${nombreDe(m[1])}: EQ gráfica ${m[2]} Hz`, (v) => dbf(v * 30 - 15)];
  if ((m = addr.match(/^(\/.+?)\/eq\/mode$/))) return [`${nombreDe(m[1])}: tipo de EQ`, (v) => ['paramétrica', 'gráfica', 'TrueEQ'][v] ?? String(v)];
  if ((m = addr.match(/^(\/.+?)\/insert\/on$/))) return [`${nombreDe(m[1])}: inserción de efecto`, onoff];
  if ((m = addr.match(/^(\/.+?)\/insert\/sel$/))) return [`${nombreDe(m[1])}: efecto insertado`, (v) => String(v)];
  if ((m = addr.match(/^(\/.+?)\/dyn\/filter\/(\w+)$/))) return [`${nombreDe(m[1])}: compresor, filtro ${m[2]}`, (v) => (+v).toFixed(2)];
  if ((m = addr.match(/^\/routing\/p16\/(\d\d)\/src$/))) return [`Ultranet ${Number(m[1])}: fuente`, (v) => fuenteUn(v)];
  if ((m = addr.match(/^\/routing\/p16\/(\d\d)\/pos$/))) return [`Ultranet ${Number(m[1])}: punto`, (v) => XRUltranet.PUNTOS[v] ?? String(v)];
  return [addr, (v) => String(typeof v === 'number' ? +v.toFixed(3) : v)];
}
const quienTxt = (q) => (q.tipo === 'tecnico' ? `Técnico (${q.equipo})` : q.tipo === 'musico' ? `${mixLabel(q.mix)} (${q.equipo})` : 'Desconocido');

export function openHistorial() {
  const dlg = $('histDlg');
  let filtro = 'todo';
  const draw = () => {
    if (!dlg.open) return;
    const scroll = dlg.querySelector('.histlist')?.scrollTop || 0;
    dlg.innerHTML = '';
    const f = el('div', 'dbody');
    f.append(el('h2', '', 'Historial de cambios'));
    const seg = el('div', 'seg sm');
    for (const [k, t] of [['todo', 'Todo'], ['musico', 'Músicos'], ['tecnico', 'Técnico']]) {
      const b = el('button', k === filtro ? 'sel' : '', t);
      b.type = 'button';
      b.onclick = () => { filtro = k; draw(); };
      seg.append(b);
    }
    const list = el('div', 'histlist');
    const items = S.historial.filter((h) => filtro === 'todo' || h.quien?.tipo === filtro);
    if (!items.length) list.append(el('p', 'note', 'Todavía no hay cambios.'));
    for (const h of items) {
      const it = el('div', 'hist' + (h.deshecho ? ' undone' : '') + (h.evento ? ' ev' : ''));
      const info = el('div');
      if (h.evento) info.append(el('b', '', h.evento));
      else {
        const [que, fmt] = describir(h.addr);
        info.append(el('b', '', que), el('span', 'cambio', `${h.antes === undefined ? '?' : fmt(h.antes)} → ${fmt(h.despues)}`));
      }
      info.append(el('small', '', `${hora(h.t)} · ${quienTxt(h.quien || {})}${h.deshace ? ' · deshacer' : ''}${h.deshecho ? ' · deshecho' : ''}`));
      it.append(info);
      if (h.addr && !h.deshecho && h.antes !== undefined) {
        const b = el('button', 'sm', 'Deshacer');
        b.type = 'button';
        b.onclick = async () => { b.disabled = true; await XR.post('api/historial', { id: h.id }); };
        it.append(b);
      } else it.append(el('span'));
      list.append(it);
    }
    f.append(seg, list, el('p', 'note', 'Se guardan los últimos cambios mientras el servidor está en marcha. Un arrastre de fader cuenta como un solo cambio. Para volver atrás una escena entera, usa la copia "Antes de cargar…" en Escenas.'), closeBtn(dlg));
    dlg.append(f);
    dlg.querySelector('.histlist').scrollTop = scroll;
  };
  if (!dlg.open) dlg.showModal();
  fetch('api/historial', { headers: { 'X-Pin': XR.getPin() } }).then((r) => r.json()).then((h) => { S.historial = h; draw(); }).catch(() => draw());
  vistas.hist = draw;
  draw();
}
