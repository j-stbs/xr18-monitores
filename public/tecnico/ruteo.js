// Ruteo, como In/Out de X AIR Edit.
import { vistas } from './estado.js';
import { closeBtn, rowOf } from './controles.js';
import { barra, fuenteUn, nombreCh, pintaBarra, RT, UNX } from './usb.js';
import { openGrabar } from './grabar.js';

const { S, el, $ } = XR;
const { preguntar } = XRDialogo;

// Pestañas: de qué entrada toma cada canal, envíos y retornos USB, Ultranet, salidas Aux, Main y auriculares.
let unTimer = null, ruteoTab = 'entradas';
const RUTEO_TABS = [['entradas', 'Entradas'], ['usb', 'USB'], ['ultranet', 'Ultranet'], ['aux', 'Salidas Aux'], ['main', 'Main y auriculares']];
// Rellena un select con [{v, txt, grupo?}] (con optgroups si hay grupos).
const llenar = (sel, ops) => {
  sel.innerHTML = '';
  let grupo = null, og = sel;
  for (const o of ops) {
    if (o.grupo && o.grupo !== grupo) { grupo = o.grupo; og = el('optgroup'); og.label = grupo; sel.append(og); }
    og.append(new Option(o.txt, o.v));
  }
};
// Pone en el select el valor de la consola (vacío si aún no ha respondido). Devuelve si lo tenía.
const ponValor = (sel, addr) => {
  const v = S.state[addr];
  if (document.activeElement !== sel) { sel.value = v ?? ''; if (v === undefined || sel.value === '') sel.selectedIndex = -1; }
  return v !== undefined;
};
// Envía al cambiar; si `confirmar` dice que no, vuelve al valor de la consola.
const alCambiar = (sel, addr, confirmar) => {
  sel.onchange = async () => {
    const v = Number(sel.value);
    if (confirmar && !await confirmar(v)) { sel.value = S.state[addr] ?? ''; sel.blur(); return; }
    XR.send(addr, v);
    sel.blur();
  };
};
const cabecera = (cols, clase) => { const c = el('div', 'unfila cab ' + (clase || '')); c.append(...cols.map((t) => el('span', '', t))); return c; };
const avisoSinRespuesta = (aviso, faltan, total, que) => {
  aviso.hidden = !(faltan === total && S.connected);
  aviso.textContent = `La consola no ha respondido a ${que}. Si sigue así, ejecuta las pruebas con la consola (npm run probar) y envía el informe.`;
};
const opsFuentes = (lista) => lista.map((fu) => ({ v: fu.v, grupo: fu.grupo, txt: fuenteUn(fu.v) }));
const opsPuntos = () => UNX.PUNTOS.map((t, i) => ({ v: i, txt: t }));
const nombreCanal = (c) => (nombreCh(c) ? `${c} · ${nombreCh(c)}` : 'Canal ' + c);

// Salidas con fuente y punto (USB, Ultranet, Aux): una fila por salida.
function tablaSalidas({ n, etiqueta, dir, fuentes, medidor, que }) {
  const aviso = el('p', 'warn'); aviso.hidden = true;
  const lista = el('div', 'unlista');
  lista.append(cabecera(['Sal.', 'Fuente', 'Punto', 'Nivel', '']));
  const filas = [];
  for (let k = 1; k <= n; k++) {
    const fila = el('div', 'unfila');
    const src = el('select'), pos = el('select', 'unpos');
    src.title = `Fuente de ${etiqueta(k)}`; pos.title = `Punto de la señal de ${etiqueta(k)}`;
    const b = barra();
    alCambiar(src, dir(k, 'src')); alCambiar(pos, dir(k, 'pos'));
    fila.append(el('b', '', String(k)), src, pos, b.bar, b.txt);
    lista.append(fila);
    filas.push({ k, src, pos, ...b });
  }
  return {
    nodos: [aviso, lista],
    opciones() { for (const r of filas) { if (document.activeElement === r.src) continue; llenar(r.src, opsFuentes(fuentes)); if (!r.pos.options.length) llenar(r.pos, opsPuntos()); } },
    valores() {
      let faltan = 0;
      for (const r of filas) { if (!ponValor(r.src, dir(r.k, 'src'))) faltan++; ponValor(r.pos, dir(r.k, 'pos')); }
      avisoSinRespuesta(aviso, faltan, n, que);
    },
    niveles() { const m = S.ultranet || []; for (const r of filas) pintaBarra(r, m[medidor(r.k)]); },
  };
}
const botonRt = (txt, titulo, fn) => { const b = el('button', '', txt); b.type = 'button'; b.title = titulo; b.onclick = fn; return b; };
const ayudaDe = (...ps) => { const d = el('details', 'fbhelp'); d.append(el('summary', '', 'Cómo se usa'), ...ps.map((p) => el('p', 'note', p))); return d; };

