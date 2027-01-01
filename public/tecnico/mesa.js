// La mesa: PIN, capas (Main, mezclas y efectos), tiras y botones de mute.
import { linked, SOLO, ui } from './estado.js';
import { dcaName, fxName, muteName } from './textos.js';
import { openChannel } from './canal.js';
import { openSalida } from './salidas.js';
import { openFx } from './efectos.js';
import { openDca, openMute, openRename } from './nombres.js';

const { S, el, $, pad2 } = XR;

function pinScreen(msg) {
  ui.dentro = false;
  ['layer', 'btnTools', 'btnFbd', 'btnOut'].forEach((id) => ($(id).hidden = true));
  const main = $('main');
  main.innerHTML = '';
  const box = el('form', 'pinbox');
  box.innerHTML = '<h2>Modo técnico</h2><p>Introduce el PIN para controlar la consola completa.</p>';
  const inp = el('input');
  XRCampoPin(inp); inp.placeholder = 'PIN'; inp.setAttribute('aria-label', 'PIN');
  const err = el('div', 'err', msg || '');
  const ok = el('button', 'primary', 'Entrar');
  box.append(inp, err, ok);
  box.onsubmit = async (e) => {
    e.preventDefault();
    ok.disabled = true; err.textContent = '';
    if (await XR.login(inp.value)) { XR.setPin(inp.value); ui.dentro = true; render(); }
    else { const s = XR.esperaPin(); err.textContent = s ? `Demasiados intentos. Espera ${s} s y prueba otra vez.` : 'PIN incorrecto.'; ok.disabled = false; inp.select(); }
  };
  main.append(box);
  setTimeout(() => inp.focus(), 50);
}

// ---------------------------------------------------------------- Capas
function layers() {
  const out = [{ v: 'lr', t: 'Principal (LR)' }];
  for (let b = 1; b <= 6; b++) {
    if (b % 2 === 0 && linked(b)) continue;
    out.push({ v: 'b' + b, t: `${linked(b) ? `Mezcla ${b}-${b + 1}` : `Mezcla ${b}`} · ${XR.busName(b)}` });
  }
  for (let f = 1; f <= 4; f++) out.push({ v: 'f' + f, t: `FX ${f} · ${fxName(f)}` });
  return out;
}

function fillLayerSelect() {
  const sel = $('layer');
  const ls = layers();
  if (!ls.some((l) => l.v === ui.capa)) ui.capa = 'lr';
  sel.innerHTML = '';
  for (const l of ls) { const o = el('option', '', l.t); o.value = l.v; sel.append(o); }
  sel.value = ui.capa;
  sel.hidden = false;
}

function stripFor(s) {
  const kind = ui.capa[0], n = Number(ui.capa.slice(1));
  let addr, panAddr = null;
  if (kind === 'l') { addr = s.base + '/mix/fader'; panAddr = s.base + '/mix/pan'; }
  else if (kind === 'b') { addr = `${s.base}/mix/${pad2(n)}/level`; if (linked(n)) panAddr = `${s.base}/mix/${pad2(n)}/pan`; }
  else addr = `${s.base}/mix/${pad2(6 + n)}/level`;
  // Si el canal tiene EQ 1 y EQ 2, la tira muestra cuál está activa.
  const sl = s.kind === 'ch' && S.eqSlots[Number(s.id.slice(2))];
  const sub = sl && sl.slots?.[1] ? sl.nombres[sl.activo - 1] || 'EQ ' + sl.activo : null;
  const root = XR.strip({
    name: XR.stripName(s), sub, color: XR.stripColor(s), addr, panAddr, meter: s.meter,
    muteAddr: s.base + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(s), alerta: true,
    lrAddr: kind === 'l' ? s.base + '/mix/lr' : null, // en la capa del Main, avisa si el canal no sale por él
    onLr: () => (s.kind === 'ch' ? openChannel(s, 'can') : /^fx\d$/.test(s.id) ? openFx(Number(s.id.slice(2))) : openRename(s.base, XR.stripName(s), true)),
    onScribble: () => (s.kind === 'ch' ? openChannel(s) : /^fx\d$/.test(s.id) ? openFx(Number(s.id.slice(2))) : openRename(s.base, XR.stripName(s))),
  });
  if (s.kind === 'ch') {
    // Silenciado por un grupo de mute activo: se marca aunque su propio M esté apagado.
    const upd = () => root.classList.toggle('mgmuted', [1, 2, 3, 4].some((g) => S.state['/config/mute/' + g] && ((S.state[s.base + '/grp/mute'] ?? 0) & (1 << (g - 1)))));
    for (const g of [1, 2, 3, 4]) XR.watch('/config/mute/' + g, upd);
    XR.watch(s.base + '/grp/mute', upd);
  }
  return root;
}

