// Devolver un canal a sus valores de fábrica, entero o por partes (los valores están en fabrica.js, en el servidor).
import { ui } from './estado.js';
import { rowOf } from './controles.js';

const { S, el, $ } = XR;

const PARTES = [['mezcla', 'Fader, panorama y envíos'], ['entrada', 'Ganancia, 48V y entrada'], ['gate', 'Gate'], ['eq', 'EQ y paso alto'],
  ['dyn', 'Compresor e inserción'], ['grupos', 'DCA y grupos de mute'], ['nombre', 'Nombre y color']];
let partes = new Set(); // lo marcado
let estado = null; // { ocupado, texto, mal, deshacer }: sobrevive a que el diálogo se repinte al cambiar el nombre

export const openFabrica = (s) => { partes = new Set(PARTES.map(([k]) => k)); estado = { ocupado: false, texto: '', mal: false, deshacer: false }; abrir(s); };
const abrir = (s) => XR.ambito('nombre', () => pintar(s));
function pintar(s) {
  const dlg = $('nameDlg'), ch = Number(s.id.slice(2)), par = ch % 2 ? ch + 1 : ch - 1, actual = estado;
  const repinta = () => { if (estado === actual && dlg.open) abrir(s); };
  ui.reabrirNombre = repinta;
  dlg.innerHTML = '';
  const f = el('form', 'grpform');
  f.method = 'dialog';
  const que = el('div', 'row wrap');
  const go = el('button', 'peligro'), undo = el('button', '', 'Deshacer'), ok = el('button', '', 'Cerrar');
  go.type = undo.type = 'button';
  const pinta = () => { go.disabled = estado.ocupado || !partes.size; go.textContent = estado.ocupado ? 'Espera…' : partes.size === PARTES.length ? 'Restaurar el canal' : 'Restaurar lo marcado'; };
  for (const [k, t] of PARTES) {
    const b = el('button', 'tg' + (partes.has(k) ? ' on' : ''), t);
    b.type = 'button'; b.disabled = estado.ocupado;
    b.onclick = () => { partes.has(k) ? partes.delete(k) : partes.add(k); b.classList.toggle('on', partes.has(k)); pinta(); };
    que.append(b);
  }
  const pide = async (ruta, cuerpo, fin) => {
    Object.assign(actual, { ocupado: true, texto: 'Hablando con la consola…', mal: false }); repinta();
    const r = await XR.post(ruta, cuerpo), d = await r?.json().catch(() => ({})) || {};
    Object.assign(actual, { ocupado: false }, fin(r, d)); repinta();
  };
  go.onclick = () => pide('api/fabrica', { canal: ch, partes: [...partes] }, (r, d) => (!r?.ok ? { texto: d.error || 'Sin conexión con el servidor.', mal: true }
    : d.sinConfirmar ? { texto: `La consola no confirmó ${d.sinConfirmar} de ${d.cambios} valores. Prueba otra vez.`, mal: true, deshacer: true }
    : { texto: 'Hecho: la consola confirmó todos los valores.', mal: false, deshacer: true }));
  undo.onclick = () => pide('api/deshacer', { canal: ch }, (r) => (r?.ok ? { texto: 'Deshecho: el canal vuelve a como estaba.', mal: false, deshacer: false } : { texto: 'No se pudo deshacer.', mal: true }));
  undo.hidden = !estado.deshacer; undo.disabled = estado.ocupado;
  f.append(el('h2', '', `Valores de fábrica del canal ${ch}${S.state[s.base + '/config/name'] ? ' · ' + S.state[s.base + '/config/name'] : ''}`), el('h4', 'sub', 'Qué restaurar'), que,
    el('p', 'note', 'Con el fader y los envíos marcados, el canal deja de sonar: bajan del todo. La otra EQ guardada (EQ 1 o EQ 2) no cambia.'));
  const impar = Math.min(ch, par);
  if (S.state[`/config/chlink/${impar}-${impar + 1}`] === 1) f.append(el('p', 'note warn', `Este canal va en estéreo con el ${par}: primero se separan y el ${par} se queda como está.`));
  if (!estado.texto && XR.meterDb(s.meter) > -50) f.append(el('p', 'note warn', 'Este canal tiene señal ahora mismo.'));
  const res = el('p', 'note' + (estado.mal ? ' err' : ''), estado.texto);
  res.setAttribute('role', 'status');
  f.append(res, rowOf(undo, go, ok));
  f.lastChild.classList.add('end');
  dlg.append(f);
  pinta();
  if (!dlg.open) dlg.showModal();
}
