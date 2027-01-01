// Ficha de una salida (Main LR o una mezcla): envíos, EQ, compresor, inserción y qué ve el músico.
import { linked, SALIDAS, SOLO, ui } from './estado.js';
import { choice, dbf, hz, param, rowOf, toggle } from './controles.js';
import { salidaNombre, salidaNum } from './textos.js';
import { BAND_COLORS, bindEqCanvas, drawEq, drawTransfer, EQ } from './graficas.js';
import { colorPicker, dynBox, geqBox, geqEtiqueta, nameInput } from './piezas.js';
import { openFx } from './efectos.js';

const { S, el, $, pad2 } = XR;
const { preguntar } = XRDialogo;

let salidaTab = 'env';
export function stepSalida(d) {
  const i = SALIDAS.indexOf(ui.salida);
  openSalida(SALIDAS[(i + d + SALIDAS.length) % SALIDAS.length], salidaTab);
}
// Qué ve el músico de la mezcla n: si se le ofrece y qué tiras le aparecen (lo guarda el servidor, no la consola).
// En estéreo, un par enlazado se configura en la impar, como los envíos. «filas»: id → fila de envío, para atenuar las ocultas.
let vistaAbierta = false;
let pintaVista = null, cajaVista = null;
XR.on('vista', () => { if (cajaVista?.isConnected) pintaVista(); });
function vistaMusico(n, filas) {
  const vb = S.cfg.estereo && linked(n) && n % 2 === 0 ? n - 1 : n;
  const ocultos = () => S.cfg.ocultos?.[vb] || [];
  const ofrecida = () => S.cfg.mezclas.includes(vb);
  const guardar = (cambio) => {
    if ('ocultos' in cambio) S.cfg.ocultos = { ...S.cfg.ocultos, [vb]: cambio.ocultos };
    if ('ofrecida' in cambio) S.cfg.mezclas = cambio.ofrecida ? [...new Set([...S.cfg.mezclas, vb])].sort((x, y) => x - y) : S.cfg.mezclas.filter((x) => x !== vb);
    pinta();
    XR.post('api/vista', { bus: vb, ...cambio });
  };
  const box = el('details', 'vista');
  box.open = vistaAbierta;
  box.ontoggle = () => (vistaAbierta = box.open);
  const resumen = el('span', '');
  const sum = el('summary');
  sum.append(el('b', '', 'Qué ve el músico'), resumen);
  box.append(sum);
  const ofr = el('button', 'tg', 'Se ofrece a los músicos');
  ofr.type = 'button';
  ofr.onclick = () => guardar({ ofrecida: !ofrecida() });
  const todos = el('button', 'sm', 'Ver todos'), ninguno = el('button', 'sm', 'Ocultar todos');
  todos.type = ninguno.type = 'button';
  todos.onclick = () => guardar({ ocultos: [] });
  ninguno.onclick = () => guardar({ ocultos: S.strips.map((x) => x.id) });
  const grid = el('div', 'miembros');
  const botones = S.strips.map((x) => {
    const bt = el('button', 'mb');
    bt.type = 'button';
    bt.style.setProperty('--c', XR.colorOf(XR.stripColor(x)).c);
    bt.append(el('small', '', x.kind === 'ch' ? 'Canal ' + Number(x.id.slice(2)) : x.id === 'aux' ? 'Aux / USB' : 'Retorno FX ' + x.id.slice(2)), el('span', '', XR.stripName(x)));
    bt.onclick = () => { const o = ocultos(); guardar({ ocultos: o.includes(x.id) ? o.filter((id) => id !== x.id) : [...o, x.id] }); };
    grid.append(bt);
    return [x.id, bt];
  });
  box.append(rowOf(ofr, todos, ninguno), grid,
    el('p', 'note', `Marcados: los canales que aparecen en el móvil de quien elige ${vb === n ? 'esta mezcla' : `la mezcla ${vb}-${vb + 1}`}. Un canal oculto sigue sonando en la mezcla con su nivel actual; solo que el músico no lo ve ni lo puede mover. Si la mezcla no se ofrece, no aparece en la lista de los músicos (quien ya estaba en ella vuelve a elegir).`));
  function pinta() {
    const o = ocultos(), on = ofrecida();
    ofr.classList.toggle('on', on);
    ofr.textContent = on ? 'Se ofrece a los músicos' : 'No se ofrece a los músicos';
    for (const [id, bt] of botones) { const v = !o.includes(id); bt.classList.toggle('on', v); bt.setAttribute('aria-pressed', String(v)); }
    for (const [id, r] of filas) { r.classList.toggle('novis', o.includes(id)); r.title = o.includes(id) ? 'El músico no ve este canal' : ''; }
    const vis = S.strips.length - S.strips.filter((x) => o.includes(x.id)).length;
    resumen.textContent = on ? ` · ve ${vis} de ${S.strips.length}` : ' · no se ofrece';
    box.classList.toggle('off', !on);
    grid.classList.toggle('apagada', !on);
  }
  pintaVista = pinta; cajaVista = box;
  pinta();
  return box;
}

