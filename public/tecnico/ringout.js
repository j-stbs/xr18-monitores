// Asistente de ring-out. Cuatro pasos: elegir la salida, preparar la sala, escuchar (el servidor sube el fader y corta) y resultado.
import { ui } from './estado.js';
import { box, param } from './controles.js';
import { hzf, sdb } from './textos.js';
import { drawEq } from './graficas.js';

const { S, el, $, clamp } = XR;
const { preguntar } = XRDialogo;

const PASOS_RO = ['Salida', 'Preparar', 'Escuchar', 'Resultado'];
// Lo que hay que confirmar a mano. Se recuerda mientras la página esté abierta: al pasar a otra salida sigue marcado.
const CONFIRMA_RO = [
  ['silencio', 'La música está parada y nadie habla ni canta'],
  ['micros', 'Los micrófonos están abiertos y en su sitio, como en el servicio'],
  ['aviso', 'Avisé a la gente: puede pitar unos segundos. Nadie lleva los in-ears puestos'],
];
const roW = { paso: 0, salida: null, listo: new Set(), auto: true, error: '' };
export function openRingout(id) {
  const dlg = $('roDlg');
  const post = (o) => XR.post('api/acoples', o);
  const RO = () => S.acoples.ringout || null;
  const salida = () => (S.acoples.salidas || []).find((o) => o.id === roW.salida);
  const marcha = () => !!RO() && RO().fase !== 'fin';
  if (RO()) roW.salida = RO().salida;
  else if (id) { roW.salida = id; roW.paso = 1; } else roW.paso = 0;
  roW.error = '';

  dlg.innerHTML = '';
  const head = el('div', 'chhead'), pasos = el('ol', 'ropasos'), body = el('div', 'tabbody robody'), pie = el('div', 'ropie');
  const cerrar = el('button', 'step x', '✕');
  cerrar.type = 'button'; cerrar.title = 'Cerrar (Esc)'; cerrar.setAttribute('aria-label', 'Cerrar');
  cerrar.onclick = () => dlg.close();
  PASOS_RO.forEach((t, i) => { const li = el('li'); li.append(el('b', '', String(i + 1)), el('span', '', t)); pasos.append(li); });
  head.append(el('strong', '', 'Ring-out'), pasos, el('span', 'sp'), cerrar);
  dlg.append(head, body, pie);
  const bot = (t, clase, fn) => { const b = el('button', clase, t); b.type = 'button'; b.onclick = fn; return b; };
  const titulo = (t, sub) => { const h = el('h2', '', t); if (sub) h.append(el('small', '', sub)); return h; };
  const nombreSal = (o) => o.nombre + (o.sub ? ' · ' + o.sub : '');

  const VISTAS = [
    // 1. Elegir la salida
    () => {
      body.append(titulo('¿Qué salida vas a afinar?'),
        el('p', 'note', 'El ring-out busca las frecuencias que acoplan en un altavoz y las corta, para poder subir más el volumen sin pitidos. Se hace con una salida cada vez. Los in-ears no lo necesitan: no acoplan por el aire.'));
      const g = el('div', 'rosal');
      body.append(g);
      let k = '';
      return () => {
        const L = S.acoples.salidas || [], nk = JSON.stringify([L.map((o) => [o.id, o.nombre, o.sub, o.libres, o.geq, o.silenciada, o.hecho]), roW.salida]);
        if (nk === k) return;
        k = nk;
        g.innerHTML = '';
        for (const o of L) {
          const c = bot('', 'rosb' + (o.id === roW.salida ? ' sel' : '') + (o.hecho ? ' ok' : ''), () => { roW.salida = o.id; roW.paso = 1; render(); });
          const est = o.hecho ? `Hecho a las ${new Date(o.hecho.t).toLocaleTimeString(XR.idioma, { hour: '2-digit', minute: '2-digit' })}`
            : o.silenciada ? 'En mute' : o.geq ? 'Con EQ gráfica' : `${o.libres} de 6 bandas libres`;
          c.append(el('b', '', o.nombre), el('span', '', o.sub || (o.id === 'lr' ? 'Altavoces de la sala' : '')), el('small', '', est));
          g.append(c);
        }
      };
    },
    // 2. Preparar
    () => {
      const o0 = salida();
      if (!o0) { roW.paso = 0; return VISTAS[0](); }
      body.append(titulo('Prepara la sala', nombreSal(o0)));
      const cols = el('div', 'rocols'), a = el('section'), b = el('section');
      const auto = el('div', 'rochk');
      a.append(el('h3', '', 'La app comprueba'), auto);
      const conf = el('div', 'rochk');
      b.append(el('h3', '', 'Confirma tú'), conf);
      for (const [k, t] of CONFIRMA_RO) {
        const lab = el('label', 'roc'), cb = el('input');
        cb.type = 'checkbox'; cb.checked = roW.listo.has(k);
        cb.onchange = () => { cb.checked ? roW.listo.add(k) : roW.listo.delete(k); ui.pintaRingout?.(); };
        lab.append(cb, el('span', '', t));
        conf.append(lab);
      }
      const seg = el('div', 'seg'), nota = el('p', 'note');
      const modo = () => {
        seg.innerHTML = '';
        for (const [v, t] of [[true, 'La app'], [false, 'Yo, a mano']]) seg.append(bot(t, roW.auto === v ? 'sel' : '', () => { roW.auto = v; modo(); }));
        nota.textContent = roW.auto ? 'Sube 1 dB cada poco. En cada acople corta, baja 4 dB y sigue. Puedes parar cuando quieras.' : 'Tú subes el fader despacio, en la app o en la consola. La app corta cada acople.';
      };
      modo();
      b.append(el('h3', '', '¿Quién sube el volumen?'), seg, nota);
      cols.append(a, b);
      const err = el('p', 'note err');
      body.append(cols, err);
      const ir = bot('Empezar', 'primary gr', async () => {
        ir.disabled = true; roW.error = '';
        const r = await post({ accion: 'ringout', salida: roW.salida, auto: roW.auto });
        if (!r?.ok) roW.error = r?.status === 422 ? 'Esta salida usa la EQ gráfica: pásala a paramétrica para poder cortar.' : r?.status === 423 ? 'Esta salida está en mute.' : r?.status === 409 ? 'Ahora no se puede: hay otro ring-out en marcha o el asistente está escuchando un canal.' : 'No se pudo empezar. Comprueba la conexión y vuelve a probar.';
      });
      pie.append(bot('‹ Otra salida', '', () => { roW.paso = 0; render(); }), ir);
      const fila = () => { const d = el('div', 'roc'), i = el('i'), t = el('span'), h = el('span', 'rob'); d.append(i, t, h); auto.append(d); let k = ''; return (est, txt, arreglo) => { d.className = 'roc ' + est; i.textContent = est === 'ok' ? '✓' : '!'; t.textContent = txt; const nk = arreglo ? arreglo[0] : ''; if (nk !== k) { k = nk; h.innerHTML = ''; if (arreglo) h.append(bot(arreglo[0], 'sm', arreglo[1])); } }; };
      const fEq = fila(), fMute = fila(), fBan = fila(), fNiv = fila(), fFad = fila();
      const medidor = o0.id === 'lr' ? S.meterMap.lr : S.meterMap.bus[Number(o0.id.slice(1)) - 1];
      let niv = -90;
      return () => {
        const o = salida();
        if (!o) return;
        fEq(o.geq ? 'mal' : 'ok', o.geq ? 'Usa la EQ gráfica: ahí no se pueden poner cortes estrechos' : 'EQ paramétrica', o.geq && ['Cambiar', async () => {
          if (await preguntar({ titulo: '¿Pasar a la EQ paramétrica?', si: 'Cambiar', texto: 'La curva de la EQ gráfica de esta salida dejará de sonar. La consola la guarda: puedes volver a ella en Salidas.' })) XR.send(o.base + '/eq/mode', 0);
        }]);
        fMute(o.silenciada ? 'mal' : 'ok', o.silenciada ? 'La salida está en mute' : 'La salida suena', o.silenciada && ['Quitar el mute', () => XR.send(o.base + '/mix/on', 1)]);
        fBan(o.libres ? o.libres < 3 ? 'ojo' : 'ok' : 'mal', o.libres ? `${o.libres} de 6 bandas de EQ libres para cortar` : 'No quedan bandas de EQ libres en esta salida');
        niv = Math.max(XR.meterDb(medidor), niv - 1);
        fNiv(niv > -40 ? 'ojo' : 'ok', niv > -40 ? `Suena algo por esta salida (${sdb(Math.round(niv)).replace('.0', '')}): para la música` : 'Silencio en la salida');
        const desde = Math.max(XR.toDb(S.state[o.base + '/mix/fader'] ?? 0), -30), techo = Math.min(10, desde + 12);
        fFad('ok', `Empieza en ${sdb(desde)} y sube como mucho hasta ${sdb(techo)}`);
        const faltan = CONFIRMA_RO.filter(([k]) => !roW.listo.has(k)).length;
        ir.disabled = o.geq || o.silenciada || !o.libres || faltan > 0;
        ir.textContent = faltan ? `Confirma ${faltan === 1 ? 'el punto que falta' : `los ${faltan} puntos`}` : 'Empezar';
        err.textContent = roW.error;
      };
    },
    // 3. Escuchar
    () => {
      const R0 = RO(), o = salida(), manual = !R0.auto;
      const fase = el('div', 'rofase'), luz = el('i'), ft = el('b'), fd = el('span');
      fase.append(luz, ft, fd);
      const num = el('div', 'ronum'), nv = el('b'), nt = el('span', '', 'Fader de la salida');
      num.append(nv, nt);
      const bar = el('div', 'robar'), fill = el('i');
      bar.append(fill);
      const pie2 = el('p', 'note');
      const cv = el('canvas', 'graph fbg'), ac = el('div', 'roac');
      body.append(titulo(manual ? 'Sube tú el fader, despacio' : 'Buscando acoples', nombreSal(R0)), fase, num, bar, pie2);
      const faderMano = box(param('Fader', R0.fader, (x) => x, (x) => XR.fmtDb(x) + ' dB', 0.75));
      body.append(faderMano, el('h3', '', 'Acoples cortados'), ac, cv);
      const stop = bot('Parar', 'peligro gr', () => post({ accion: 'ringout-parar' }));
      pie.append(stop);
      let k = '', marcas = '';
      return () => {
        const R = RO();
        if (!R) return;
        const lo = R.desde - 4, pc = (d) => clamp((d - lo) / (R.techo - lo)) * 100, ult = R.acoples.at(-1), enMano = R.fase === 'manual' || !R.auto;
        fill.style.width = pc(R.actual) + '%';
        nv.textContent = sdb(R.actual);
        const nk = JSON.stringify([R.fase, R.aviso, R.acoples, R.auto]);
        if (o) drawEq(cv, o.base, { nb: 6, canal: 'o:' + o.id, sinPuntos: true, marcas: R.acoples.slice(-1).map((a) => ({ f: a.f, color: '#ff4d4f', texto: hzf(a.f) })) });
        if (nk === k) return;
        k = nk;
        fase.className = 'rofase ' + R.fase;
        ft.textContent = { subiendo: 'Subiendo', pausa: 'Acople cortado', manual: 'Escuchando' }[R.fase] || '';
        fd.textContent = R.aviso || (R.fase === 'pausa' && ult ? `${hzf(ult.f)}${ult.g != null ? `: ${sdb(ult.g)}` : ''}. El fader bajó 4 dB; sigue en un momento.`
          : R.fase === 'manual' ? 'Sube el fader poco a poco. Pulsa Terminar cuando tengas el volumen que necesitas.' : 'Silencio, por favor. Micrófonos abiertos.');
        faderMano.hidden = !enMano;
        stop.textContent = enMano ? 'Terminar' : 'Parar';
        stop.className = (enMano ? 'primary' : 'peligro') + ' gr';
        pie2.textContent = `Tu nivel de antes: ${sdb(R.antes)} (línea blanca) · tope de la prueba: ${sdb(R.techo)} · líneas rojas: acoples`;
        const mk = JSON.stringify(R.acoples);
        if (mk === marcas) return;
        marcas = mk;
        bar.querySelectorAll('.mk').forEach((m) => m.remove());
        const linea = (d, clase, t) => { const m = el('b', 'mk ' + clase); m.style.left = pc(d) + '%'; m.title = t; bar.append(m); };
        linea(R.antes, 'antes', 'Nivel de antes');
        ac.innerHTML = '';
        for (const a of R.acoples) {
          linea(a.db, '', `Acople ${hzf(a.f)} a ${sdb(a.db)}`);
          ac.append(el('b', '', `${hzf(a.f)}${a.g != null && a.estado !== 'sin-bandas' ? ` → ${sdb(a.g)}` : ''}`));
        }
        if (!R.acoples.length) ac.append(el('span', 'note', 'Ninguno todavía.'));
      };
    },
    // 4. Resultado
    () => {
      const R = RO(), nm = new Set(R.acoples.filter((a) => a.banda).map((a) => a.banda)).size;
      const MOT = {
        tope: 'Llegó al tope de la prueba.', suficiente: `Con ${R.maxMuescas} cortes ya basta: más ganan muy poco y dejan la voz hueca. Si necesitas más volumen, recoloca el monitor o los micrófonos.`,
        'sin-bandas': 'No quedan bandas libres en la EQ de esta salida para más cortes.', limite: 'Un acople siguió con el corte más hondo permitido (Prof. máx. en Acoples).',
        cancelado: 'Lo paraste antes de terminar.', terminado: '', parado: 'Se apagó el detector.',
        'sin-datos': 'Dejó de llegar el analizador de la consola y sin él no se oyen los acoples. Revisa la conexión y repite la prueba.',
      };
      body.append(titulo(['cancelado', 'parado', 'sin-datos'].includes(R.motivo) ? 'Ring-out detenido' : R.ganado > 0 ? 'Listo: la salida aguanta más volumen' : nm ? 'Listo: acople cortado' : 'Listo: no hay acoples que cortar', nombreSal(R)));
      const g = el('div', 'rores'), dato = (v, t, c = '') => { const d = el('div', c); d.append(el('b', '', v), el('span', '', t)); g.append(d); };
      if (R.ganado > 0) dato(sdb(R.ganado), 'de volumen ganado antes de acoplar' + (R.exacto ? '' : ' (como mínimo)'), 'ok');
      else if (R.acoples.length) dato(sdb(R.margen), 'entre tu nivel de antes y el acople');
      else dato(sdb(R.margen), 'de margen sin acoplar', 'ok');
      dato(String(nm), nm === 1 ? 'acople cortado' : 'acoples cortados');
      dato(sdb(R.final), 'nivel en que queda el fader');
      body.append(g);
      if (R.acoples.length) {
        const ac = el('div', 'roac');
        for (const a of R.acoples) ac.append(el('b', '', `${hzf(a.f)}${a.g != null && a.estado !== 'sin-bandas' ? ` → ${sdb(a.g)}` : ' sin cortar'}`));
        body.append(ac);
      }
      if (MOT[R.motivo]) body.append(el('p', 'note', MOT[R.motivo]));
      if (R.acoples.length) body.append(el('p', 'note' + (R.margen < R.colchon ? ' warn' : ''), R.margen < R.colchon
        ? `Tu nivel de antes (${sdb(R.antes)}) queda solo ${R.margen.toFixed(1)} dB por debajo del acople. Lo prudente son ${R.colchon} dB, por eso el fader queda más bajo.`
        : `Tu nivel de antes (${sdb(R.antes)}) queda ${R.margen.toFixed(1)} dB por debajo ${R.exacto ? 'del acople' : 'de lo probado'}: hay margen.`));
      const niv = el('div', 'row');
      if (R.final !== R.antes) niv.append(bot(`Volver a mi nivel (${sdb(R.antes)})`, '', () => post({ accion: 'ringout-nivel', db: R.antes })));
      if (R.acoples.length && R.seguro !== R.final && R.seguro < R.limite) niv.append(bot(`Dejar en ${sdb(R.seguro)}, el máximo prudente`, '', () => post({ accion: 'ringout-nivel', db: R.seguro })));
      if (nm) niv.append(bot('Quitar estos cortes', '', async () => {
        if (await preguntar({ titulo: '¿Quitar los cortes de esta salida?', si: 'Quitar', peligro: true, texto: 'La EQ vuelve a quedar sin las muescas del detector. Tu propia EQ no cambia.' })) { await post({ accion: 'limpiar', salida: R.salida }); await post({ accion: 'ringout-cerrar' }); roW.paso = 1; }
      }));
      if (niv.children.length) body.append(niv);
      body.append(el('p', 'note', 'Compruébalo con la voz real: que alguien hable y cante por los micrófonos. Si mueves altavoces o micrófonos, repite el ring-out.'));
      const seguir = (paso) => async () => { await post({ accion: 'ringout-cerrar' }); roW.paso = paso; roW.error = ''; S.acoples.ringout = null; render(); };
      pie.append(bot('Repetir', '', seguir(1)), bot('Otra salida', '', seguir(0)), bot('Terminar', 'primary gr', async () => { await post({ accion: 'ringout-cerrar' }); dlg.close(); }));
      return () => {};
    },
  ];
  let vista = -1, pinta = null, clave = '';
  const toca = () => (marcha() ? 2 : RO() ? 3 : Math.min(roW.paso, 1));
  const render = () => {
    vista = toca();
    clave = vista === 3 ? JSON.stringify(RO()) : '';
    body.innerHTML = ''; pie.innerHTML = '';
    pinta = XR.ambito('ringout', () => VISTAS[vista]());
    [...pasos.children].forEach((li, i) => { li.className = i === vista ? 'act' : i < vista ? 'hecho' : ''; if (i === vista) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); });
    body.scrollTop = 0;
    pinta();
  };
  ui.pintaRingout = (todo) => { if (todo === true || toca() !== vista || (vista === 3 && JSON.stringify(RO()) !== clave)) render(); else pinta?.(); };
  if (!dlg.open) dlg.showModal();
  render();
}
// Cerrar el asistente con la prueba en marcha la para: nadie se queda con el volumen subiendo sin verlo.
$('roDlg').addEventListener('close', () => {
  ui.pintaRingout = null; XR.soltar('ringout');
  const R = S.acoples.ringout;
  if (R) (R.fase !== 'fin' ? XR.post('api/acoples', { accion: 'ringout-parar' }) : Promise.resolve()).then(() => XR.post('api/acoples', { accion: 'ringout-cerrar' }));
});
setInterval(() => { if (ui.pintaRingout && $('roDlg').open) ui.pintaRingout(); }, 120);
