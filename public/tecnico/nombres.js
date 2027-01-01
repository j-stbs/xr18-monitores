// Diálogos de nombre y color, DCA y grupos de mute.
import { ui } from './estado.js';
import { rowOf, toggle } from './controles.js';
import { botonMain, colorPicker, nameInput } from './piezas.js';

const { S, el, $ } = XR;

$('nameDlg').addEventListener('close', () => { ui.reabrirNombre = null; XR.soltar('nombre'); });
export const openRename = (base, fallback, conMain = /^\/rtn\//.test(base)) => XR.ambito('nombre', () => pintarNombre(base, fallback, conMain));
function pintarNombre(base, fallback, conMain) {
  const dlg = $('nameDlg');
  ui.reabrirNombre = null;
  dlg.innerHTML = '';
  const f = el('form');
  f.method = 'dialog';
  const inp = nameInput(base, fallback);
  const ok = el('button', 'primary', 'Listo');
  f.append(el('h2', '', conMain ? 'Nombre, color y salida' : 'Nombre y color'), inp, colorPicker(base), ...(conMain ? [botonMain(base)] : []), rowOf(ok));
  f.lastChild.classList.add('end');
  dlg.append(f);
  dlg.showModal();
}

// Canales como botones de pertenencia: bit «bit» de la máscara /ch/NN/grp/<campo> (dca o mute).
function miembros(campo, bit) {
  const grid = el('div', 'miembros');
  for (const s of S.strips.filter((x) => x.kind === 'ch')) {
    const a = s.base + '/grp/' + campo;
    const b = el('button', 'mb');
    b.type = 'button';
    b.style.setProperty('--c', XR.colorOf(XR.stripColor(s)).c);
    b.append(el('small', '', 'Canal ' + Number(s.id.slice(2))), el('span', '', XR.stripName(s)));
    b.onclick = () => XR.send(a, (S.state[a] ?? 0) ^ (1 << bit));
    XR.watch(a, () => { const on = !!((S.state[a] ?? 0) & (1 << bit)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    grid.append(b);
  }
  return grid;
}

// DCA: nombre, color y qué canales controla.
export const openDca = (d) => XR.ambito('nombre', () => pintarDca(d));
function pintarDca(d) {
  const dlg = $('nameDlg');
  ui.reabrirNombre = () => openDca(d);
  dlg.innerHTML = '';
  const f = el('form', 'grpform');
  f.method = 'dialog';
  const ok = el('button', 'primary', 'Listo');
  f.append(el('h2', '', 'DCA ' + d), nameInput(`/dca/${d}`, `DCA ${d}`), colorPicker(`/dca/${d}`),
    el('h4', 'sub', 'Canales de este DCA'), miembros('dca', d - 1),
    el('p', 'note', 'Toca un canal para meterlo o sacarlo. El fader del DCA sube o baja a la vez todos los canales marcados, sin mover sus faders. Un canal puede estar en varios DCA.'),
    rowOf(ok));
  f.lastChild.classList.add('end');
  dlg.append(f);
  if (!dlg.open) dlg.showModal();
}
// Grupos de mute: elegir grupo, su nombre (lo guarda la app), silenciarlo y qué canales calla.
export const openMute = (g) => XR.ambito('nombre', () => pintarMute(g));
function pintarMute(g) {
  const dlg = $('nameDlg');
  ui.reabrirNombre = () => openMute(g);
  dlg.innerHTML = '';
  const f = el('form', 'grpform');
  f.method = 'dialog';
  const seg = el('div', 'seg');
  for (let i = 1; i <= 4; i++) {
    const b = el('button', i === g ? 'sel' : '', S.muteNombres[i - 1] ? `${i} · ${S.muteNombres[i - 1]}` : 'Mute ' + i);
    b.type = 'button';
    b.onclick = () => openMute(i);
    seg.append(b);
  }
  const inp = el('input');
  inp.type = 'text'; inp.maxLength = 16; inp.value = S.muteNombres[g - 1] || ''; inp.placeholder = 'Nombre del grupo ' + g + ' (Banda, Coro…)';
  inp.onchange = () => { const n = [...S.muteNombres]; n[g - 1] = inp.value.trim(); XR.post('api/mutenombres', { nombres: n }); };
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
  const ok = el('button', 'primary', 'Listo');
  f.append(el('h2', '', 'Grupos de mute'), seg, inp, rowOf(toggle('Silenciar el grupo ahora', `/config/mute/${g}`, 'mutebtn')),
    el('h4', 'sub', 'Canales que calla el grupo ' + g), miembros('mute', g - 1),
    el('p', 'note', 'Toca un canal para meterlo o sacarlo. Al activar el grupo (botón junto a las páginas o el de arriba) se silencian todos los canales marcados. Un canal puede estar en varios grupos.'),
    rowOf(ok));
  f.lastChild.classList.add('end');
  dlg.append(f);
  if (!dlg.open) dlg.showModal();
}
