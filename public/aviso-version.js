// Aviso "Nueva versión disponible en GitHub" (vista del técnico y vista del servidor).
// Es una tarjeta en una esquina, no una ventana modal: no tapa la mesa durante el servicio.
//   XRAviso.montar({ peticion: (accion) => fetch(...), dentro: elemento? })   // accion: 'buscar' | 'aplicar'; dentro: en la página en vez de en la esquina
//   XRAviso.actualizar(estado)          // estado = /api/servidor .actualizacion o evento SSE "actualizacion"
//   XRAviso.actualizar(estado, true)    // abrirla aunque no haya novedades (menú "Actualizaciones")
window.XRAviso = (function () {
  'use strict';
  let el = null, est = null, opts = { peticion: null, dentro: null }, forzada = false, error = '', firma = '';
  const CLAVE = 'xr-aviso-oculto';
  const oculto = (id) => localStorage.getItem(CLAVE) === id;
  const ocultar = (id) => { localStorage.setItem(CLAVE, id); forzada = false; error = ''; pintar(); };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hace = (t) => {
    if (!t) return 'nunca';
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`;
  };

  function montar(o) { opts = { ...opts, ...o }; }
  function actualizar(e, abrir = false) {
    est = e;
    if (abrir) { forzada = true; error = ''; }
    pintar();
  }

  async function pedir(accion) {
    if (accion === 'aplicar' && !await XRDialogo.preguntar({ titulo: `¿Instalar la versión ${est.nueva.version}?`, si: 'Instalar', texto: `El servidor se reiniciará unos segundos y todas las pantallas se recargarán solas.\nLa consola sigue sonando con la mezcla actual.` })) return;
    error = '';
    const r = await opts.peticion?.(accion).catch(() => null);
    if (!r) error = 'No se pudo contactar con el servidor.';
    else if (!r.ok) error = (await r.json().catch(() => ({}))).error || `Error ${r.status}`;
    else { const d = await r.json().catch(() => null); if (d) est = d; }
    firma = '';
    pintar();
  }

  // Qué tarjeta toca enseñar (o ninguna).
  function contenido() {
    const e = est;
    if (!e) return null;
    if (e.estado === 'descargando') return { id: 'x', tit: 'Actualizando', h: `Descargando la versión ${esc(e.nueva?.version || '')}…`, cuerpo: '<p class="av-txt">Tardará unos segundos.</p>', fija: true };
    if (e.estado === 'reiniciando') return { id: 'x', tit: 'Actualizando', h: 'Reiniciando…', cuerpo: '<p class="av-txt">La página se recargará sola con la versión nueva.</p>', fija: true };
    if (e.revertida && (forzada || !oculto('rev-' + e.revertida.de))) {
      return { id: 'rev-' + e.revertida.de, tit: 'Actualización deshecha', aviso: true, h: `Se volvió a la versión ${esc(e.revertida.a)}`,
        cuerpo: `<p class="av-txt">La versión ${esc(e.revertida.de)} no conseguía arrancar, así que el servidor recuperó la anterior automáticamente. Revisa el registro en la vista del servidor.</p>`, botones: [['Entendido', 'cerrar', true]] };
    }
    if (e.nueva && (forzada || !oculto(e.nueva.version))) {
      const notas = e.nueva.notas ? `<div class="av-notas">${esc(e.nueva.notas)}</div>` : '';
      const motivo = e.motivo ? `<p class="av-txt av-motivo">${esc(e.motivo)}</p>` : '';
      return { id: e.nueva.version, tit: 'Nueva versión disponible en GitHub', h: `Versión ${esc(e.nueva.version)}`,
        sub: `Tienes la ${esc(e.actual)}${e.nueva.fecha ? ' · publicada el ' + new Date(e.nueva.fecha).toLocaleDateString(document.documentElement.lang || 'es') : ''}`,
        cuerpo: notas + motivo + (e.nueva.url ? `<a class="av-link" href="${esc(e.nueva.url)}" target="_blank" rel="noopener">Ver los cambios en GitHub ↗</a>` : ''),
        botones: [...(e.motivo ? [] : [['Actualizar ahora', 'aplicar', true]]), ['Más tarde', 'cerrar']] };
    }
    if (!forzada) return null;
    // Abierta a mano: estado de las actualizaciones.
    if (!e.repo) return { id: 'x', tit: 'Actualizaciones', h: `Versión ${esc(e.actual)}`, cuerpo: '<p class="av-txt">No hay repositorio de GitHub configurado. Añade <code>"github": "usuario/repo"</code> en config.json.</p>', botones: [['Cerrar', 'cerrar']] };
    return { id: 'x', tit: 'Actualizaciones', h: e.estado === 'buscando' ? 'Buscando…' : 'Estás al día', sub: `Versión ${esc(e.actual)} · ${esc(e.repo)}`,
      cuerpo: `<p class="av-txt">${e.error ? esc(e.error) : 'Última comprobación: ' + hace(e.comprobado) + '.'}</p>`,
      botones: [['Buscar ahora', 'buscar', true], ['Cerrar', 'cerrar']] };
  }

  function pintar() {
    const c = contenido();
    const f = JSON.stringify([c, error]);
    if (f === firma) return; // sin cambios: no rehacer (no parpadea ni pierde el foco)
    firma = f;
    if (!c) { el?.remove(); el = null; return; }
    if (!el) { el = document.createElement('aside'); el.className = 'avisover'; el.setAttribute('role', 'status'); (opts.dentro || document.body).append(el); }
    el.classList.toggle('alerta', !!c.aviso);
    el.innerHTML = `
      <div class="av-cab"><small>${c.tit}</small>${c.fija ? '<span class="av-spin"></span>' : '<button class="av-x" aria-label="Cerrar">✕</button>'}</div>
      <b class="av-h">${c.h}</b>${c.sub ? `<span class="av-sub">${c.sub}</span>` : ''}
      ${c.cuerpo || ''}${error ? `<p class="av-txt av-error">${esc(error)}</p>` : ''}
      ${c.botones ? `<div class="av-btns">${c.botones.map(([t, a, p]) => `<button data-a="${a}" class="${p ? 'pri' : ''}">${t}</button>`).join('')}</div>` : ''}`;
    const cerrar = () => (c.id === 'x' ? (forzada = false, error = '', pintar()) : ocultar(c.id));
    el.querySelector('.av-x')?.addEventListener('click', cerrar);
    el.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.a === 'cerrar') cerrar(); else pedir(b.dataset.a);
    }));
  }

  return { montar, actualizar };
})();