const busStrip = (b, master) => XR.strip({
  name: XR.busName(b), sub: master ? 'Master' : null, color: S.state[`/bus/${b}/config/color`] ?? 0,
  addr: `/bus/${b}/mix/fader`, meter: S.meterMap.bus[b - 1], master,
  muteAddr: `/bus/${b}/mix/on`, muteMode: 'button', soloAddr: SOLO.bus(b), alerta: true,
  onScribble: () => openSalida(`/bus/${b}`),
});
const fxStrip = (f, master) => XR.strip({
  name: fxName(f), sub: master ? 'Master' : null, color: S.state[`/fxsend/${f}/config/color`] ?? 0,
  addr: `/fxsend/${f}/mix/fader`, meter: S.meterMap.fxsend[f - 1], master,
  muteAddr: `/fxsend/${f}/mix/on`, muteMode: 'button', soloAddr: SOLO.fxsend(f), alerta: true,
  onScribble: () => openFx(f),
});
const dcaStrip = (d) => XR.strip({
  name: dcaName(d), sub: 'DCA', color: S.state[`/dca/${d}/config/color`] ?? 0, addr: `/dca/${d}/fader`,
  muteAddr: `/dca/${d}/on`, muteMode: 'button', onScribble: () => openDca(d),
});
function muteBar() {
  const bar = el('div', 'mgbar');
  const lbl = el('button', 'mglbl');
  lbl.type = 'button';
  // Engranaje: deja claro que este botón configura los grupos (los de al lado los activan).
  lbl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg><span>Mute</span>';
  lbl.title = 'Configurar los grupos de mute: nombre y canales de cada grupo';
  lbl.setAttribute('aria-label', 'Configurar grupos de mute');
  lbl.onclick = () => openMute(1);
  bar.append(lbl);
  for (const g of [1, 2, 3, 4]) {
    const a = `/config/mute/${g}`;
    const b = el('button', 'mg', muteName(g));
    const n = S.strips.filter((x) => (S.state[x.base + '/grp/mute'] ?? 0) & (1 << (g - 1))).map(XR.stripName);
    b.title = `Grupo de mute ${g}${S.muteNombres[g - 1] ? ' · ' + S.muteNombres[g - 1] : ''}: ${n.length ? n.join(', ') : 'sin canales asignados'}`;
    b.classList.toggle('vacio', !n.length);
    b.onclick = () => XR.send(a, S.state[a] ? 0 : 1);
    XR.watch(a, () => b.classList.toggle('on', !!S.state[a]));
    bar.append(b);
  }
  return bar;
}

// ---------------------------------------------------------------- Render
export function render() {
  if (!S.cfg) return;
  $('subtitle').textContent = S.mixerName || 'XR18';
  if (!S.cfg.tecnico) { $('main').innerHTML = '<div class="pinbox"><h2>Modo técnico desactivado</h2><p>Pon un "pinTecnico" en config.json y reinicia el servidor.</p></div>'; return; }
  if (!ui.dentro) { if (!$('main').querySelector('form.pinbox')) pinScreen(); return; }
  ['btnTools', 'btnFbd', 'btnOut'].forEach((id) => ($(id).hidden = false));
  fillLayerSelect();
  XR.resetWatches();
  const main = $('main');
  main.innerHTML = '';
  const masters = el('div', 'masters');
  const kind = ui.capa[0], n = Number(ui.capa.slice(1));
  const filter = (s) => kind !== 'f' || s.kind === 'ch'; // los retornos FX no se envían a los FX
  const groups = XR.groupedStrips(filter).map((g) => ({ nombre: g.nombre, items: g.items.map(stripFor) }));
  if (kind === 'l') {
    groups.push({ nombre: 'Buses', items: [1, 2, 3, 4, 5, 6].map((b) => busStrip(b, false)) });
    groups.push({ nombre: 'FX sends', items: [1, 2, 3, 4].map((f) => fxStrip(f, false)) });
    groups.push({ nombre: 'DCA', items: [1, 2, 3, 4].map(dcaStrip) });
    masters.append(XR.strip({
      name: 'Main LR', sub: 'Master', color: 7, addr: '/lr/mix/fader', meter: S.meterMap.lr, master: true,
      panAddr: '/lr/mix/pan', muteAddr: '/lr/mix/on', muteMode: 'button', soloAddr: SOLO.lr, alerta: true,
      onScribble: () => openSalida('/lr'),
    }));
  } else if (kind === 'b') masters.append(busStrip(n, true));
  else masters.append(fxStrip(n, true));
  XR.paged(main, 't' + ui.capa, groups, masters, { extra: muteBar() });
  if ($('chDlg').open) ui.reabrir?.();
  if ($('nameDlg').open) ui.reabrirNombre?.();
  if ($('roDlg').open) ui.pintaRingout?.(true); // sus controles también se vigilan de nuevo
}

$('layer').onchange = (e) => { ui.capa = e.target.value; localStorage.setItem('tec-layer', ui.capa); render(); };
$('btnOut').onclick = () => { XR.setPin(''); pinScreen(); };
XR.on('eqslots', render);
XR.compactButton($('btnCompact'));
XR.fullscreenButton($('btnFs'));
XR.on('denied', () => { XR.setPin(''); pinScreen('El PIN ya no es válido.'); });
