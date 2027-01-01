// Grabar por USB, paso a paso.
import { vistas } from './estado.js';
import { closeBtn, rowOf } from './controles.js';
import { hora } from './textos.js';
import { barra, fuenteUn, nombreCh, pintaBarra, RT, UNX } from './usb.js';

const { S, el, $ } = XR;

let recTimer = null, recSO = /Win/.test(navigator.userAgent) ? 'win' : 'mac', recModo = 'eq';
const recTiempo = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].slice(s >= 3600 ? 0 : 1).map((n) => String(n).padStart(2, '0')).join(':');
export function openGrabar() {
  const dlg = $('recDlg');
  dlg.innerHTML = '';
  recModo = UNX.modoGrabar(S.state) || recModo;
  let ocupado = false, error = '', errorG = '';
  const f = el('div', 'dbody rec');
  const nota = (...t) => { const p = el('p', 'note'); p.append(...t); return p; };
  const elegir = (ops, valor, fn) => {
    const s = el('div', 'seg');
    for (const [k, t] of ops) { const b = el('button', '', t); b.type = 'button'; b.dataset.k = k; b.onclick = () => { fn(k); pinta(); }; s.append(b); }
    s.marcar = () => { for (const b of s.children) { b.classList.toggle('sel', b.dataset.k === valor()); b.setAttribute('aria-pressed', b.dataset.k === valor()); } };
    return s;
  };
  const llamar = async (url, cuerpo) => {
    const r = await XR.post(url, cuerpo).catch(() => null);
    return r?.ok ? '' : (r && (await r.json().catch(() => ({}))).error) || 'Sin conexión con el servidor.';
  };

  // Qué se graba (vale para el botón y para los pasos)
  const modos = el('div', 'opciones');
  for (const [k, t, d] of [['eq', 'Después de la EQ', 'Con la EQ de cada canal. Suena más hecho, pero la EQ ya no se puede quitar.'], ['crudo', 'Sin procesar', 'Tal como entra cada micrófono. Para mezclar después desde cero.']]) {
    const b = el('button', 'opcion'); b.type = 'button'; b.dataset.k = k;
    b.append(el('b', '', t), el('small', '', d));
    b.onclick = () => { recModo = k; error = ''; pinta(); };
    modos.append(b);
  }

  // Botón rápido: graba el Mac donde está la app
  const rapido = el('div', 'rapido'), bRec = el('button', 'brec'), rTx = el('div', 'rtx'), rT = el('b'), rS = el('small');
  bRec.type = 'button';
  bRec.append(el('i'), el('span'));
  rTx.append(rT, rS);
  rapido.append(bRec, rTx);
  bRec.onclick = async () => {
    bRec.disabled = true; errorG = '';
    errorG = await llamar('api/grabar', S.grabacion.fase === 'grabando' ? { accion: 'parar' } : { accion: 'empezar', modo: recModo });
    pinta();
  };
  const errG = el('p', 'warn'), hecho = el('div', 'rechecho');

  // Pasos plegables para grabar con otro programa u otro ordenador
  const pasos = el('div', 'pasos');
  const paso = (titulo, ...nodos) => {
    const d = el('details', 'paso'), s = el('summary'), c = el('div', 'cont');
    s.append(el('i', 'num', String(pasos.children.length + 1)), el('span', '', titulo), el('small', 'res'));
    c.append(...nodos);
    d.append(s, c);
    d.name = 'recpaso'; // al abrir uno se cierra el anterior
    d.addEventListener('toggle', () => { if (d.open && dlg.open) d.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    pasos.append(d);
    return d;
  };
  const so = elegir([['win', 'Windows'], ['mac', 'Mac']], () => recSO, (k) => (recSO = k));
  const cable = nota();
  const p1 = paso('Conecta el ordenador', so, cable);
  const prep = el('button', 'primary'); prep.type = 'button';
  const pedir = async (cuerpo) => { ocupado = true; error = ''; pinta(); error = await llamar('api/grabarusb', cuerpo); ocupado = false; pinta(); };
  prep.onclick = () => pedir({ accion: 'preparar', modo: recModo });
  const err = el('p', 'warn'), nPrep = nota();
  const p2 = paso('Prepara la consola', nPrep, rowOf(prep), err);
  const niv = el('div', 'recniv'), celdas = [];
  for (let k = 1; k <= 18; k++) {
    const c = el('div', 'c'), n = el('span'), b = barra();
    c.append(el('b', '', String(k)), n, b.bar);
    niv.append(c);
    celdas.push({ k, n, ...b });
  }
  paso('Comprueba que llega señal', nota('Que alguien hable o toque: se tiene que mover la barra de su canal. El número es la entrada que verás en el ordenador.'), niv);
  const como = el('div', 'como');
  paso('Graba en el ordenador', como);
  const dev = el('button', '', 'Devolver el ruteo USB'); dev.type = 'button';
  dev.onclick = () => pedir({ accion: 'restaurar' });
  const notaDev = nota();
  paso('Al terminar', notaDev, rowOf(dev));

  const pinta = () => {
    const G = S.grabacion, aqui = !!G.aqui, activa = G.fase !== 'nada';
    const puesto = ocupado || error ? null : UNX.modoGrabar(S.state), antes = S.cfg?.usbAntes;
    const leida = UNX.rutaGrabar('eq').every(([a]) => S.state[a] !== undefined); // recién arrancada, la app aún está leyendo
    so.marcar();
    for (const b of modos.children) { b.classList.toggle('sel', b.dataset.k === recModo); b.setAttribute('aria-pressed', b.dataset.k === recModo); b.disabled = activa; }

    // Botón rápido
    rapido.className = 'rapido ' + G.fase;
    bRec.hidden = !aqui;
    bRec.disabled = !['nada', 'grabando'].includes(G.fase) || (G.fase === 'nada' && (!S.connected || !leida || ocupado));
    bRec.lastChild.textContent = G.fase === 'grabando' ? 'Detener' : 'Grabar';
    const [t1, t2] = !aqui ? ['Graba con otro ordenador', 'El botón Grabar solo aparece cuando el servidor de la app está en un Mac. Sigue los pasos de abajo.']
      : G.fase === 'grabando' ? [recTiempo(G.t || 0), G.mudo > 5 ? 'Llega silencio total: revisa el cable USB y el permiso de micrófono del Mac.' : `Grabando 18 pistas${G.horas != null ? ` · espacio para ${G.horas} h` : ''}`]
      : G.fase === 'preparando' ? ['Preparando…', G.permiso ? 'El Mac pregunta si la app puede usar el micrófono: pulsa Permitir en su pantalla.' : 'La consola y el grabador. La primera vez tarda unos segundos.']
      : G.fase === 'cerrando' ? ['Cerrando los archivos…', ''] : G.fase === 'reparando' ? ['Quitando chasquidos…', 'No cierres la app hasta que termine.']
      : !S.connected ? ['La consola no está conectada', ''] : !leida ? ['Leyendo la consola…', '']
      : ['Grabar en el Mac de la app', 'Con la consola conectada a ese Mac por USB. Prepara la consola, graba un archivo por canal y al terminar la deja como estaba.'];
    rT.textContent = t1; rS.textContent = t2; rS.hidden = !t2;
    const eg = errorG || (G.fase === 'nada' ? G.error : '');
    errG.hidden = !eg; errG.textContent = eg || '';
    const u = G.ultimo;
    hecho.hidden = !u || activa;
    if (u && hecho.dataset.k !== u.dir + u.segundos) {
      hecho.dataset.k = u.dir + u.segundos;
      hecho.innerHTML = '';
      const tx = el('div');
      tx.append(el('b', '', `Última grabación · ${recTiempo(u.segundos)}`), el('small', '', `grabaciones/${u.nombre}`));
      const avisos = [u.reparada ? 'Esta es la copia sin chasquidos; la original está al lado.' : u.cortes ? `${u.cortes} cortes: pueden oírse chasquidos.` : '', u.saturadas?.length ? `Llegaron al máximo: ${u.saturadas.join(', ')}.` : '', u.sinSenal === 18 ? 'Ningún canal tenía señal.' : ''].filter(Boolean);
      if (avisos.length) tx.append(el('small', '', avisos.join(' ')));
      hecho.append(tx);
      if (['localhost', '127.0.0.1'].includes(location.hostname)) { const b = el('button', '', 'Abrir carpeta'); b.type = 'button'; b.onclick = () => XR.post('api/grabar', { accion: 'abrir' }); hecho.append(b); }
    }

    // Pasos
    p2.classList.toggle('hecho', !!puesto && leida);
    p1.querySelector('.res').textContent = recSO === 'win' ? 'Windows' : 'Mac';
    p2.querySelector('.res').textContent = !leida ? '' : ocupado ? 'comprobando…' : error ? 'sin confirmar' : puesto ? `lista · ${UNX.GRABAR[puesto].min}` : 'sin preparar';
    nPrep.textContent = `Pone los canales 1–16 (${UNX.GRABAR[recModo].min}) en USB 1–16 y el Main L/R en USB 17/18. No cambia lo que se oye en la sala ni en los monitores.`;
    prep.disabled = ocupado || activa || !leida || !S.connected || puesto === recModo;
    prep.textContent = ocupado ? 'Un momento…' : puesto === recModo ? 'Consola preparada' : puesto ? `Cambiar a «${UNX.GRABAR[recModo].min}»` : 'Preparar la consola';
    err.hidden = !error; err.textContent = error;
    dev.disabled = ocupado || activa || !antes || !S.connected;
    notaDev.textContent = antes ? `Para la grabación en el ordenador y devuelve el ruteo USB que había antes (guardado ${hora(antes)}).` : puesto ? 'Para la grabación en el ordenador. La consola ya tenía este ruteo: no hay nada que devolver.' : 'Para la grabación en el ordenador. Si preparaste la consola aquí, este botón devuelve el ruteo USB que había antes.';
    cable.textContent = 'Con un cable USB, del puerto USB de la consola directo al ordenador que va a grabar, sin concentrador (hub). '
      + (recSO === 'win' ? 'En Windows hace falta el controlador USB de la consola: descárgalo de la página de la XR18 en behringer.com, instálalo y reinicia.' : 'En el Mac no hay que instalar nada: aparece como «X18/XR18».')
      + ' Si el ordenador solo ve 2 canales, cambia la interfaz USB de la consola a 18 canales en los ajustes de X AIR Edit.';
    como.innerHTML = '';
    const ol = el('ol', 'sub'), li = (t) => ol.append(el('li', '', t));
    li('Pon el programa a la misma frecuencia que la consola, normalmente 48 kHz, y el buffer en 1024 o más. Al grabar, el retardo no importa.');
    if (recSO === 'mac') li('Elige «X18/XR18» como dispositivo de entrada (Logic, REAPER…).');
    else li('En REAPER: Preferencias → Audio → Dispositivo, elige ASIO y el controlador de la consola, y activa las entradas 1 a 18.');
    li('Crea una pista mono por canal: pista 1 con la entrada 1, pista 2 con la entrada 2… El Main es la 17 y la 18.');
    li('Arma las pistas, comprueba que se mueven los niveles y graba.');
    como.append(ol);
    if (recSO === 'win') como.append(nota('Sirve cualquier programa multipista que use ASIO. Los que no lo usan suelen ver solo 2 canales.'));
    for (const c of celdas) {
      const fu = S.state[RT.usb.dir(c.k, 'src')];
      c.n.textContent = UNX.FUENTES[fu]?.tipo === 'ch' ? nombreCh(UNX.FUENTES[fu].n) || UNX.FUENTES[fu].txt : fuenteUn(fu);
    }
  };
  const niveles = () => { const m = S.ultranet || []; for (const c of celdas) pintaBarra(c, m[RT.usb.medidor(c.k)]); };
  const h2 = el('h2', '', 'Grabar por USB');
  h2.tabIndex = -1; h2.autofocus = true; // que el foco no caiga en el primer botón
  f.append(h2, modos, rapido, errG, hecho, el('h3', 'otro', 'Con otro programa u otro ordenador'), pasos, closeBtn(dlg));
  if (!S.grabacion.aqui) p1.open = true;
  dlg.append(f);
  pinta(); niveles();
  vistas.rec = { pinta, niveles };
  if (!dlg.open) dlg.showModal();
  clearInterval(recTimer);
  const pedirNiveles = () => { if (dlg.open) XR.post('api/ultranet', {}); };
  pedirNiveles();
  recTimer = setInterval(pedirNiveles, 4000);
}
// Mientras se graba, la cabecera lo muestra siempre.
const pintaRec = () => {
  const G = S.grabacion, b = $('btnRec');
  b.hidden = G.fase === 'nada' || $('btnTools').hidden;
  b.lastElementChild.textContent = G.fase === 'grabando' ? recTiempo(G.t || 0) : 'USB…';
  vistas.rec?.pinta();
};
$('btnRec').onclick = () => openGrabar();
XR.on('grabacion', pintaRec);
XR.on('structure', pintaRec);
$('recDlg').addEventListener('close', () => { clearInterval(recTimer); vistas.rec = null; S.ultranet = []; });
XR.on('ultranet', () => vistas.rec?.niveles());
XR.on('vista', () => vistas.rec?.pinta());
XR.on('update', (d) => { if (vistas.rec && Object.keys(d).some((a) => a.startsWith('/routing/usb/') || a.endsWith('/config/name'))) vistas.rec.pinta(); });
