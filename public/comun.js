'use strict';
// Código compartido por la vista de músicos (index.html) y el modo técnico (tecnico.html).
window.XR = (() => {
  // ---------- Ley de fader de la XR18 (valor 0..1 <-> dB)
  const toDb = (f) => f <= 0 ? -Infinity : f >= 0.5 ? f * 40 - 30 : f >= 0.25 ? f * 80 - 50 : f >= 0.0625 ? f * 160 - 70 : f * 480 - 90;
  const fromDb = (d) => d >= 10 ? 1 : d >= -10 ? (d + 30) / 40 : d >= -30 ? (d + 50) / 80 : d >= -60 ? (d + 70) / 160 : d > -90 ? (d + 90) / 480 : 0;
  function fmtDb(f) {
    const d = toDb(f);
    if (d === -Infinity) return '−∞';
    if (Math.abs(d) < 0.05) return '0.0';
    return (d > 0 ? '+' : '') + d.toFixed(1);
  }
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const pad2 = (n) => String(n).padStart(2, '0');

  // Colores de la tira (0-7 normal, 8-15 invertido; 0/8 = sin color)
  const SCRIBBLE = ['#3a3b3f', '#ff4b4b', '#3fd25a', '#ffd21f', '#3d8bff', '#e05cff', '#33d6e8', '#f2f2f2'];
  const colorOf = (idx = 0) => ({ c: SCRIBBLE[idx % 8], inv: idx >= 8, off: idx % 8 === 0 });

  // ---------- Estado compartido
  const S = { mia: 0, bloqueo: false, ocupadas: [], asignadas: null, state: {}, cfg: null, strips: [], grupos: [], meters: [], rta: [], analisis: null, asistente: {}, deshacer: {}, eqSlots: {}, acoples: { activo: false }, grabacion: { fase: 'nada' }, dispositivos: [], mensajes: null, historial: [], muteNombres: ['', '', '', ''], meterMap: null, connected: false, mixerName: '', version: '', actualizacion: null };
  const handlers = {};
  const on = (ev, fn) => (handlers[ev] ||= []).push(fn);
  const emit = (ev, d) => (handlers[ev] || []).forEach((f) => f(d));
  const dragging = new Set();
  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---------- PIN del técnico (solo en esta pestaña)
  let pin = sessionStorage.getItem('xr-pin') || '';
  const getPin = () => pin;
  function setPin(p) { pin = p; if (p) sessionStorage.setItem('xr-pin', p); else sessionStorage.removeItem('xr-pin'); }
  async function login(p) {
    esperaPin = 0;
    try {
      const r = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Pin': p }, body: '{}' });
      const d = await r.json().catch(() => ({}));
      if (r.status === 429) esperaPin = d.espera || 30;
      if (r.ok) { clave = d.k || ''; sessionStorage.setItem('xr-k', clave); if (S.cfg && !S.esTecnico) reconectar?.(); }
      return r.ok;
    } catch { return false; }
  }
  // Tras entrar con el PIN, el servidor da una clave para recibir los datos del técnico en tiempo real.
  let clave = sessionStorage.getItem('xr-k') || '', reconectar = null, esperaPin = 0;
  // Clave de este dispositivo: con ella el servidor sabe qué mezcla es la suya. No se enseña en ningún sitio.
  let disp = '';
  try { disp = localStorage.getItem('xr-disp') || ''; } catch {}
  if (!/^[a-f0-9]{32}$/.test(disp)) {
    disp = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('xr-disp', disp); } catch {}
  }
  // Identificador de este dispositivo/pestaña (para el panel de dispositivos y el historial).
  const cid = sessionStorage.getItem('xr-cid') || Math.random().toString(36).slice(2, 12);
  sessionStorage.setItem('xr-cid', cid);
  const authHeaders = () => ({ 'Content-Type': 'application/json', 'X-Cid': cid, 'X-Disp': disp, ...(pin ? { 'X-Pin': pin } : {}) });
  function post(url, body, espera = 0) {
    const corte = espera ? new AbortController() : null, t = corte && setTimeout(() => corte.abort(), espera);
    return fetch(url, { method: 'POST', headers: authHeaders(), body: JSON.stringify(body), signal: corte?.signal })
      .then((r) => { if (r.status === 403) emit('denied'); return r; })
      .catch(() => null)
      .finally(() => clearTimeout(t));
  }

  // ---------- Envío: en orden, y sin perder el último valor
  // Por cada dirección hay como mucho un cambio en camino; mientras tanto se guarda solo el más reciente (~25 por segundo
  // con buena red). Con mal WiFi, los cambios de un arrastre se adelantaban unos a otros y el fader acababa donde no era.
  const outbox = {};            // dirección -> valor por enviar
  const enVuelo = new Set();    // direcciones con un cambio en camino
  const fallo = {};             // dirección -> { desde, otra }: primer fallo y cuándo volver a intentarlo
  const asientos = {};
  let srv = {};                 // último valor que ha dicho el servidor de cada dirección
  let outTimer = null, orden = 0;
  const RENDIRSE_MS = 6000;     // pasado este tiempo no se aplica: un fader que salta tarde es peor que uno que no se movió
  const programar = (ms) => { outTimer ||= setTimeout(flushOut, ms); };
  function send(addr, value) {
    S.state[addr] = value;
    outbox[addr] = value;
    programar(40);
    refresh(addr);
  }
  function flushOut() {
    outTimer = null;
    const t = Date.now();
    let falta = false;
    for (const addr of Object.keys(outbox)) {
      if (enVuelo.has(addr)) continue; // sale en cuanto vuelva el anterior
      if (fallo[addr]?.otra > t) { falta = true; continue; }
      enviar(addr);
    }
    if (falta) programar(100);
  }
  async function enviar(addr) {
    const value = outbox[addr];
    delete outbox[addr];
    enVuelo.add(addr);
    orden = Math.max(orden + 1, Date.now()); // el servidor descarta un cambio que llegue después de otro más nuevo
    const r = await post('api/set', { addr, value, n: orden }, 2500);
    enVuelo.delete(addr);
    if (!r || r.status >= 500) {
      const t = Date.now(), f = (fallo[addr] ||= { desde: t });
      if (t - f.desde < RENDIRSE_MS) { f.otra = t + 300; if (!(addr in outbox)) outbox[addr] = value; } else { delete fallo[addr]; delete outbox[addr]; }
    } else delete fallo[addr];
    if (addr in outbox) programar(40); else asentar(addr);
  }
  // Al terminar, la pantalla se queda con lo que diga el servidor (otro lo cambió, no se aceptó o no llegó).
  function asentar(addr) {
    clearTimeout(asientos[addr]);
    asientos[addr] = setTimeout(() => {
      delete asientos[addr];
      if (addr in outbox || enVuelo.has(addr) || dragging.has(addr) || !(addr in srv) || srv[addr] === S.state[addr]) return;
      S.state[addr] = srv[addr];
      refresh(addr);
    }, 600);
  }

  // ---------- Conexión en tiempo real
  let presMix = 0;
  function presencia(mix) { presMix = mix || 0; post('api/presencia', { cid, mix: presMix }); }
  function connect(tecnico, mix = 0) {
    presMix = mix;
    const q = new URLSearchParams({ cid, d: disp });
    if (tecnico) { q.set('tecnico', '1'); if (clave) q.set('k', clave); }
    if (mix) q.set('mix', String(mix));
    const es = new EventSource('api/events?' + q);
    // Al reconectar, el servidor nos ve como nuevos: le recordamos la mezcla.
    es.addEventListener('open', () => { if (!tecnico && presMix) setTimeout(() => presencia(presMix), 300); });
    reconectar = () => { es.close(); connect(tecnico, presMix); };
    es.addEventListener('init', (e) => {
      const d = JSON.parse(e.data);
      S.esTecnico = !!d.esTecnico;
      for (const k of ['mia', 'bloqueo', 'ocupadas', 'asignadas']) if (d[k] !== undefined) S[k] = d[k];
      // La clave ya no vale (cambió el PIN, por ejemplo): se renueva con el PIN de esta pestaña.
      if (tecnico && !d.esTecnico && pin) login(pin).then((ok) => { if (!ok && !esperaPin) emit('denied'); });
      // El servidor se actualizó y se reinició: recargar para usar también la página nueva.
      if (S.version && d.version && d.version !== S.version) { location.reload(); return; }
      S.version = d.version || '';
      Object.assign(S, { cfg: d.config, strips: d.strips, grupos: d.grupos, state: d.state, meterMap: d.meterMap, eqSlots: d.eqSlots || {}, acoples: d.acoples || { activo: false }, grabacion: d.grabacion || { fase: 'nada' }, muteNombres: d.muteNombres || S.muteNombres });
      srv = { ...d.state };
      for (const a of Object.keys(outbox)) S.state[a] = outbox[a]; // lo que aún no se ha podido enviar
      setStatus(d.connected, d.mixerName);
      emit('structure');
    });
    es.addEventListener('update', (e) => {
      const d = JSON.parse(e.data);
      let structural = false;
      for (const [a, v] of Object.entries(d)) {
        srv[a] = v;
        if (dragging.has(a)) continue;
        if (!(a in outbox) && !enVuelo.has(a)) S.state[a] = v; // si hay un cambio propio en camino, manda ese
        if (/\/config\/(name|color)$|^\/config\/buslink/.test(a)) structural = true;
        refresh(a);
      }
      if (structural) emit('structure');
      emit('update', d);
    });
    es.addEventListener('meters', (e) => { S.meters = JSON.parse(e.data); });
    es.addEventListener('rta', (e) => { S.rta = JSON.parse(e.data); emit('rta'); });
    es.addEventListener('ultranet', (e) => { S.ultranet = JSON.parse(e.data); emit('ultranet'); });
    es.addEventListener('fxmeters', (e) => { S.fxMet = JSON.parse(e.data); emit('fxmeters'); });
    es.addEventListener('reduccion', (e) => { S.reduccion = JSON.parse(e.data); });
    es.addEventListener('analisis', (e) => { S.analisis = JSON.parse(e.data); emit('analisis'); });
    es.addEventListener('asistente', (e) => { const d = JSON.parse(e.data); S.asistente[d.canal] = d; emit('asistente', d); });
    es.addEventListener('deshacer', (e) => { const d = JSON.parse(e.data); S.deshacer[d.canal] = d.disponible; emit('deshacer', d); });
    es.addEventListener('eqslots', (e) => { const d = JSON.parse(e.data); S.eqSlots[d.canal] = d; emit('eqslots', d); });
    es.addEventListener('grabacion', (e) => { S.grabacion = JSON.parse(e.data); emit('grabacion'); });
    es.addEventListener('acoples', (e) => { S.acoples = JSON.parse(e.data); emit('acoples'); });
    es.addEventListener('grupos', (e) => { S.grupos = JSON.parse(e.data); emit('structure'); });
    es.addEventListener('dispositivos', (e) => { S.dispositivos = JSON.parse(e.data); emit('dispositivos'); });
    es.addEventListener('mensajes', (e) => { S.mensajes = JSON.parse(e.data); emit('mensajes'); });
    es.addEventListener('mensaje', (e) => emit('mensaje', JSON.parse(e.data)));
    es.addEventListener('historial', (e) => { S.historial = JSON.parse(e.data); emit('historial'); });
    es.addEventListener('actualizacion', (e) => { S.actualizacion = JSON.parse(e.data); emit('actualizacion'); });
    es.addEventListener('mimezcla', (e) => { Object.assign(S, JSON.parse(e.data)); emit('mimezcla'); });
    es.addEventListener('asignadas', (e) => { S.asignadas = JSON.parse(e.data); emit('asignadas'); });
    for (const k of ['peticion', 'peticionfin', 'respuesta']) es.addEventListener(k, (e) => emit(k, JSON.parse(e.data)));
    es.addEventListener('mutenombres', (e) => { S.muteNombres = JSON.parse(e.data); emit('structure'); });
    // El técnico cambió qué mezclas se ofrecen o qué tiras ve cada una.
    es.addEventListener('vista', (e) => { const v = JSON.parse(e.data); if (S.cfg) Object.assign(S.cfg, v); emit('vista'); });
    es.addEventListener('status', (e) => { const d = JSON.parse(e.data); setStatus(d.connected, d.mixerName); });
    es.onerror = () => setStatus(false, '', 'Sin conexión con el servidor. Reintentando…');
  }

  function setStatus(c, name, serverMsg) {
    S.connected = c;
    if (name) S.mixerName = name;
    if (!c) S.meters = [];
    $('dot')?.classList.toggle('on', c && !serverMsg);
    const b = $('banner');
    if (b) {
      b.textContent = serverMsg || (c ? '' : 'La mezcladora no responde. Revisa la red / WiFi.');
      b.classList.toggle('show', !!serverMsg || !c);
    }
    emit('status');
  }

  // ---------- Registro de elementos que se repintan al cambiar una dirección
  const reg = new Map();
  let meterEls = [];
  // Lo que se crea dentro de ambito('ficha', …) se da de baja con soltar('ficha'), al cerrar o repintar esa ventana. Si no,
  // cada ficha abierta seguía viva, y repintándose, hasta que se redibujaba la mesa.
  const ambitos = new Map();
  let ambitoActual = null;
  function watch(addr, fn) {
    if (!reg.has(addr)) reg.set(addr, new Set());
    reg.get(addr).add(fn);
    if (ambitoActual) ambitos.get(ambitoActual).push([addr, fn]);
    fn();
  }
  function soltar(k) {
    for (const [a, fn] of ambitos.get(k) || []) { const c = reg.get(a); c?.delete(fn); if (c && !c.size) reg.delete(a); }
    ambitos.delete(k);
    meterEls = meterEls.filter((m) => m.ambito !== k);
  }
  function ambito(k, fn, repinta = true) {
    if (repinta) soltar(k);
    if (!ambitos.has(k)) ambitos.set(k, []);
    const antes = ambitoActual;
    ambitoActual = k;
    try { return fn(); } finally { ambitoActual = antes; }
  }
  const vigilados = () => [...reg.values()].reduce((n, c) => n + c.size, 0) + meterEls.length; // para las pruebas
  function refresh(addr) { reg.get(addr)?.forEach((f) => f()); }
  function resetWatches() { reg.clear(); meterEls = []; for (const l of ambitos.values()) l.length = 0; }

  // ---------- Medidores (dB -60..0 -> 0..1)
  function meterDb(idx) {
    let m = -200;
    for (const i of idx || []) { const v = S.meters[i]; if (v != null && v > m) m = v; }
    return m;
  }
  const meterPos = (db) => clamp((db + 60) / 60);
  // root: si se pasa, recibe la clase "clip" durante 15 s tras llegar a −1 dBFS (aviso de saturación).
  const CLIP_DB = -1, CLIP_MS = 15000;
  function addMeter(iEl, idx, horiz = false, root = null) { meterEls.push({ ambito: ambitoActual, iEl, idx, prop: horiz ? 'width' : 'height', root, clipT: 0, clip: false, d: -70, px: -1 }); }
  // Aviso de saturación con el valor real, sin suavizar.
  setInterval(() => {
    const now = Date.now();
    for (const m of meterEls) {
      if (!m.root) continue;
      if (meterDb(m.idx) >= CLIP_DB) m.clipT = now;
      const c = now - m.clipT < CLIP_MS;
      if (c !== m.clip) { m.clip = c; m.root.classList.toggle('clip', c); emit('clip'); }
    }
  }, 70);
  // Dibujo suavizado: la consola manda ~9 niveles por segundo; entre uno y otro el medidor sube rápido pero
  // sin saltos (≈30 ms) y cae a velocidad constante, como un medidor de picos.
  const SUBIDA_MS = 30, CAIDA_DB_S = 26;
  const sinMovimiento = matchMedia('(prefers-reduced-motion: reduce)');
  let tPrev = 0;
  function pintarMedidores(t) {
    const dt = tPrev ? Math.min(200, t - tPrev) : 16;
    tPrev = t;
    for (const m of meterEls) {
      if (!m.iEl.isConnected) continue; // tiras de otras páginas: solo el aviso
      const obj = Math.max(-70, meterDb(m.idx));
      if (sinMovimiento.matches) m.d = obj;
      else if (obj > m.d) m.d += (obj - m.d) * (1 - Math.exp(-dt / SUBIDA_MS));
      else m.d = Math.max(obj, m.d - (CAIDA_DB_S * dt) / 1000);
      const px = Math.round((1 - meterPos(m.d)) * 1000) / 10;
      if (px !== m.px) { m.px = px; m.iEl.style[m.prop] = px + '%'; }
    }
    requestAnimationFrame(pintarMedidores);
  }
  requestAnimationFrame(pintarMedidores);

  // ---------- Arrastre relativo (tocar no cambia nada; hay que deslizar).
  // doble(x, y): qué hacer con un doble toque sin arrastrar. Se detecta a mano porque «dblclick» no siempre
  // llega en pantallas táctiles.
  function bindDrag(target, addr, { axis = 'y', def = 0, pad = 16, doble = null } = {}) {
    let start = 0, startF = 0, pid = null, sy0 = 0, sx0 = 0, ultimoToque = 0, movido = false;
    target.addEventListener('pointerdown', (e) => {
      pid = e.pointerId; start = axis === 'y' ? e.clientY : e.clientX; startF = S.state[addr] ?? def;
      sx0 = e.clientX; sy0 = e.clientY; movido = false;
      target.setPointerCapture(pid); target.classList.add('drag'); dragging.add(addr);
    });
    if (doble) target.addEventListener('pointerup', (e) => {
      if (e.pointerId !== pid) return;
      if (movido) { ultimoToque = 0; return; } // fue un arrastre
      const t = Date.now();
      if (t - ultimoToque < 400) { ultimoToque = 0; doble(e.clientX, e.clientY); } else ultimoToque = t;
    });
    target.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      if (!movido) { // el temblor del dedo al tocar no cuenta como arrastre
        if (Math.hypot(e.clientX - sx0, e.clientY - sy0) < 5) return;
        movido = true; start = axis === 'y' ? e.clientY : e.clientX; startF = S.state[addr] ?? def;
        return;
      }
      const size = (axis === 'y' ? target.clientHeight : target.clientWidth) - pad;
      const delta = axis === 'y' ? start - e.clientY : e.clientX - start;
      send(addr, clamp(startF + delta / Math.max(40, size)));
    });
    const end = (e) => { if (e.pointerId !== pid) return; pid = null; target.classList.remove('drag'); dragging.delete(addr); asentar(addr); };
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
    // Sin rueda ni gestos del trackpad: al desplazar la página con dos dedos se movían parámetros sin querer.
  }

  // Ventanita junto al dedo: «¿Llevar a 0 dB?». Se cierra sola, con Esc o tocando fuera.
  const UNIDAD = 0.75; // 0 dB en la ley del fader de la XR18
  let cerrarUnidad = null;
  // cero: { f: posición de los 0 dB, pregunta: si hay que confirmar, texto: (f) => valor actual }
  function irACero(addr, x, y, cero, en) {
    cerrarUnidad?.();
    const f = S.state[addr] ?? 0;
    if (Math.abs(f - cero.f) < 0.0012) return; // ya está (la consola redondea a pasos de 1/1023)
    if (!cero.pregunta) { send(addr, cero.f); return; }
    const box = el('div', 'unidad');
    box.setAttribute('role', 'dialog');
    box.append(el('b', '', '¿Llevar a 0 dB?'), el('small', '', 'Ahora: ' + (cero.texto ? cero.texto(f) : fmtDb(f) + ' dB')));
    const si = el('button', 'si', 'Sí, a 0 dB'), no = el('button', '', 'Cancelar');
    const fila = el('div');
    fila.append(no, si);
    box.append(fila);
    // Dentro de una ventana (<dialog>), fuera de ella no se vería ni se podría pulsar.
    (en?.closest('dialog[open]') || document.body).append(box);
    if (box.showPopover) { box.popover = 'manual'; box.showPopover(); }
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
    box.style.top = Math.max(8, Math.min(innerHeight - h - 8, y - h - 16)) + 'px';
    const fuera = (e) => { if (!box.contains(e.target)) cerrar(); };
    const tecla = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } };
    const timer = setTimeout(() => cerrar(), 6000);
    function cerrar() {
      clearTimeout(timer); box.remove(); cerrarUnidad = null;
      document.removeEventListener('pointerdown', fuera, true); document.removeEventListener('keydown', tecla, true);
    }
    si.onclick = () => { send(addr, cero.f); cerrar(); };
    no.onclick = cerrar;
    setTimeout(() => { document.addEventListener('pointerdown', fuera, true); document.addEventListener('keydown', tecla, true); }, 0);
    cerrarUnidad = cerrar;
    si.focus({ preventScroll: true });
  }
  const CERO_FADER = { f: UNIDAD, pregunta: true };
  // Doble toque sobre un control: a su cero. Devuelve lo que espera bindDrag en «doble».
  const alCero = (target, addr, cero) => (x, y) => irACero(addr, x, y, cero, target);

  // ---------- Tira vertical
  // o: { name, sub, color, addr, meter, muteAddr, muteMode: 'button'|'tag', soloAddr, panAddr, star: {on, toggle}, master, onScribble }
  function scribble(root, o) {
    const sc = el('button', 'scribble');
    const col = colorOf(o.color);
    sc.style.setProperty('--c', col.c);
    root.style.setProperty('--c', col.off ? 'var(--acc)' : col.c); // relleno del fader con el color del canal
    sc.classList.toggle('inv', col.inv);
    sc.classList.toggle('off', col.off && !col.inv);
    // Palabras largas ("Guitarra", "Acústica"): letra algo menor para no partirlas.
    const longest = Math.max(0, ...String(o.name).split(/\s+/).map((w) => w.length));
    sc.append(el('span', 'nm' + (longest > 6 ? ' long' : ''), o.name));
    if (o.sub) sc.append(el('small', '', o.sub));
    sc.title = o.name;
    if (o.onScribble) sc.onclick = o.onScribble; else sc.tabIndex = -1;
    return sc;
  }
  function panEl(addr) {
    const pan = el('div', 'pan');
    const pf = el('div', 'pf'), pc = el('div', 'pc');
    pan.append(pf, pc);
    pan.title = 'Panorama (doble toque: centro)';
    bindDrag(pan, addr, { axis: 'x', def: 0.5, pad: 0, doble: () => send(addr, 0.5) });
    watch(addr, () => {
      const p = S.state[addr] ?? 0.5;
      pf.style.left = Math.min(p, 0.5) * 100 + '%';
      pf.style.width = Math.abs(p - 0.5) * 100 + '%';
      pc.style.left = p * 100 + '%';
    });
    return pan;
  }

  function strip(o) {
    const root = el('div', 'strip' + (o.master ? ' master' : ''));
    const sc = scribble(root, o);
    if (o.alerta) { const a = el('span', 'alerta', '⚠'); a.title = 'Saturó (llegó a 0 dB) hace menos de 15 s: baja la ganancia'; sc.append(a); }
    root.append(sc);
    if (o.panAddr) root.append(panEl(o.panAddr));
    // Canal sin salida al Main L/R: no se oye en la sala aunque el fader esté arriba. Se avisa en la tira.
    if (o.lrAddr) {
      const t = el('button', 'lrtag', 'Sin Main');
      t.type = 'button';
      t.title = 'No sale por el Main L/R: no se oye en la sala. Toca para cambiarlo.';
      t.onclick = o.onLr;
      root.append(t);
      watch(o.lrAddr, () => root.classList.toggle('sinlr', S.state[o.lrAddr] === 0));
    }

    const fz = el('div', 'fz');
    if (o.meter) {
      const m = el('div', 'meter' + (o.meter.length > 1 ? ' st' : ''));
      const i = el('i');
      m.append(i);
      fz.append(m);
      addMeter(i, o.meter, false, o.alerta ? root : null);
    }
    const tr = el('div', 'track');
    const fill = el('div', 'fill'), u = el('div', 'u'), cap = el('div', 'cap');
    u.style.top = 'calc(8px + (100% - 16px) * 0.25)';
    tr.append(fill, u, cap);
    fz.append(tr);
    root.append(fz);
    bindDrag(tr, o.addr, { doble: alCero(tr, o.addr, CERO_FADER) });
    tr.title = 'Desliza para mover · doble toque: 0 dB';

    const db = el('div', 'db');
    root.append(db);
    watch(o.addr, () => {
      const f = S.state[o.addr] ?? 0;
      cap.style.top = `calc(8px + (100% - 16px) * ${1 - f})`;
      fill.style.height = `calc((100% - 16px) * ${f})`;
      db.textContent = fmtDb(f);
    });

    if (o.muteAddr && o.muteMode === 'tag') {
      root.append(el('div', 'mutetag', 'MUTE'));
      watch(o.muteAddr, () => root.classList.toggle('muted', S.state[o.muteAddr] === 0));
    }
    // Solo encima y Mute debajo, cada uno a todo el ancho: más fáciles de acertar con el dedo.
    if ((o.muteAddr && o.muteMode === 'button') || o.soloAddr) {
      const btns = el('div', 'btns col');
      if (o.soloAddr) {
        const s = el('button', 'solo', 'S');
        s.title = 'Solo';
        s.onclick = () => send(o.soloAddr, S.state[o.soloAddr] ? 0 : 1);
        btns.append(s);
        watch(o.soloAddr, () => s.classList.toggle('on', !!S.state[o.soloAddr]));
      }
      if (o.muteAddr && o.muteMode === 'button') {
        const m = el('button', 'mute', 'M');
        m.title = 'Mute';
        m.onclick = () => send(o.muteAddr, S.state[o.muteAddr] === 0 ? 1 : 0);
        btns.append(m);
        watch(o.muteAddr, () => m.classList.toggle('on', S.state[o.muteAddr] === 0));
      }
      root.append(btns);
    }
    if (o.star) {
      const st = el('button', 'star' + (o.star.on ? ' on' : ''), '★');
      st.title = o.star.on ? 'Quitar de "Mis canales"' : 'Fijar en "Mis canales"';
      st.onclick = o.star.toggle;
      root.append(st);
    }
    return root;
  }

  // ---------- Fila horizontal (vista de lista en el móvil): nombre | fader + medidor | dB | ★
  function row(o) {
    const root = el('div', 'hrow' + (o.master ? ' master' : ''));
    root.append(scribble(root, o));
    const hz = el('div', 'hz');
    const tr = el('div', 'htrack');
    const fill = el('div', 'fill'), u = el('div', 'u'), cap = el('div', 'cap');
    u.style.left = 'calc(14px + (100% - 28px) * 0.75)';
    tr.append(fill, u, cap);
    hz.append(tr);
    bindDrag(tr, o.addr, { axis: 'x', pad: 28, doble: alCero(tr, o.addr, CERO_FADER) });
    tr.title = 'Desliza para mover · doble toque: 0 dB';
    if (o.meter) {
      const m = el('div', 'meter h');
      const i = el('i');
      m.append(i);
      hz.append(m);
      addMeter(i, o.meter, true);
    }
    if (o.panAddr) hz.append(panEl(o.panAddr));
    root.append(hz);
    const side = el('div', 'side');
    const db = el('div', 'db');
    side.append(db);
    if (o.muteAddr && o.muteMode !== 'button') side.append(el('div', 'mutetag', 'MUTE'));
    if (o.muteAddr) watch(o.muteAddr, () => root.classList.toggle('muted', S.state[o.muteAddr] === 0));
    if (o.muteMode === 'button' || o.soloAddr) {
      const btns = el('div', 'btns');
      if (o.muteAddr && o.muteMode === 'button') {
        const m = el('button', 'mute', 'M');
        m.onclick = () => send(o.muteAddr, S.state[o.muteAddr] === 0 ? 1 : 0);
        watch(o.muteAddr, () => m.classList.toggle('on', S.state[o.muteAddr] === 0));
        btns.append(m);
      }
      if (o.soloAddr) {
        const so = el('button', 'solo', 'S');
        so.onclick = () => send(o.soloAddr, S.state[o.soloAddr] ? 0 : 1);
        watch(o.soloAddr, () => so.classList.toggle('on', !!S.state[o.soloAddr]));
        btns.append(so);
      }
      side.append(btns);
    }
    root.append(side);
    watch(o.addr, () => {
      const f = S.state[o.addr] ?? 0;
      cap.style.left = `calc(14px + (100% - 28px) * ${f})`;
      fill.style.width = `calc((100% - 28px) * ${f})`;
      db.textContent = fmtDb(f);
    });
    if (o.star) {
      const st = el('button', 'star' + (o.star.on ? ' on' : ''), '★');
      st.title = o.star.on ? 'Quitar de "Mis canales"' : 'Fijar en "Mis canales"';
      st.onclick = o.star.toggle;
      root.append(st);
    } else root.append(el('span'));
    return root;
  }

  // Lista vertical de filas por grupos (plegables).
  function list(groups, key) {
    const box = el('div', 'list');
    for (const g of groups) {
      const sec = el('section', 'lgrp');
      const k = `grp-${key}-${g.nombre}`;
      if (localStorage.getItem(k) === '1') sec.classList.add('closed');
      const b = el('button', 'lname', g.nombre);
      b.append(el('span', '', String(g.items.length)));
      b.onclick = () => { const c = sec.classList.toggle('closed'); localStorage.setItem(k, c ? '1' : '0'); };
      const rows = el('div', 'lrows');
      rows.append(...g.items);
      sec.append(b, rows);
      box.append(sec);
    }
    return box;
  }

  // Nombres: nunca partir una palabra; si no cabe, letra más pequeña hasta que quepa.
  function fitNames(root) {
    for (const n of root.querySelectorAll('.scribble .nm')) {
      n.style.fontSize = '';
      let fs = parseFloat(getComputedStyle(n).fontSize);
      while (n.scrollWidth > n.clientWidth && fs > 8) { fs -= 0.5; n.style.fontSize = fs + 'px'; }
    }
  }

  // ---------- Páginas: las tiras que caben en el ancho, sin scroll horizontal.
  // "Todos" (tablet/PC) encoge las tiras para ver la consola entera de un vistazo.
  // groups: [{ nombre, items: [elementos .strip] }]
  const pageOf = {};
  let relayout = null;
  const chipsDe = []; // [chip, grupo] de la barra de páginas actual
  on('clip', () => { for (const [c, g] of chipsDe) c.classList.toggle('clip', g.items.some((it) => it.classList.contains('clip'))); });
  let resizeT = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => relayout?.(), 80); });
  on('layout', () => relayout?.());

  function paged(host, key, groups, masters, opts = {}) {
    const col = el('div', 'mixcol');
    const bar = el('nav', 'pagebar');
    const mixer = el('div', 'mixer paged');
    col.append(bar, mixer);
    host.append(col, masters);
    const ovKey = 'todos-' + key[0];
    let pages = [];

    const px = (v) => parseFloat(v) || 0;
    function go(i) {
      pageOf[key] = Math.max(0, Math.min(pages.length - 1, i));
      relayout();
    }

    function layout() {
      if (!mixer.isConnected) return;
      const narrow = innerWidth <= 600;
      const dosFilas = !narrow && modoCompacto() === 2; // Compacta → «2 filas»: todo en pantalla
      const over = !narrow && (dosFilas || localStorage.getItem(ovKey) === '1');
      const cs = getComputedStyle(mixer);
      const W = mixer.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
      const H = mixer.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
      mixer.innerHTML = '';
      bar.innerHTML = '';
      mixer.classList.toggle('overview', over);
      mixer.style.removeProperty('--sw');
      mixer.style.removeProperty('--sh');
      const GAP = 6, GGAP = narrow ? 8 : 10, LBL = narrow ? 0 : 34; // en el móvil el nombre del grupo va en la barra
      const closedK = (g) => `grp-${key[0]}-${g.nombre}`;
      const isClosed = (g) => !over && localStorage.getItem(closedK(g)) === '1';

      if (over) {
        // Todas las tiras en 1–3 filas; buscamos el ancho mayor que quepa.
        const items = [];
        groups.forEach((g, gi) => g.items.forEach((it, i) => items.push({ it, first: i === 0 && gi > 0 })));
        const fits = (w, rows) => {
          let r = 1, x = 0;
          for (const { first } of items) {
            const need = (x ? GAP : 0) + (first && x ? 8 : 0) + w;
            if (x + need > W && x) { r++; x = w; } else x += need;
          }
          return r <= rows;
        };
        const sw0 = px(getComputedStyle(document.body).getPropertyValue('--sw')) || 84;
        let best = null;
        // «2 filas»: mitad y mitad, con las tiras tan anchas como quepan (hasta 1,5 veces lo normal).
        const mitad = dosFilas ? Math.ceil(items.length / 2) : -1;
        if (dosFilas) {
          const ancho = (arr) => (W - (arr.length - 1) * GAP - arr.filter((x, i) => i > 0 && x.first).length * 8) / Math.max(1, arr.length);
          best = { rows: 2, w: Math.floor(Math.max(24, Math.min(sw0 * 1.5, ancho(items.slice(0, mitad)), ancho(items.slice(mitad))))), h: Math.floor((H - GAP) / 2) };
        }
        for (let rows = 1; rows <= 3 && !dosFilas; rows++) {
          const h = (H - (rows - 1) * GAP) / rows;
          if (rows > 1 && h < 190) break;
          let lo = 24, hi = sw0;
          while (hi - lo > 0.5) { const m = (lo + hi) / 2; if (fits(m, rows)) lo = m; else hi = m; }
          best = { rows, w: Math.floor(lo), h: Math.floor(h) };
          if (lo >= 54) break;
        }
        mixer.style.setProperty('--sw', best.w + 'px');
        mixer.style.setProperty('--sh', best.h + 'px');
        mixer.classList.toggle('tiny', best.w < 54);
        items.forEach(({ it, first }, i) => {
          if (i === mitad) mixer.append(el('div', 'brk'));
          it.classList.toggle('gfirst', first && i !== mitad);
          mixer.append(it);
        });
        const t = el('span', 'pg', `${items.length} canales`);
        bar.append(t, el('span', 'grow'));
      } else {
        // Reparto en páginas: cada grupo arranca con su etiqueta; un grupo puede seguir en la página siguiente.
        // Se reparte con tiras algo más estrechas (85 %) y luego se ensanchan para llenar el ancho.
        const base = px(getComputedStyle(document.body).getPropertyValue('--sw')) || 84;
        const sw = Math.floor(base * 0.85);
        pages = [];
        let cur = [], used = 0;
        const flush = () => { if (cur.length) pages.push(cur); cur = []; used = 0; };
        for (const g of groups) {
          if (isClosed(g)) {
            const cost = (used ? GGAP : 0) + LBL;
            if (used + cost > W) flush();
            used += (used ? GGAP : 0) + LBL;
            cur.push({ g, items: [] });
            continue;
          }
          let seg = null;
          for (const it of g.items) {
            let cost = seg ? GAP + sw : (used ? GGAP : 0) + (LBL ? LBL + GAP : 0) + sw;
            if (used + cost > W && cur.length) { flush(); seg = null; cost = (LBL ? LBL + GAP : 0) + sw; }
            if (!seg) { seg = { g, items: [] }; cur.push(seg); }
            seg.items.push(it);
            used += cost;
          }
        }
        flush();
        if (!pages.length) pages = [[]];
        // Ancho común: el que llena la página más apretada (máx. +20 % del normal).
        let w = base * 1.2;
        for (const pg of pages.slice(0, -1).length ? pages.slice(0, -1) : pages) {
          let fixed = 0, n = 0;
          pg.forEach((seg, i) => {
            fixed += (i ? GGAP : 0) + (LBL && (seg.items.length || isClosed(seg.g)) ? LBL + (seg.items.length ? GAP : 0) : 0);
            fixed += Math.max(0, seg.items.length - 1) * GAP;
            n += seg.items.length;
          });
          if (n) w = Math.min(w, (W - fixed) / n);
        }
        mixer.style.setProperty('--sw', Math.max(sw, Math.floor(w)) + 'px');
        const p = Math.max(0, Math.min(pages.length - 1, pageOf[key] ?? 0));
        pageOf[key] = p;
        for (const seg of pages[p]) {
          const gEl = el('section', 'grp' + (isClosed(seg.g) ? ' closed' : ''));
          if (LBL) {
            const b = el('button', 'gname', seg.g.nombre);
            b.dataset.n = seg.g.items.length;
            b.title = isClosed(seg.g) ? `${seg.g.nombre}: ${seg.g.items.length} plegados (toca para verlos)` : `Plegar ${seg.g.nombre}`;
            b.onclick = () => {
              const k = closedK(seg.g);
              localStorage.setItem(k, localStorage.getItem(k) === '1' ? '0' : '1');
              relayout();
            };
            gEl.append(b);
          }
          const box = el('div', 'gstrips');
          box.append(...seg.items);
          gEl.append(box);
          mixer.append(gEl);
        }
        // Barra: [‹ 1/3 ›]  grupos (salta a su página). Las flechas juntas, para pasar rápido.
        const prev = el('button', 'nav prev', '‹'), next = el('button', 'nav next', '›');
        prev.title = 'Página anterior'; next.title = 'Página siguiente';
        prev.disabled = p === 0; next.disabled = p === pages.length - 1;
        prev.onclick = () => go(p - 1); next.onclick = () => go(p + 1);
        const chips = el('div', 'chips');
        chipsDe.length = 0;
        const here = new Set(pages[p].map((s) => s.g));
        for (const g of groups) {
          const c = el('button', here.has(g) ? 'on' : '', g.nombre);
          c.classList.toggle('clip', g.items.some((it) => it.classList.contains('clip')));
          chipsDe.push([c, g]);
          c.onclick = () => go(pages.findIndex((pg) => pg.some((s) => s.g === g)));
          chips.append(c);
        }
        const pager = el('div', 'pager');
        pager.append(prev, el('span', 'pg', `${p + 1}/${pages.length}`), next);
        bar.append(pager, chips);
        requestAnimationFrame(() => chips.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      }
      if (opts.extra) bar.append(opts.extra);
      if (!narrow && !dosFilas) {
        const ov = el('button', 'ov' + (over ? ' on' : ''), over ? 'Páginas' : 'Todos');
        ov.title = over ? 'Volver a la vista por páginas' : 'Ver todos los canales a la vez';
        ov.onclick = () => { localStorage.setItem(ovKey, over ? '0' : '1'); relayout(); };
        bar.append(ov);
      }
    }

    // Deslizar para cambiar de página (fuera de faders y panoramas).
    let sx = null, sy = 0, swiped = 0;
    mixer.addEventListener('pointerdown', (e) => {
      sx = e.target.closest('.track, .pan') || mixer.classList.contains('overview') ? null : e.clientX; sy = e.clientY;
    });
    mixer.addEventListener('pointerup', (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      sx = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = Date.now(); go((pageOf[key] ?? 0) + (dx < 0 ? 1 : -1)); }
    });
    mixer.addEventListener('click', (e) => { if (Date.now() - swiped < 400) { e.stopPropagation(); e.preventDefault(); } }, true);

    const fit = () => fitNames(host);
    relayout = () => { layout(); requestAnimationFrame(fit); };
    layout();
    requestAnimationFrame(fit);
    return { layout, go };
  }
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea, dialog') || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') document.querySelector('.pagebar .next:not(:disabled)')?.click();
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') document.querySelector('.pagebar .prev:not(:disabled)')?.click();
  });

  // ---------- Grupos plegables
  function group(nombre, items, key) {
    const g = el('section', 'grp');
    const k = `grp-${key}-${nombre}`;
    if (localStorage.getItem(k) === '1') g.classList.add('closed');
    const b = el('button', 'gname', nombre);
    b.onclick = () => { const c = g.classList.toggle('closed'); localStorage.setItem(k, c ? '1' : '0'); };
    const box = el('div', 'gstrips');
    box.append(...items);
    g.append(b, box);
    return g;
  }

  // Reparte las tiras visibles en los grupos configurados (+ "Otros" con lo que no esté en ninguno).
  function groupedStrips(filter) {
    const visible = S.strips.filter(filter);
    const used = new Set();
    const out = [];
    for (const g of S.grupos) {
      const items = g.ids.map((id) => visible.find((s) => s.id === id)).filter((s) => s && !used.has(s.id));
      items.forEach((s) => used.add(s.id));
      if (items.length) out.push({ nombre: g.nombre, items });
    }
    const rest = visible.filter((s) => !used.has(s.id));
    if (rest.length) out.push({ nombre: 'Otros', items: rest });
    return out;
  }

  // ---------- Botones de cabecera
  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // Tres vistas: normal → compacta (tiras más estrechas) → «2 filas» (todos los canales en pantalla, en dos filas).
  const modoCompacto = () => Math.max(0, Math.min(2, Number(localStorage.getItem('compacta')) || 0));
  function compactButton(btn) {
    const TXT = ['Compacta', 'Compacta', '2 filas'];
    const TIT = ['Vista normal. Toca para tiras más estrechas', 'Vista compacta. Toca para ver todos los canales en 2 filas', 'Todos los canales en 2 filas. Toca para volver a la vista normal'];
    const apply = (m) => {
      document.body.classList.toggle('compacta', m > 0);
      document.body.classList.toggle('dosfilas', m === 2);
      btn.classList.toggle('on', m > 0);
      btn.textContent = TXT[m]; btn.title = TIT[m];
    };
    apply(modoCompacto());
    btn.onclick = () => { const m = (modoCompacto() + 1) % 3; localStorage.setItem('compacta', String(m)); apply(m); emit('layout'); };
  }

  let lock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.onrelease = () => (lock = null); } } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  function fullscreenButton(btn, onFail) {
    btn.onclick = async () => {
      const d = document;
      try {
        if (d.fullscreenElement || d.webkitFullscreenElement) await (d.exitFullscreen || d.webkitExitFullscreen).call(d);
        else await (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen).call(d.documentElement);
      } catch { onFail?.(); }
      keepAwake();
    };
  }

  const stripName = (s) => S.state[s.base + '/config/name'] || s.label;
  const stripColor = (s) => S.state[s.base + '/config/color'] ?? 0;
  const busName = (b) => S.state[`/bus/${b}/config/name`] || `Mezcla ${b}`;

  return {
    S, on, emit, el, $, toDb, fromDb, fmtDb, clamp, pad2, colorOf, SCRIBBLE,
    idioma: window.XRIdioma?.id || 'es', ponIdioma: (n) => window.XRIdioma?.poner(n),
    getPin, setPin, login, esperaPin: () => esperaPin, post, send, connect, presencia, cid, watch, refresh, resetWatches, ambito, soltar, vigilados, addMeter, meterDb, bindDrag, alCero, irACero, UNIDAD,
    strip, row, list, paged, group, groupedStrips, compactButton, cssVar, fullscreenButton, stripName, stripColor, busName,
  };
})();
