// Ficha de un canal: cabecera, pestañas y barra para saltar a otro canal.
import { linked, SOLO, ui } from './estado.js';
import { box, choice, dbf, hz, lin, param, rowOf, toggle } from './controles.js';
import { dcaName, fxName, nombreMute } from './textos.js';
import { drawEq, drawTransfer, HPF } from './graficas.js';
import { ajusteUsb, bits, botonEstereo, botonMain, botonUsb, colorPicker, medidorGr, nameInput, opsInsercion, pedirReduccion } from './piezas.js';
import { pestanaAsignar, pestanaCompresor, pestanaEntrada, pestanaGate } from './canal-pestanas.js';
import { pestanaEq } from './canal-eq.js';
import { pestanaAsistente } from './canal-asistente.js';
import { openCopiar } from './copiar.js';
import { openFabrica } from './fabrica.js';

const { S, el, $, pad2, clamp } = XR;

// Canales que se pueden editar (en orden de la consola) y salto al anterior / siguiente.
const editables = () => S.strips.filter((x) => x.kind === 'ch');
export function stepChannel(d) {
  const list = editables();
  const i = list.findIndex((x) => x.id === ui.canal?.id);
  if (i >= 0) openChannel(list[(i + d + list.length) % list.length], currentTab);
}

// Barra inferior con todos los canales: cambiar de canal sin cerrar el editor (se queda en la misma pestaña).
function channelBar(s) {
  const bar = el('nav', 'chbar');
  const items = [];
  for (const x of editables()) {
    const c = XR.colorOf(XR.stripColor(x));
    const bt = el('button', x.id === s.id ? 'sel' : '');
    bt.type = 'button';
    bt.style.setProperty('--c', c.off ? 'var(--muted)' : c.c);
    const lvl = el('i');
    bt.append(el('span', 'cn', 'CH ' + Number(x.id.slice(2))), el('span', 'nm', XR.stripName(x)), lvl);
    bt.title = XR.stripName(x);
    bt.onclick = () => openChannel(x, currentTab);
    bar.append(bt);
    items.push({ x, bt, lvl });
  }
  ui.pintaBarra = () => {
    for (const { x, bt, lvl } of items) {
      lvl.style.width = clamp((XR.meterDb(x.meter) + 60) / 60) * 100 + '%';
      bt.classList.toggle('muted', S.state[x.base + '/mix/on'] === 0);
    }
  };
  requestAnimationFrame(() => bar.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
  return bar;
}

// Pestaña «Canal»: todo el canal de un vistazo, como la pestaña Channel de X AIR Edit.
function fichaCanal(s, body) {
  const b = s.base, c = Number(s.id.slice(2)), num = pad2(c);
  const tarjeta = (titulo, tab, ...hijos) => {
    const t = el('section', 'fc'), h = el('div', 'fch');
    h.append(el('h3', '', titulo));
    if (tab) { const m = el('button', 'fcm', 'Todo ›'); m.type = 'button'; m.title = `Abrir ${titulo} con todos sus ajustes`; m.onclick = () => openChannel(s, tab); h.append(m); }
    t.append(h, ...hijos);
    return t;
  };
  const lienzo = (tab, tit) => { const cv = el('canvas', 'graph mini'); cv.title = tit; cv.onclick = () => openChannel(s, tab); return cv; };
  const cvG = lienzo('gate', 'Abrir el gate'), cvE = lienzo('eq', 'Abrir la EQ'), cvD = lienzo('dyn', 'Abrir el compresor');
  const grG = medidorGr(c - 1, 60), grD = medidorGr(15 + c, 18);
  const fdb = (x) => XR.fmtDb(x) + ' dB';
  const pan = (a, t = 'Panorama') => { const p = param(t, a, (x) => x, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L ' : 'R ') + Math.round(Math.abs(v - 0.5) * 200)), 0.5, { f: 0.5, centro: true }); p.classList.add('pan0'); return p; };
  const mezclas = box(), efectos = box();
  for (let n = 1; n <= 6; n++) {
    if (linked(n) && n % 2 === 0) continue;
    const p = param(`${linked(n) ? `${n}-${n + 1}` : n} · ${XR.busName(n)}`, `${b}/mix/${pad2(n)}/level`, (x) => x, fdb);
    p.style.setProperty('--acc', XR.colorOf(S.state[`/bus/${n}/config/color`] ?? 0).c);
    mezclas.append(p);
    if (linked(n)) mezclas.append(pan(`${b}/mix/${pad2(n)}/pan`, 'Panorama'));
  }
  for (let f = 1; f <= 4; f++) efectos.append(param(`${f} · ${fxName(f)}`, `${b}/mix/${pad2(6 + f)}/level`, (x) => x, fdb));
  const g = el('div', 'fcs');
  g.append(
    tarjeta('Salida', null, botonMain(b), box(param('Fader', b + '/mix/fader', (x) => x, fdb), pan(b + '/mix/pan')),
      bits(b + '/grp/dca', 'DCA', dcaName), bits(b + '/grp/mute', 'Grupos de mute', nombreMute)),
    tarjeta('Entrada', 'in', rowOf(botonUsb(s), toggle('48V', `/headamp/${num}/phantom`, 'warn'), toggle('Ø Polaridad', b + '/preamp/invert'), botonEstereo(c)),
      box(param('Ganancia', `/headamp/${num}/gain`, lin(-12, 60), dbf), ajusteUsb(b)),
      rowOf(toggle('Inserción FX', b + '/insert/on')), choice('Efecto', b + '/insert/sel', opsInsercion())),
    tarjeta('Gate', 'gate', cvG, rowOf(toggle('Gate', b + '/gate/on')), box(param('Umbral', b + '/gate/thr', lin(-80, 0), dbf, 0, null), grG.fila)),
    tarjeta('EQ', 'eq', cvE, rowOf(toggle('EQ', b + '/eq/on'), toggle('Paso alto', b + '/preamp/hpon')), box(param('Paso alto', b + '/preamp/hpf', HPF, hz))),
    tarjeta('Compresor', 'dyn', cvD, rowOf(toggle('Compresor', b + '/dyn/on')), box(param('Umbral', b + '/dyn/thr', lin(-60, 0), dbf), grD.fila)),
    tarjeta('Envíos a mezclas', null, mezclas),
    tarjeta('Envíos a efectos', null, efectos),
  );
  body.append(g);
  ui.repinta = () => { drawTransfer(cvG, 'gate', b, s.meter); drawEq(cvE, b, { sinPuntos: true }); drawTransfer(cvD, 'dyn', b, s.meter); grG.pinta(); grD.pinta(); };
  pedirReduccion();
}

// Qué pinta cada pestaña: (tira del canal, dónde).
const PESTANAS = { can: fichaCanal, in: pestanaEntrada, gate: pestanaGate, eq: pestanaEq, dyn: pestanaCompresor, asis: pestanaAsistente, grp: pestanaAsignar };
let currentTab = 'can';

export const openChannel = (s, tab = currentTab) => XR.ambito('ficha', () => pintarCanal(s, tab));
function pintarCanal(s, tab) {
  ui.canal = s; currentTab = tab;
  ui.reabrir = () => openChannel(ui.canal, currentTab);
  const dlg = $('chDlg');
  const b = s.base, num = s.id.slice(2);
  dlg.innerHTML = '';
  const head = el('div', 'chhead');
  const close = el('button', 'step x', '✕');
  close.type = 'button'; close.title = 'Cerrar (Esc)';
  close.onclick = () => dlg.close();
  const prev = el('button', 'step', '‹'), next = el('button', 'step', '›');
  prev.type = next.type = 'button';
  prev.title = 'Canal anterior (←)'; next.title = 'Canal siguiente (→)';
  prev.onclick = () => stepChannel(-1); next.onclick = () => stepChannel(1);
  const copiar = el('button', 'cpbtn');
  copiar.append(el('span', 'ico', '⧉'), el('span', 't', 'Copiar a…'));
  copiar.type = 'button'; copiar.title = 'Copiar paso alto, gate, EQ o compresor de este canal a otros';
  copiar.onclick = () => openCopiar(Number(num));
  const fabrica = el('button', 'cpbtn');
  fabrica.append(el('span', 'ico', '↺'), el('span', 't', 'De fábrica'));
  fabrica.type = 'button'; fabrica.title = 'Devolver este canal a sus valores de fábrica';
  fabrica.onclick = () => openFabrica(s);
  head.append(prev, el('strong', '', 'Canal ' + Number(num)), next, nameInput(b, s.label), colorPicker(b), el('span', 'sp'), copiar, fabrica, close);
  const tabs = el('div', 'tabs');
  const body = el('div', 'tabbody');
  const T = { can: 'Canal', in: 'Entrada', gate: 'Gate', eq: 'EQ', dyn: 'Compresor', asis: 'Asistente ✦', grp: 'Asignar' };
  const PW = { gate: '/gate/on', eq: '/eq/on', dyn: '/dyn/on' }; // punto verde = bloque encendido
  const dots = [];
  for (const [k, t] of Object.entries(T)) {
    const bt = el('button', k === tab ? 'sel' : '', t);
    if (PW[k]) { const d = el('b', 'pw'); bt.append(d); dots.push([d, b + PW[k]]); }
    bt.onclick = () => openChannel(s, k);
    tabs.append(bt);
  }
  // Fader del canal en la capa actual (Main LR o la mezcla elegida): a la izquierda en tablet/PC, arriba en el móvil.
  const capa = ui.capa[0] === 'l' ? 'Main LR' : ui.capa[0] === 'b' ? '→ ' + XR.busName(Number(ui.capa.slice(1))) : '→ ' + fxName(Number(ui.capa.slice(1)));
  const fo = (() => {
    const kind = ui.capa[0], n = Number(ui.capa.slice(1));
    if (kind === 'l') return { addr: b + '/mix/fader', panAddr: b + '/mix/pan' };
    if (kind === 'b') return { addr: `${b}/mix/${pad2(n)}/level`, panAddr: linked(n) ? `${b}/mix/${pad2(n)}/pan` : null };
    return { addr: `${b}/mix/${pad2(6 + n)}/level` };
  })();
  const fopts = {
    name: XR.stripName(s), sub: capa, color: XR.stripColor(s), ...fo, meter: s.meter,
    muteAddr: b + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(s),
  };
  const side = el('aside', 'chside');
  side.append(XR.strip(fopts));
  const main = el('div', 'chmain');
  const rowF = el('div', 'chfader');
  rowF.append(XR.row({ ...fopts, panAddr: null }));
  main.append(rowF, tabs, body);
  const wrap = el('div', 'chwrap');
  wrap.append(side, main);
  dlg.append(head, wrap, channelBar(s));
  const paintBar = ui.pintaBarra;
  ui.pintaBarra = () => { paintBar(); for (const [d, a] of dots) d.classList.toggle('on', !!S.state[a]); };
  ui.repinta = null;
  clearInterval(ui.pideTimer);

  PESTANAS[tab](s, body);
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(() => ui.repinta?.());
}
