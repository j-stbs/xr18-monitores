// Menú Herramientas y aviso de versión nueva.
import { UNX } from './usb.js';
import { openSalida } from './salidas.js';
import { openFx } from './efectos.js';
import { openRingout } from './ringout.js';
import { openGanancia } from './ganancia.js';
import { openGrabar } from './grabar.js';
import { openRuteo } from './ruteo.js';
import { openDispositivos, openMensajes } from './musicos.js';
import { openHistorial } from './historial.js';

const { S, el, $ } = XR;

// Iconos (Feather, MIT): el contenido de un <svg> de 24×24.
const ICO = {
  idioma: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  mensaje: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  movil: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  deshacer: '<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  ringout: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="m23 9-6 6M17 9l6 6"/>',
  ganancia: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  salidas: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  efectos: '<path d="M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
  escenas: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  grupos: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  ruteo: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  grabar: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  actualizar: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
};
const icono = (k) => { const s = el('span', 'ico'); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICO[k]}</svg>`; return s; };
// Cada herramienta: icono, nombre, para qué sirve, qué abre y, si hay algo que contar, un distintivo.
const TOOLS = [
  ['En directo', [
    ['mensaje', 'Mensajes', 'Avisos a los músicos', () => openMensajes()],
    ['movil', 'Dispositivos', 'Quién está conectado y en qué mezcla', () => openDispositivos(), () => S.dispositivos.filter((d) => !d.tecnico).length || null],
    ['deshacer', 'Historial y deshacer', 'Quién cambió qué, y volver atrás', () => openHistorial()],
  ]],
  ['Sonido', [
    ['ganancia', 'Asistente de ganancia', 'Ajustar las entradas mientras tocan', () => openGanancia()],
    ['ringout', 'Ring-out', 'Quitar los acoples de cada salida, paso a paso', () => openRingout(), () => (S.acoples.ringout && S.acoples.ringout.fase !== 'fin' ? 'en marcha' : null)],
    ['salidas', 'Salidas', 'EQ y compresor del Main y las mezclas', () => openSalida('/lr')],
    ['efectos', 'Efectos', 'FX 1–4: tipo y ajustes', () => openFx(1)],
  ]],
  ['Consola', [
    ['escenas', 'Escenas', 'Guardar y cargar la mezcla completa', () => $('btnEsc').onclick()],
    ['grupos', 'Grupos', 'Grupos de canales y de mute', () => $('btnGroups').onclick()],
    ['ruteo', 'Ruteo', 'Entradas, Ultranet, salidas y USB', () => openRuteo()],
    ['grabar', 'Grabar por USB', 'Un archivo por canal', () => openGrabar(), () => (S.grabacion.fase !== 'nada' ? 'grabando' : UNX.modoGrabar(S.state) ? 'lista' : null)],
  ]],
  ['Aplicación', [
    ['actualizar', 'Actualizaciones', 'Versión de la app', () => XRAviso.actualizar(S.actualizacion, true), () => (S.actualizacion?.nueva ? 'nueva' : null)],
    ['idioma', XR.idioma === 'en' ? 'Español' : 'English', XR.idioma === 'en' ? 'Cambiar a español' : 'Switch to English', () => XR.ponIdioma(XR.idioma === 'en' ? 'es' : 'en')],
  ]],
];
// Aviso de nueva versión en GitHub (lo busca el servidor; instalar solo cuando el técnico lo pide).
XRAviso.montar({ peticion: (accion) => XR.post('api/actualizacion', { accion }) });
XR.on('actualizacion', () => { XRAviso.actualizar(S.actualizacion); $('btnTools').classList.toggle('novedad', !!S.actualizacion?.nueva); });
function closeMenu(devolverFoco) {
  $('toolsMenu').hidden = true;
  $('btnTools').classList.remove('on');
  $('btnTools').setAttribute('aria-expanded', 'false');
  if (devolverFoco === true) $('btnTools').focus();
}
$('btnTools').onclick = (e) => {
  e.stopPropagation();
  const m = $('toolsMenu');
  if (!m.hidden) { closeMenu(); return; }
  m.innerHTML = '';
  const cols = [el('div', 'col'), el('div', 'col')]; // en directo y sonido | consola y aplicación
  m.append(...cols);
  TOOLS.forEach(([titulo, items], i) => {
    const g = el('section');
    const h = el('h3', '', titulo), lista = el('div', 'its');
    for (const [ico, t, desc, fn, cuenta] of items) {
      const b = el('button'), tx = el('span', 'tx');
      b.type = 'button';
      tx.append(el('b', '', t), el('small', '', desc));
      b.append(icono(ico), tx);
      const n = cuenta?.();
      if (n != null) b.append(el('span', 'cnt', String(n)));
      b.onclick = () => { closeMenu(); fn(); };
      lista.append(b);
    }
    g.append(h, lista);
    cols[i < 2 ? 0 : 1].append(g);
  });
  const r = $('btnTools').getBoundingClientRect();
  m.style.setProperty('--top', r.bottom + 6 + 'px'); // en el móvil no se usa: sale desde abajo
  m.hidden = false;
  // Alineado con el botón, pero sin salirse de la pantalla por la izquierda.
  m.style.setProperty('--right', Math.max(8, Math.min(innerWidth - r.right, innerWidth - m.offsetWidth - 8)) + 'px');
  $('btnTools').classList.add('on');
  $('btnTools').setAttribute('aria-expanded', 'true');
  if (e.detail === 0) m.querySelector('button').focus(); // abierto con el teclado
};
document.addEventListener('click', (e) => { if (!$('toolsMenu').hidden && !e.target.closest('#toolsMenu button')) closeMenu(); });
document.addEventListener('keydown', (e) => {
  const m = $('toolsMenu');
  if (m.hidden) return;
  if (e.key === 'Escape') { closeMenu(true); return; }
  const paso = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!paso) return;
  e.preventDefault();
  e.stopPropagation(); // las flechas también pasan de página en la vista
  const bs = [...m.querySelectorAll('button')], k = bs.indexOf(document.activeElement);
  bs[k < 0 ? (paso > 0 ? 0 : bs.length - 1) : (k + paso + bs.length) % bs.length].focus();
}, true);
