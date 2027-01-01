'use strict';
// Preguntas y avisos con el aspecto de la app, en vez de los del navegador (confirm y alert), que salen encima de todo,
// con la dirección del servidor, y detienen la página. Uso: if (await XRDialogo.preguntar({ titulo, texto, si })) …
// Campo del PIN: con puntos, pero sin ser de contraseña, para que el navegador no ofrezca guardarlo (en un equipo compartido
// lo tendría cualquiera). Si el navegador no sabe tapar un campo de texto, se queda como contraseña.
window.XRCampoPin = (i) => {
  const tapa = window.CSS?.supports?.('-webkit-text-security', 'disc');
  i.type = tapa ? 'text' : 'password'; i.classList.toggle('tapado', !!tapa);
  i.inputMode = 'numeric'; i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('autocapitalize', 'off');
  return i;
};
window.XRDialogo = (() => {
  // o: { titulo, texto (con \n entre párrafos), si, no, peligro }. Devuelve true solo si se pulsa el botón de aceptar.
  function abrir(o, soloAviso) {
    return new Promise((listo) => {
      const d = document.createElement('dialog'), f = document.createElement('form');
      d.className = 'pregunta';
      f.method = 'dialog';
      if (o.titulo) { const h = document.createElement('h2'); h.textContent = o.titulo; f.append(h); }
      for (const t of String(o.texto || '').split('\n').filter((x) => x.trim())) { const p = document.createElement('p'); p.textContent = t; f.append(p); }
      const fila = document.createElement('div');
      fila.className = 'row end';
      const boton = (txt, v, clase) => { const b = document.createElement('button'); b.textContent = txt; b.value = v; b.className = clase; fila.append(b); return b; };
      const no = soloAviso ? null : boton(o.no || 'Cancelar', 'no', '');
      const si = boton(o.si || (soloAviso ? 'Entendido' : 'Aceptar'), 'si', o.peligro ? 'peligro' : 'primary');
      f.append(fila);
      d.append(f);
      d.addEventListener('close', () => { listo(d.returnValue === 'si'); d.remove(); });
      d.addEventListener('click', (e) => { if (e.target === d) d.close('no'); }); // tocar fuera: cancelar
      document.body.append(d);
      d.showModal();
      (o.peligro && no || si).focus({ preventScroll: true }); // si borra o corta algo, Intro no lo acepta sin querer
    });
  }
  const texto = (o) => (typeof o === 'string' ? { texto: o } : o);
  return { preguntar: (o) => abrir(texto(o), false), avisar: (o) => abrir(texto(o), true) };
})();
