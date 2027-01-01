// Ficha de los efectos FX 1-4: tipo, retorno y envíos.
import { insercionDe, SALIDAS, SOLO, ui } from './estado.js';
import { box, param, rowOf, toggle } from './controles.js';
import { fxName, salidaNombre } from './textos.js';
import { botonMain, nameInput } from './piezas.js';
import { frente } from './efectos-frente.js';

const { S, el, $, pad2 } = XR;
const { preguntar } = XRDialogo;

// ¿Dónde está insertado el efecto f? Canales: sel 2f-1 / 2f (FxNA, FxNB); salidas: sel f.
function insertadoEn(f) {
  const out = [];
  for (let c = 1; c <= 16; c++) {
    const b = '/ch/' + pad2(c), s = S.state[b + '/insert/sel'];
    if (S.state[b + '/insert/on'] && (s === 2 * f - 1 || s === 2 * f)) out.push(S.state[b + '/config/name'] || 'Canal ' + c);
  }
  for (const b of SALIDAS) if (insercionDe(b) === f) out.push(salidaNombre(b));
  return out;
}

export const openFx = (f) => XR.ambito('ficha', () => pintarFx(f));
function pintarFx(f) {
  ui.canal = null; ui.salida = null; ui.efecto = f;
  ui.reabrir = () => openFx(ui.efecto);
  const dlg = $('chDlg');
  dlg.innerHTML = '';
  const tipo = S.state[`/fx/${f}/type`];
  const T = tipo === undefined ? null : XREfectos.TIPOS[tipo];
  const head = el('div', 'chhead');
  const close = el('button', 'step x', '✕');
  close.type = 'button'; close.title = 'Cerrar (Esc)'; close.onclick = () => dlg.close();
  const seg = el('div', 'seg');
  for (let i = 1; i <= 4; i++) {
    const t = S.state[`/fx/${i}/type`];
    const bt = el('button', i === f ? 'sel' : '', 'FX ' + i);
    bt.type = 'button';
    if (t !== undefined) bt.append(el('small', '', XREfectos.TIPOS[t]?.id || ''));
    bt.onclick = () => openFx(i);
    seg.append(bt);
  }
  head.append(el('strong', '', 'Efectos'), seg, nameInput(`/fxsend/${f}`, 'FX ' + f), el('span', 'sp'), close);

  const rtn = S.strips.find((x) => x.id === 'fx' + f);
  const side = el('aside', 'chside');
  if (rtn) side.append(XR.strip({ name: XR.stripName(rtn), sub: 'Retorno', color: XR.stripColor(rtn), addr: rtn.base + '/mix/fader', meter: rtn.meter, muteAddr: rtn.base + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(rtn) }));
  const main = el('div', 'chmain'), body = el('div', 'tabbody');
  main.append(body);
  const wrap = el('div', 'chwrap');
  wrap.append(side, main);
  dlg.append(head, wrap);

  // Tipo de efecto, agrupado por familias.
  const sel = el('select', 'fxtipo');
  for (const [fam, a, z] of XREfectos.FAMILIAS) {
    const og = el('optgroup'); og.label = fam;
    for (let t = a; t <= z; t++) { const o = el('option', '', XREfectos.TIPOS[t].n); o.value = t; og.append(o); }
    sel.append(og);
  }
  if (tipo === undefined) sel.selectedIndex = -1; else sel.value = tipo;
  sel.onchange = async () => {
    const t = Number(sel.value);
    if (await preguntar({ titulo: `¿Cambiar FX ${f} a «${XREfectos.TIPOS[t].n}»?`, si: 'Cambiar', texto: 'La consola carga sus valores por defecto.' })) XR.send(`/fx/${f}/type`, t);
    else sel.value = tipo;
  };
  const tipoRow = el('div', 'sel-row');
  tipoRow.append(el('span', '', 'Efecto'), sel);
  body.append(tipoRow);

  const ins = insertadoEn(f);
  if (ins.length) body.append(el('p', 'note warn', `Insertado en ${ins.join(', ')}: procesa esa señal directamente y no usa el envío ni el retorno.`));
  else {
    body.append(box(
      param('Envío (master)', `/fxsend/${f}/mix/fader`, (x) => x, (x) => XR.fmtDb(x) + ' dB', 0.75),
      rowOf(toggle('Envío ON', `/fxsend/${f}/mix/on`)), ...(rtn ? [botonMain(rtn.base)] : []),
    ), el('p', 'note', `Abajo, cuánto manda cada canal a este efecto (también con «FX ${f} · ${fxName(f)}» en el selector de capa de arriba). El retorno (fader de la izquierda) es lo que se oye del efecto.`));
  }

  if (!T) body.append(el('p', 'note', 'Esperando el tipo de efecto de la consola…'));
  else {
    body.append(frente(f, T, tipo, ins));
    if (T.g) body.append(el('p', 'note', 'Para este efecto no hay nombres ni unidades confirmados: se muestran los valores en bruto. Ajústalo de oído o con X AIR Edit.'));
    body.append(el('p', 'note', 'Perillas: arrastra arriba o abajo. Los LED de entrada y salida se encienden cuando entra señal al efecto y cuando sale de él.'));
  }
  // Envíos de los canales a este efecto (mix 07-10), salvo si está insertado (entonces no usa envíos).
  if (T && !ins.length) {
    const grupos = XR.groupedStrips((x) => x.kind === 'ch').map((g) => ({
      nombre: g.nombre,
      items: g.items.map((x) => XR.row({ name: XR.stripName(x), color: XR.stripColor(x), addr: `${x.base}/mix/${pad2(6 + f)}/level`, meter: x.meter, muteAddr: x.base + '/mix/on' })),
    }));
    body.append(el('h4', 'sub', 'Envíos de los canales a ' + fxName(f)), XR.list(grupos, 'fxenv'));
  }
  // Medidores de los efectos: el servidor los pide a la consola mientras este editor está abierto.
  const pedir = () => { if ($('chDlg').open && ui.efecto) XR.post('api/fxmedidores', {}); };
  XR.post('api/fxmedidores', {});
  clearInterval(ui.fxTimer);
  ui.fxTimer = setInterval(pedir, 4000);
  ui.repinta = () => { if (S.state[`/fx/${f}/type`] !== tipo) openFx(f); }; // otro cambió el efecto: se repinta
  ui.pintaBarra = null;
  clearInterval(ui.pideTimer);
  if (!dlg.open) dlg.showModal();
}