export const openSalida = (b, tab = salidaTab) => XR.ambito('ficha', () => pintarSalida(b, tab));
function pintarSalida(b, tab) {
  if (tab === 'env' && !salidaNum(b)) tab = 'eq'; // Main LR no tiene envíos (son los faders de los canales)
  ui.canal = null; ui.efecto = null; ui.salida = b; salidaTab = tab;
  ui.reabrir = () => openSalida(ui.salida, salidaTab);
  const dlg = $('chDlg'), n = salidaNum(b);
  dlg.innerHTML = '';
  S.rta = [];
  const head = el('div', 'chhead');
  const close = el('button', 'step x', '✕');
  close.type = 'button'; close.title = 'Cerrar (Esc)'; close.onclick = () => dlg.close();
  const prev = el('button', 'step', '‹'), next = el('button', 'step', '›');
  prev.type = next.type = 'button'; prev.title = 'Salida anterior (←)'; next.title = 'Salida siguiente (→)';
  prev.onclick = () => stepSalida(-1); next.onclick = () => stepSalida(1);
  head.append(prev, el('strong', '', n ? 'Mezcla ' + n : 'Main LR'), next);
  if (n) head.append(nameInput(b, 'Mezcla ' + n), colorPicker(b));
  head.append(el('span', 'sp'), close);

  const meter = n ? S.meterMap.bus[n - 1] : S.meterMap.lr;
  const fopts = {
    name: salidaNombre(b), sub: n ? 'Mezcla' : 'Master', color: n ? S.state[b + '/config/color'] ?? 0 : 7, addr: b + '/mix/fader', meter,
    muteAddr: b + '/mix/on', muteMode: 'button', soloAddr: n ? SOLO.bus(n) : SOLO.lr, master: true,
  };
  const side = el('aside', 'chside');
  side.append(XR.strip(fopts));
  const main = el('div', 'chmain'), rowF = el('div', 'chfader');
  rowF.append(XR.row({ ...fopts, panAddr: null }));
  const tabs = el('div', 'tabs'), body = el('div', 'tabbody');
  const T = { ...(n ? { env: 'Envíos' } : {}), eq: 'EQ', dyn: 'Compresor', ins: 'Inserción' };
  const PW = { eq: '/eq/on', dyn: '/dyn/on', ins: '/insert/on' };
  const dots = [];
  for (const [k, t] of Object.entries(T)) {
    const bt = el('button', k === tab ? 'sel' : '', t);
    bt.type = 'button';
    if (PW[k]) { const d = el('b', 'pw'); bt.append(d); dots.push([d, b + PW[k]]); }
    bt.onclick = () => openSalida(b, k);
    tabs.append(bt);
  }
  main.append(rowF, tabs, body);
  const wrap = el('div', 'chwrap');
  wrap.append(side, main);
  dlg.append(head, wrap);
  ui.pintaBarra = () => { for (const [d, a] of dots) d.classList.toggle('on', !!S.state[a]); };
  ui.repinta = null;
  clearInterval(ui.pideTimer);

  if (tab === 'env') {
    // Cuánto manda cada canal, el aux y los retornos de FX a esta mezcla (lo mismo que ajusta el músico en su móvil).
    // Con dos mezclas enlazadas en estéreo, los envíos y el panorama están en la impar.
    const eb = linked(n) && n % 2 === 0 ? n - 1 : n, estereo = linked(n);
    const filas = new Map();
    const grupos = XR.groupedStrips(() => true).map((g) => ({
      nombre: g.nombre,
      items: g.items.map((x) => {
        const r = XR.row({
          name: XR.stripName(x), color: XR.stripColor(x), addr: `${x.base}/mix/${pad2(eb)}/level`, meter: x.meter,
          panAddr: estereo ? `${x.base}/mix/${pad2(eb)}/pan` : null, muteAddr: x.base + '/mix/on',
        });
        filas.set(x.id, r);
        return r;
      }),
    }));
    body.append(
      vistaMusico(n, filas),
      el('p', 'note', `Cuánto manda cada canal a ${salidaNombre(b)}${estereo ? ` (mezcla estéreo ${eb}-${eb + 1}, con panorama)` : ''}: lo mismo que ajusta el músico desde su móvil. «MUTE» indica un canal silenciado, que no llega a ninguna mezcla. El volumen general de la mezcla es su fader (a la izquierda; arriba en el móvil).`),
      XR.list(grupos, 'env'),
    );
  } else if (tab === 'eq') {
    const modo = S.state[b + '/eq/mode'] ?? 0;
    const seg = el('div', 'seg');
    ['Paramétrica (6 bandas)', 'Gráfica (31 bandas)', 'TrueEQ (31 bandas)'].forEach((t, i) => {
      const bt = el('button', i === modo ? 'sel' : '', t);
      bt.type = 'button';
      bt.onclick = () => { if (i !== modo) { XR.send(b + '/eq/mode', i); setTimeout(() => openSalida(b, 'eq'), 50); } };
      seg.append(bt);
    });
    body.append(rowOf(toggle('EQ ON', b + '/eq/on'), seg));
    if (modo === 0) {
      const cv = el('canvas', 'graph eq');
      const rtaBtn = el('button', 'tg' + (ui.analizador ? ' on' : ''), 'Analizador');
      rtaBtn.type = 'button';
      rtaBtn.onclick = () => { ui.analizador = !ui.analizador; localStorage.setItem('rta', ui.analizador ? '1' : '0'); rtaBtn.classList.toggle('on', ui.analizador); if (!ui.analizador) S.rta = []; askRta(); };
      const bands = el('div', 'bands');
      const sid = n ? 'b' + n : 'lr';
      const muesca = (k) => S.acoples.salidas?.find((o) => o.id === sid)?.bandas?.find((x) => x.n === k)?.tipo === 'muesca';
      for (let k = 1; k <= 6; k++) {
        const bd = el('div', 'band');
        bd.style.setProperty('--bc', BAND_COLORS[k - 1]);
        bd.append(el('h3', '', 'Banda ' + k + (muesca(k) ? ' · muesca del detector' : '')),
          choice('Tipo', `${b}/eq/${k}/type`, ['Low cut', 'Low shelf', 'Paramétrico', 'Vintage', 'High shelf', 'High cut']),
          param('Frec.', `${b}/eq/${k}/f`, EQ.f, hz, 0.5), param('Ganancia', `${b}/eq/${k}/g`, EQ.g, dbf, 0.5),
          param('Q', `${b}/eq/${k}/q`, EQ.q, (v) => v.toFixed(2), 0.5));
        bands.append(bd);
      }
      body.append(rowOf(rtaBtn, el('span', 'note', 'Arrastra los puntos de colores sobre la curva (doble toque en un punto: 0 dB). El analizador muestra lo que sale por esta salida.')), cv, bands,
        el('p', 'note', 'El detector de acoples pone sus muescas en estas bandas (las marca en el título).'));
      bindEqCanvas(cv, b);
      ui.repinta = () => drawEq(cv, b, { nb: 6 });
      var askRta = () => { if (ui.analizador && dlg.open && !S.acoples.activo) XR.post('api/rta', { salida: n ? 'b' + n : 'lr' }); };
      askRta();
      ui.pideTimer = setInterval(askRta, 4000);
    } else {
      const g = geqBox(XREfectos.GEQ_BANDAS.map((f) => `${b}/geq/${f}`), XREfectos.GEQ_BANDAS.map(geqEtiqueta));
      const plano = el('button', 'sm', 'Poner todo a 0 dB');
      plano.type = 'button';
      plano.onclick = async () => { if (await preguntar({ titulo: '¿Poner las 31 bandas a 0 dB?', si: 'Poner a 0 dB' })) XREfectos.GEQ_BANDAS.forEach((f) => XR.send(`${b}/geq/${f}`, 0.5)); };
      body.append(g, rowOf(plano, el('span', 'note', modo === 2
        ? 'TrueEQ corrige la interacción entre bandas vecinas: la curva sale como la dibujas.'
        : 'Arrastra cada barra arriba o abajo; doble toque la deja a 0 dB.')),
      el('p', 'note', 'Con la EQ gráfica, el detector de acoples no puede poner muescas en esta salida (las pone en la paramétrica).'));
    }
  } else if (tab === 'dyn') {
    const cv = el('canvas', 'graph');
    body.append(el('div', 'two'));
    body.firstChild.append(cv, dynBox(b));
    ui.repinta = () => drawTransfer(cv, 'dyn', b, meter);
  } else {
    const opts = ['Ninguno', ...[1, 2, 3, 4].map((f) => `FX ${f} · ${XREfectos.nombre(S.state[`/fx/${f}/type`])}`)];
    const abrir = el('button', '', 'Abrir el efecto');
    abrir.type = 'button';
    abrir.onclick = () => { const f = S.state[b + '/insert/sel'] || 0; if (f) openFx(f); };
    body.append(rowOf(toggle('Inserción ON', b + '/insert/on')), choice('Efecto', b + '/insert/sel', opts), rowOf(abrir),
      el('p', 'note', 'Un efecto insertado procesa toda la salida (por ejemplo un GEQ, un limitador o un de-esser) y deja de estar disponible como efecto de envío.'));
  }
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(() => ui.repinta?.());
}