const PESTANAS_RUTEO = {
  entradas() {
    const aviso = el('p', 'warn'); aviso.hidden = true;
    const lista = el('div', 'unlista');
    lista.append(cabecera(['Canal', 'Entrada', 'Usa', 'Retorno USB', 'Nivel'], 'ent'));
    const filas = [];
    const usaOps = [{ v: 0, txt: 'Su entrada' }, { v: 1, txt: 'Retorno USB' }];
    const usbOps = Array.from({ length: 18 }, (_, i) => ({ v: i, txt: 'USB ' + (i + 1) }));
    const conSenal = (meter) => XR.meterDb([meter]) > -50;
    for (let c = 1; c <= 16; c++) {
      const fila = el('div', 'unfila ent');
      const nom = el('b', 'unnom'), ins = el('select'), usa = el('select'), rtn = el('select');
      ins.title = `Entrada del canal ${c}`; usa.title = `El canal ${c} toma su entrada o un retorno USB`; rtn.title = `Retorno USB del canal ${c}`;
      llenar(ins, UNX.ENTRADAS); llenar(usa, usaOps); llenar(rtn, usbOps);
      const b = barra();
      const quien = () => nombreCanal(c);
      // Cambiar de dónde toma un canal que suena lo deja de oír al momento: se pregunta antes.
      const pregunta = (que) => !conSenal(c - 1) || preguntar({ titulo: `¿${que}?`, si: 'Cambiar', texto: `${quien()} tiene señal ahora. Dejará de sonar lo que entra por este canal.` });
      alCambiar(ins, RT.canal.insrc(c), (v) => pregunta(`Cambiar su entrada a «${UNX.ENTRADAS[v]?.txt}»`));
      alCambiar(usa, RT.canal.rtnsw(c), (v) => pregunta(v ? 'Pasar a tomar el retorno USB (lo que manda el ordenador)' : 'Volver a su entrada'));
      alCambiar(rtn, RT.canal.rtnsrc(c), () => S.state[RT.canal.rtnsw(c)] !== 1 || pregunta('Cambiar el retorno USB'));
      fila.append(nom, ins, usa, rtn, b.bar);
      lista.append(fila);
      filas.push({ c, nom, ins, usa, rtn, ...b });
    }
    // Aux (Línea 17/18): entrada Aux o un par de retornos USB.
    const faux = el('div', 'unfila ent');
    const auxUsa = el('select'), auxRtn = el('select'), bAux = barra();
    llenar(auxUsa, [{ v: 0, txt: 'Entrada Aux' }, { v: 1, txt: 'Retorno USB' }]);
    llenar(auxRtn, UNX.PARES_USB.map((t, i) => ({ v: i, txt: t })));
    auxUsa.title = 'El canal Aux toma la entrada Aux (17/18) o un par de retornos USB'; auxRtn.title = 'Par de retornos USB del canal Aux';
    alCambiar(auxUsa, RT.aux_rtn.rtnsw, (v) => !(conSenal(16) || conSenal(17)) || preguntar({ titulo: v ? '¿Pasar a tomar un retorno USB?' : '¿Volver a la entrada Aux?', si: 'Cambiar', texto: 'El canal Aux tiene señal ahora. Dejará de sonar lo que entra por este canal.' }));
    alCambiar(auxRtn, RT.aux_rtn.rtnsrc);
    faux.append(el('b', 'unnom', 'Aux · ' + (S.state['/rtn/aux/config/name'] || 'L/R')), el('span', 'note', 'Línea 17/18'), auxUsa, auxRtn, bAux.bar);
    lista.append(faux);
    return {
      nodos: [el('p', 'note', 'De qué entrada física toma cada canal, o si toma lo que manda el ordenador por USB (para ensayar con una grabación, «virtual soundcheck»).'),
        el('p', 'note', 'Por confirmar con tu consola: «Línea 17/18» y «Apagada». Hasta pasar las pruebas (npm run probar), no las uses en un canal que haga falta.'), aviso, lista,
        ayudaDe('Entrada: qué conector de la consola entra en el canal. De fábrica, el canal 1 toma la entrada 1, y así. Si un cable va a otro conector, cámbialo aquí en vez de mover el cable.',
          'Usa «Retorno USB» para que el canal suene con la pista que manda el ordenador (graba primero el ensayo por USB). Vuelve a «Su entrada» antes del servicio.',
          'Si el canal tiene señal, la app pregunta antes de cambiar: dejaría de sonar lo que entra ahora.')],
      opciones() { for (const r of filas) r.nom.textContent = nombreCanal(r.c); },
      valores() {
        let faltan = 0;
        for (const r of filas) {
          if (!ponValor(r.ins, RT.canal.insrc(r.c))) faltan++;
          ponValor(r.usa, RT.canal.rtnsw(r.c)); ponValor(r.rtn, RT.canal.rtnsrc(r.c));
          const usb = S.state[RT.canal.rtnsw(r.c)] === 1;
          r.ins.disabled = usb; r.rtn.disabled = !usb;
        }
        ponValor(auxUsa, RT.aux_rtn.rtnsw); ponValor(auxRtn, RT.aux_rtn.rtnsrc);
        auxRtn.disabled = S.state[RT.aux_rtn.rtnsw] !== 1;
        avisoSinRespuesta(aviso, faltan, 16, 'las entradas de los canales');
      },
      niveles() { for (const r of filas) pintaBarra(r, XR.meterDb([r.c - 1])); pintaBarra(bAux, Math.max(XR.meterDb([16]), XR.meterDb([17]))); },
      medidores: false, // los de los canales ya llegan siempre
    };
  },
  usb() {
    const t = tablaSalidas({ n: RT.usb.n, etiqueta: (k) => `el envío USB ${k}`, dir: RT.usb.dir, fuentes: UNX.USB_FUENTES, medidor: RT.usb.medidor, que: 'los envíos USB' });
    const grabar = botonRt('Grabar por USB, paso a paso…', 'Prepara la consola para grabar un archivo por canal', () => { $('unDlg').close(); openGrabar(); });
    t.nodos = [el('p', 'note', 'Qué manda la consola al ordenador por cada uno de los 18 canales USB (para grabar). Los retornos USB que llegan del ordenador se eligen en la pestaña Entradas.'),
      ...t.nodos, rowOf(grabar),
      ayudaDe('Para grabar canal a canal, usa «Grabar por USB, paso a paso»: pone los canales 1–16 en USB 1–16 y Main L/R en 17/18, y al terminar devuelve el ruteo que había.',
        'En el ordenador, la XR18 aparece como tarjeta de sonido de 18 entradas. Los niveles de la derecha son los que salen por cada canal USB.')];
    return t;
  },
  ultranet() {
    const t = tablaSalidas({ n: UNX.SALIDAS, etiqueta: (k) => `la salida Ultranet ${k}`, dir: UNX.dir, fuentes: UNX.FUENTES, medidor: UNX.MEDIDOR_SALIDA, que: 'el ruteo Ultranet' });
    const preajuste = botonRt('Preajuste in-ears', 'Mezclas 1–6 en las salidas 1–6 y Main L/R en 7–8, después del fader', async () => {
      if (!await preguntar({ titulo: '¿Aplicar el preajuste de in-ears?', si: 'Aplicar', texto: 'Mezcla 1–6 en las salidas 1–6 y Main L/R en las salidas 7–8. Las salidas 9–16 no cambian.' })) return;
      for (const p of UNX.PREAJUSTE_INEARS) { XR.send(UNX.dir(p.salida, 'src'), p.src); XR.send(UNX.dir(p.salida, 'pos'), p.pos); }
    });
    t.nodos = [el('p', 'note', 'Qué sale por cada una de las 16 salidas Ultranet de la consola: las 16 salidas XLR de una Midas DN4816-O o los canales de un mezclador personal P16. Las mezclas de los músicos siguen siendo Mezcla 1–6: aquí solo eliges por dónde salen.'),
      ...t.nodos, rowOf(preajuste),
      ayudaDe('Conecta un cable de red (Cat5e o mejor) del puerto ULTRANET de la XR18 a la entrada Ultranet de la DN4816-O. La salida 1 de esta tabla es la salida XLR 1 de la caja, y así hasta la 16. Comprueba en el manual de la DN4816-O cómo se alimenta cuando no va por StageCONNECT.',
        'Para los in-ears inalámbricos, lleva cada Mezcla a una salida (el preajuste lo hace) y conecta ahí los transmisores. Lo que los músicos ajustan en su móvil sale igual por esas salidas.',
        'Punto: para un canal, dónde se toma la señal. «Antes del fader» no cambia al mover el fader del Main; «con mute» se calla si silencias el canal. Los niveles de la derecha son los de cada salida.')];
    return t;
  },
  aux() {
    const t = tablaSalidas({ n: RT.aux.n, etiqueta: (k) => `la salida Aux ${k}`, dir: RT.aux.dir, fuentes: UNX.FUENTES, medidor: RT.aux.medidor, que: 'las salidas Aux' });
    const fabrica = botonRt('Mezclas 1–6 (de fábrica)', 'Mezcla 1–6 en las salidas Aux 1–6, después del fader', async () => {
      if (!await preguntar({ titulo: '¿Volver a las mezclas de fábrica?', si: 'Aplicar', texto: 'Mezcla 1–6 en las salidas Aux 1–6, después del fader de cada mezcla.' })) return;
      for (let k = 1; k <= 6; k++) { XR.send(RT.aux.dir(k, 'src'), 25 + k); XR.send(RT.aux.dir(k, 'pos'), UNX.POST); }
    });
    t.nodos = [el('p', 'note', 'Qué sale por las 6 salidas XLR «Aux Out» de la parte de atrás. De fábrica, cada una saca su Mezcla (monitores de los músicos): si un músico no se oye, comprueba aquí que su salida tiene su mezcla.'),
      ...t.nodos, rowOf(fabrica),
      ayudaDe('Las mezclas que ajustan los músicos en el móvil son Mezcla 1–6. Si la salida Aux 3 saca otra cosa, el músico conectado ahí no oirá sus cambios.',
        'Puedes sacar por una salida Aux, por ejemplo, Main L/R para un altavoz de retardo o una grabadora, o un canal suelto. Los niveles de la derecha son los de cada salida.')];
    return t;
  },
  main() {
    const lista = el('div', 'unlista');
    lista.append(cabecera(['Salida', 'Fuente', 'Nivel', ''], 'mainr'));
    const filas = [{ k: 1, nom: 'Main L/R (salidas principales)' }, { k: 2, nom: 'Auriculares' }].map((r) => ({ ...r, sel: el('select'), ...barra() }));
    const ops = UNX.MAIN_FUENTES.map((t, i) => ({ v: i, txt: t }));
    for (const r of filas) {
      llenar(r.sel, ops);
      r.sel.title = 'Fuente de ' + r.nom;
      alCambiar(r.sel, RT.main.dir(r.k), r.k === 1 ? (v) => v === 0 || preguntar({ titulo: `¿Sacar «${UNX.MAIN_FUENTES[v]}» por el Main?`, si: 'Cambiar', peligro: true, texto: 'La sala dejará de oír la mezcla principal.' }) : null);
      const fila = el('div', 'unfila mainr');
      fila.append(el('b', 'unnom', r.nom), r.sel, r.bar, r.txt);
      lista.append(fila);
    }
    return {
      nodos: [el('p', 'note', 'Qué sale por las salidas principales (Main L/R) y por los auriculares. Lo normal es Main LR en las dos; los auriculares pueden seguir al solo con «Monitor (solo)».'), lista,
        ayudaDe('«Monitor (solo)» saca lo que esté en solo. Un par USB saca lo que manda el ordenador, sin pasar por la mezcla: útil para música de fondo directa, pero sin control de volumen desde la app.')],
      valores() { for (const r of filas) ponValor(r.sel, RT.main.dir(r.k)); },
      niveles() { const m = S.ultranet || []; for (const r of filas) pintaBarra(r, Math.max(m[RT.main.medidor[r.k - 1][0]] ?? -128, m[RT.main.medidor[r.k - 1][1]] ?? -128)); },
    };
  },
};

