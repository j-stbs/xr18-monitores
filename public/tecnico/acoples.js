// Detector de acoples. Como un "feedback destroyer": escucha un micrófono, detecta tonos de acople con precisión
// y pone muescas estrechas (Q 10) en la EQ de destino: Main LR, una mezcla o el propio canal.
import { rowOf } from './controles.js';
import { hzf, khz } from './textos.js';
import { drawEq } from './graficas.js';
import { openRingout } from './ringout.js';

const { S, el, $ } = XR;
const { preguntar } = XRDialogo;

let fbdVista = null; // salida que se ve en la gráfica (null: la que se está escuchando)

// Panel compacto, al estilo de un procesador de sala: una fila por salida con sus 6 bandas de EQ.
function openFbd() {
  const dlg = $('fbdDlg');
  dlg.innerHTML = '';
  const post = (o) => XR.post('api/acoples', o);
  const head = el('div', 'chhead');
  const close = el('button', '', 'Cerrar');
  close.type = 'button';
  close.onclick = () => dlg.close();
  const power = el('button', 'pwr', 'Apagado');
  power.type = 'button';
  power.onclick = () => post({ accion: S.acoples.activo ? 'parar' : 'iniciar' });
  head.append(el('strong', '', 'Acoples'), power, el('span', 'sp'), close);

  const seg = (key, opts) => {
    const d = el('div', 'seg sm');
    d._set = (v) => [...d.children].forEach((b) => b.classList.toggle('sel', b.dataset.v === String(v)));
    for (const [v, t] of opts) {
      const bt = el('button', '', t);
      bt.type = 'button'; bt.dataset.v = String(v);
      bt.onclick = () => post({ accion: 'config', [key]: key === 'max' ? Number(v) : v });
      d.append(bt);
    }
    return d;
  };
  const sModo = seg('modo', [['manual', 'Proponer'], ['auto', 'Auto']]);
  const sEsc = seg('escena', [['prueba', 'Prueba'], ['vivo', 'En vivo']]);
  const sMax = seg('max', [[-9, '−9'], [-12, '−12'], [-15, '−15']]);
  const ctl = el('div', 'fbctl');
  // div y no label: un <label> pulsaría el primer botón al tocar el texto.
  const lab = (t, c) => { const d = el('div', 'fbc'); d.append(el('span', '', t), c); return d; };
  ctl.append(lab('Modo', sModo), lab('Situación', sEsc), lab('Prof. máx. dB', sMax));

  const status = el('p', 'note fbstat');
  const rows = el('div', 'fbrows');
  const cv = el('canvas', 'graph fbg');
  const vistaLbl = el('p', 'note');
  const clear = el('button', 'sm', 'Borrar todas las muescas');
  clear.type = 'button';
  clear.onclick = async () => { if (await preguntar({ titulo: '¿Borrar todas las muescas?', si: 'Borrar', peligro: true, texto: 'Se quitan las que puso el detector en todas las salidas. Tu propia EQ no cambia.' })) post({ accion: 'limpiar' }); };
  const help = el('details', 'fbhelp');
  help.append(el('summary', '', 'Cómo se usa'), el('p', 'note',
    'Prueba de sonido: sin música, enciende el detector y sube poco a poco el fader de una salida hasta que acople; el detector se queda escuchando la salida cuyo fader mueves, localiza el acople y corta con una muesca estrecha (Q 10). En "Proponer" confirmas cada corte; en "Auto" corta solo y profundiza si sigue. Cada salida usa las bandas libres de su propia EQ (casillas vacías); nunca toca las tuyas (grises). Toca una muesca naranja para quitarla. Las salidas de in-ears no acoplan por el aire: desactívalas para que el resto se revise más a menudo. No abras el RTA en la MIX-APP mientras esté encendido.'));
  const body = el('div', 'tabbody fbbody');
  // Ring-out en marcha (en este u otro dispositivo): se ve y se para desde su asistente.
  const roAviso = el('div', 'roav'), roVer = el('button', 'primary sm', 'Ver'), roTxt = el('span');
  roVer.type = 'button';
  roVer.onclick = () => openRingout();
  roAviso.append(roTxt, roVer);
  roAviso.hidden = true;
  body.append(roAviso, ctl, status, rows, vistaLbl, cv, rowOf(clear, help));
  dlg.append(head, body);

  let lastKey = '';
  const paint = () => {
    const A = S.acoples;
    if (!A.salidas) return;
    roAviso.hidden = !A.ringout;
    if (A.ringout) roTxt.textContent = A.ringout.fase === 'fin' ? `Ring-out de ${A.ringout.nombre}: terminado.` : `Ring-out de ${A.ringout.nombre} en marcha.`;
    const on = !!A.activo;
    power.textContent = on ? 'Encendido' : 'Apagado';
    power.classList.toggle('on', on);
    sModo._set(A.modo); sEsc._set(A.escena); sMax._set(A.max);
    const act = A.salidas.find((o) => o.id === A.actual);
    const nOn = A.salidas.filter((o) => o.on).length;
    status.textContent = A.ringout && A.ringout.fase !== 'fin' ? `Ring-out en curso: solo se escucha ${A.ringout.nombre}.`
      : !on ? 'Apagado: pulsa el botón para empezar a vigilar.'
      : !nOn ? 'Activa al menos una salida.'
      : act ? `Escuchando ${act.nombre}${A.foco ? ' (moviste su fader)' : ''} · ${nOn} ${nOn === 1 ? 'salida' : 'salidas'} en vigilancia` : 'Empezando…';
    const vista = A.salidas.find((o) => o.id === (fbdVista || A.actual)) || A.salidas[0];
    const lista = A.lista || [];
    drawEq(cv, vista.base, {
      nb: 6, canal: 'o:' + vista.id, sinPuntos: true,
      marcas: lista.filter((e) => e.salida === vista.id && (e.estado === 'pendiente' || e.estado === 'persiste'))
        .map((e) => ({ f: e.f, color: '#ff4d4f', texto: hzf(e.f) })),
    });
    const roOn = !!A.ringout && A.ringout.fase !== 'fin';
    const key = JSON.stringify([A.salidas, lista.filter((e) => e.estado === 'pendiente' || e.estado === 'persiste'), A.actual, on, fbdVista, roOn]);
    if (key === lastKey) return;
    lastKey = key;
    vistaLbl.textContent = `Gráfica: ${vista.nombre}${vista.sub ? ' · ' + vista.sub : ''} (EQ de la salida${on && vista.id === A.actual ? ' y espectro en vivo' : ''}). Toca el nombre de una salida para verla.`;

    rows.innerHTML = '';
    for (const o of A.salidas) {
      const r = el('div', 'fbr' + (o.on ? '' : ' off') + (o.id === vista.id ? ' vis' : ''));
      const cb = el('input');
      cb.type = 'checkbox'; cb.checked = o.on; cb.title = 'Vigilar esta salida';
      cb.onchange = () => post({ accion: 'config', salida: o.id, on: cb.checked });
      const name = el('button', 'fbn');
      name.type = 'button';
      name.append(el('b', '', o.nombre), el('small', '', o.sub || ''));
      if (on && o.id === A.actual) name.append(el('i', 'live'));
      name.onclick = () => { fbdVista = fbdVista === o.id ? null : o.id; lastKey = ''; };
      const slots = el('div', 'slots6');
      for (const bd of o.bandas) {
        const sl = el('button', 'sl ' + bd.tipo);
        sl.type = 'button';
        if (bd.tipo === 'muesca') {
          sl.append(el('b', '', khz(bd.f)), el('span', '', bd.g.toFixed(0)));
          sl.title = `Muesca del detector: ${hzf(bd.f)}, ${bd.g} dB, Q 10. Toca para quitarla.`;
          sl.onclick = () => post({ accion: 'quitar', salida: o.id, banda: bd.n });
        } else {
          sl.append(el('span', '', bd.tipo === 'usada' ? 'EQ' : ''));
          sl.title = bd.tipo === 'usada' ? `Banda ${bd.n}: la estás usando tú (no se toca)` : `Banda ${bd.n}: libre`;
          sl.disabled = true;
        }
        slots.append(sl);
      }
      const rb = el('button', 'sm rob', 'Ring-out');
      rb.type = 'button';
      rb.disabled = roOn;
      rb.title = 'Asistente paso a paso: busca los acoples de esta salida y los corta';
      rb.onclick = () => openRingout(o.id);
      r.append(cb, name, slots, rb);
      // Acoples pendientes de esta salida (modo Proponer)
      for (const e of lista.filter((x) => x.salida === o.id && (x.estado === 'pendiente' || x.estado === 'persiste'))) {
        const p = el('div', 'fbp');
        const c = el('button', 'primary sm', e.estado === 'persiste' ? 'Más hondo' : 'Cortar');
        const i = el('button', 'sm', 'Ignorar');
        c.type = i.type = 'button';
        c.onclick = () => post({ accion: 'cortar', id: e.id });
        i.onclick = () => post({ accion: 'ignorar', id: e.id });
        p.append(el('span', '', `⚠ ${hzf(e.f)}${e.estado === 'persiste' ? ' sigue' : ''}`), c, i);
        r.append(p);
      }
      rows.append(r);
    }
  };
  fbdPaint = paint;
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(paint);
}
let fbdPaint = null;
$('btnFbd').onclick = openFbd;
const fbdButton = () => $('btnFbd').classList.toggle('on', !!S.acoples.activo);
XR.on('acoples', fbdButton);
XR.on('structure', fbdButton);
$('fbdDlg').addEventListener('close', () => (fbdPaint = null));
setInterval(() => { if (fbdPaint && $('fbdDlg').open) fbdPaint(); }, 150);
