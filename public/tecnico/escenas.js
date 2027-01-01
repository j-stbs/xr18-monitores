// Escenas: guardar, descargar, subir y cargar por partes.
const { el, $ } = XR;
const { preguntar } = XRDialogo;

// Guardar la escena actual en el ordenador del servidor, descargarla como archivo, subir una y cargarla por partes.
const escFetch = (url) => fetch(url, { headers: { 'X-Pin': XR.getPin() } }).then((r) => { if (r.status === 403) XR.emit('denied'); return r; });
const fechaCorta = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString(XR.idioma, { dateStyle: 'medium', timeStyle: 'short' }); };
function descargar(escena) {
  const blob = new Blob([JSON.stringify(escena, null, 1)], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = (escena.nombre || 'escena').replace(/[\\/:*?"<>|]+/g, '-').trim() + '.xr18.json';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

$('btnEsc').onclick = async () => {
  const dlg = $('escDlg');
  let escenas = [], partes = {}, abierta = null, msg = { t: '', k: '' };
  const say = (t, k = '') => { msg = { t, k }; const p = dlg.querySelector('.escmsg'); if (p) { p.textContent = t; p.className = 'escmsg ' + k; } };
  const respuesta = async (r) => {
    if (!r) { say('Sin conexión con el servidor.', 'err'); return null; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { say(j.error || 'No se pudo completar.', 'err'); return null; }
    if (j.escenas) escenas = j.escenas;
    return j;
  };

  const draw = () => {
    dlg.innerHTML = '';
    const f = el('div', 'dbody');
    f.append(el('h2', '', 'Escenas'));

    // Guardar la actual
    const nuevo = el('div', 'escnew');
    const inp = el('input');
    inp.type = 'text'; inp.maxLength = 60;
    inp.placeholder = 'Nombre (p. ej. Domingo 11:00)';
    const save = el('button', 'primary', 'Guardar escena actual');
    save.type = 'button';
    save.onclick = async () => {
      save.disabled = true;
      const j = await respuesta(await XR.post('api/escenas', { accion: 'guardar', nombre: inp.value.trim() || `Escena ${fechaCorta(new Date().toISOString())}` }));
      if (j) { msg = { t: 'Escena guardada.', k: 'ok' }; draw(); } else save.disabled = false;
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
    nuevo.append(inp, save);

    // Descargar la actual / subir archivo
    const file = el('input');
    file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
    file.onchange = async () => {
      const fl = file.files[0];
      if (!fl) return;
      let escena;
      try { escena = JSON.parse(await fl.text()); } catch { say('Ese archivo no es una escena válida.', 'err'); return; }
      const j = await respuesta(await XR.post('api/escenas', { accion: 'subir', escena }));
      if (j) { msg = { t: `"${escena.nombre || fl.name}" añadida a la lista. Pulsa Cargar… para aplicarla.`, k: 'ok' }; draw(); }
    };
    const down = el('button', '', '⬇ Descargar la actual');
    down.type = 'button';
    down.onclick = async () => {
      const nombre = inp.value.trim();
      const r = await escFetch('api/escenas/actual' + (nombre ? '?nombre=' + encodeURIComponent(nombre) : '')).catch(() => null);
      const j = await respuesta(r);
      if (j) { descargar(j); say('Descargada.', 'ok'); }
    };
    const up = el('button', '', '⬆ Subir archivo…');
    up.type = 'button';
    up.onclick = () => file.click();
    const row = el('div', 'row');
    row.append(down, up, file);

    // Lista
    const list = el('div', 'esclist');
    if (!escenas.length) list.append(el('p', 'note', 'Todavía no hay escenas guardadas.'));
    for (const e of escenas) {
      const copia = e.nombre.startsWith('Antes de cargar');
      const it = el('div', 'esc' + (copia ? ' copia' : ''));
      const info = el('div');
      info.append(el('b', '', e.nombre), el('small', '', `${fechaCorta(e.fecha)} · ${e.consola || 'XR18'} · ${e.n} parámetros`));
      const acts = el('div', 'acts');
      const load = el('button', abierta === e.id ? 'on' : '', 'Cargar…');
      load.type = 'button';
      load.onclick = () => { abierta = abierta === e.id ? null : e.id; draw(); };
      const dl = el('button', '', '⬇');
      dl.type = 'button'; dl.title = 'Descargar archivo';
      dl.onclick = async () => { const j = await respuesta(await escFetch('api/escenas/' + encodeURIComponent(e.id)).catch(() => null)); if (j) descargar(j); };
      const del = el('button', '', '🗑');
      del.type = 'button'; del.title = 'Borrar';
      del.onclick = async () => {
        if (!await preguntar({ titulo: `¿Borrar la escena «${e.nombre}»?`, si: 'Borrar', peligro: true, texto: 'No se puede deshacer.' })) return;
        if (await respuesta(await XR.post('api/escenas', { accion: 'borrar', id: e.id }))) { msg = { t: 'Escena borrada.', k: '' }; draw(); }
      };
      acts.append(load, dl, del);
      it.append(info, acts);

      if (abierta === e.id) {
        // Elegir qué partes cargar (la ganancia y el 48V, y el ruteo, van desmarcados: es lo más delicado en directo).
        const box = el('div', 'escload');
        box.append(el('small', '', 'Qué cargar en la consola:'));
        const checks = [];
        for (const [k, t] of Object.entries(partes)) {
          const lb = el('label');
          const cb = el('input');
          cb.type = 'checkbox'; cb.checked = k !== 'entrada' && k !== 'ruteo'; cb.value = k;
          lb.append(cb, document.createTextNode(t));
          box.append(lb);
          if (k === 'entrada') box.append(el('span', 'warn', '⚠ Cambia la ganancia y enciende/apaga el 48V de cada entrada. Cuidado con micrófonos de cinta.'));
          if (k === 'ruteo') box.append(el('span', 'warn', '⚠ Cambia de qué entrada toma cada canal y qué sale por cada salida. Si la escena es de otro montaje, puede dejar canales o salidas en silencio.'));
          checks.push(cb);
        }
        const go = el('button', 'primary', 'Cargar en la consola');
        go.type = 'button';
        go.onclick = async () => {
          go.disabled = true;
          const sel = checks.filter((c) => c.checked).map((c) => c.value);
          const j = await respuesta(await XR.post('api/escenas', { accion: 'cargar', id: e.id, partes: sel }));
          if (j) { abierta = null; msg = { t: `Cargada: ${j.enviados} parámetros. Se guardó una copia de lo anterior por si quieres volver.`, k: 'ok' }; draw(); }
          else go.disabled = false;
        };
        const cancel = el('button', '', 'Cancelar');
        cancel.type = 'button';
        cancel.onclick = () => { abierta = null; draw(); };
        const r2 = el('div', 'row end');
        r2.append(cancel, go);
        box.append(r2);
        it.append(box);
        requestAnimationFrame(() => box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
      }
      list.append(it);
    }

    const close = el('button', '', 'Cerrar');
    close.type = 'button';
    close.onclick = () => dlg.close();
    const end = el('div', 'row end');
    end.append(close);
    f.append(nuevo, row, el('p', 'escmsg ' + msg.k, msg.t), list,
      el('p', 'note', 'Las escenas se guardan en la carpeta "escenas" del ordenador donde corre el servidor. Al cargar una, antes se guarda una copia automática de cómo estaba la consola. Se conservan las 5 copias más recientes; las escenas que guardas tú no se borran nunca.'), end);
    dlg.append(f);
  };

  dlg.innerHTML = '';
  if (!dlg.open) dlg.showModal();
  const j = await respuesta(await escFetch('api/escenas').catch(() => null));
  if (j) partes = j.partes;
  draw();
};