export function openRuteo(tab) {
  if (tab) ruteoTab = tab;
  const dlg = $('unDlg');
  dlg.innerHTML = '';
  const f = el('div', 'dbody');
  const tabs = el('div', 'tabs ruteotabs');
  for (const [k, t] of RUTEO_TABS) {
    const b = el('button', k === ruteoTab ? 'sel' : '', t);
    b.type = 'button';
    b.onclick = () => openRuteo(k);
    tabs.append(b);
  }
  const p = PESTANAS_RUTEO[ruteoTab]();
  f.append(el('h2', '', 'Ruteo'), tabs, ...p.nodos, closeBtn(dlg));
  dlg.append(f);
  p.opciones?.(); p.valores(); p.niveles?.();
  vistas.un = p;
  if (!dlg.open) dlg.showModal();
  tabs.querySelector('.sel').scrollIntoView({ inline: 'center', block: 'nearest' }); // en el móvil las pestañas se desplazan
  clearInterval(unTimer);
  // Las salidas mandan sus niveles solo mientras la página los pide; los canales, siempre.
  if (p.medidores === false) { unTimer = setInterval(() => dlg.open && p.niveles(), 250); return; }
  const pedir = () => { if (dlg.open) XR.post('api/ultranet', {}); };
  pedir();
  unTimer = setInterval(pedir, 4000);
}
$('unDlg').addEventListener('close', () => { clearInterval(unTimer); vistas.un = null; S.ultranet = []; });
XR.on('ultranet', () => vistas.un?.niveles?.());
const RUTEO_RE = /^\/routing\/|\/(config\/(insrc|rtnsrc|name)|preamp\/rtnsw)$/;
XR.on('update', (d) => { if (vistas.un && Object.keys(d).some((a) => RUTEO_RE.test(a))) { vistas.un.opciones?.(); vistas.un.valores(); } });
XR.on('structure', () => { if (vistas.un) { vistas.un.opciones?.(); vistas.un.valores(); } });
