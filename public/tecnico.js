'use strict';
// Modo técnico: control completo de la consola (protegido por PIN).
{
  const { S, el, $, pad2, clamp } = XR;
  const { preguntar } = XRDialogo;
  let layer = localStorage.getItem('tec-layer') || 'lr'; // 'lr' | 'b1'..'b6' | 'f1'..'f4'
  let authed = false;

  // Solo: /-stat/solosw/NN. Numeración POR VERIFICAR con diagnostico.js:
  // 01-16 canales, 17 aux, 18-21 FX 1-4, 22-27 buses, 28-31 FX sends, 32 LR.
  const SOLO = {
    strip: (s) => '/-stat/solosw/' + pad2(s.kind === 'ch' ? Number(s.id.slice(2)) : s.id === 'aux' ? 17 : 17 + Number(s.id.slice(2))),
    bus: (b) => '/-stat/solosw/' + pad2(21 + b),
    fxsend: (f) => '/-stat/solosw/' + pad2(27 + f),
    lr: '/-stat/solosw/32',
  };

  const linked = (b) => { const o = b % 2 ? b : b - 1; return S.state[`/config/buslink/${o}-${o + 1}`] === 1; };
  const fxName = (f) => S.state[`/fxsend/${f}/config/name`] || `FX ${f}`;

  // ---------------------------------------------------------------- PIN
  function pinScreen(msg) {
    authed = false;
    ['layer', 'btnTools', 'btnFbd', 'btnOut'].forEach((id) => ($(id).hidden = true));
    const main = $('main');
    main.innerHTML = '';
    const box = el('form', 'pinbox');
    box.innerHTML = '<h2>Modo técnico</h2><p>Introduce el PIN para controlar la consola completa.</p>';
    const inp = el('input');
    inp.type = 'password'; inp.inputMode = 'numeric'; inp.autocomplete = 'current-password'; inp.placeholder = 'PIN';
    const err = el('div', 'err', msg || '');
    const ok = el('button', 'primary', 'Entrar');
    box.append(inp, err, ok);
    box.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true; err.textContent = '';
      if (await XR.login(inp.value)) { XR.setPin(inp.value); authed = true; render(); }
      else { const s = XR.esperaPin(); err.textContent = s ? `Demasiados intentos. Espera ${s} s y prueba otra vez.` : 'PIN incorrecto.'; ok.disabled = false; inp.select(); }
    };
    main.append(box);
    setTimeout(() => inp.focus(), 50);
  }

  // ---------------------------------------------------------------- Capas
  function layers() {
    const out = [{ v: 'lr', t: 'Principal (LR)' }];
    for (let b = 1; b <= 6; b++) {
      if (b % 2 === 0 && linked(b)) continue;
      out.push({ v: 'b' + b, t: `${linked(b) ? `Mezcla ${b}-${b + 1}` : `Mezcla ${b}`} · ${XR.busName(b)}` });
    }
    for (let f = 1; f <= 4; f++) out.push({ v: 'f' + f, t: `FX ${f} · ${fxName(f)}` });
    return out;
  }

  function fillLayerSelect() {
    const sel = $('layer');
    const ls = layers();
    if (!ls.some((l) => l.v === layer)) layer = 'lr';
    sel.innerHTML = '';
    for (const l of ls) { const o = el('option', '', l.t); o.value = l.v; sel.append(o); }
    sel.value = layer;
    sel.hidden = false;
  }

  function stripFor(s) {
    const kind = layer[0], n = Number(layer.slice(1));
    let addr, panAddr = null;
    if (kind === 'l') { addr = s.base + '/mix/fader'; panAddr = s.base + '/mix/pan'; }
    else if (kind === 'b') { addr = `${s.base}/mix/${pad2(n)}/level`; if (linked(n)) panAddr = `${s.base}/mix/${pad2(n)}/pan`; }
    else addr = `${s.base}/mix/${pad2(6 + n)}/level`;
    // Si el canal tiene EQ 1 y EQ 2, la tira muestra cuál está activa.
    const sl = s.kind === 'ch' && S.eqSlots[Number(s.id.slice(2))];
    const sub = sl && sl.slots?.[1] ? sl.nombres[sl.activo - 1] || 'EQ ' + sl.activo : null;
    const root = XR.strip({
      name: XR.stripName(s), sub, color: XR.stripColor(s), addr, panAddr, meter: s.meter,
      muteAddr: s.base + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(s), alerta: true,
      lrAddr: kind === 'l' ? s.base + '/mix/lr' : null, // en la capa del Main, avisa si el canal no sale por él
      onLr: () => (s.kind === 'ch' ? openChannel(s, 'can') : /^fx\d$/.test(s.id) ? openFx(Number(s.id.slice(2))) : openRename(s.base, XR.stripName(s), true)),
      onScribble: () => (s.kind === 'ch' ? openChannel(s) : /^fx\d$/.test(s.id) ? openFx(Number(s.id.slice(2))) : openRename(s.base, XR.stripName(s))),
    });
    if (s.kind === 'ch') {
      // Silenciado por un grupo de mute activo: se marca aunque su propio M esté apagado.
      const upd = () => root.classList.toggle('mgmuted', [1, 2, 3, 4].some((g) => S.state['/config/mute/' + g] && ((S.state[s.base + '/grp/mute'] ?? 0) & (1 << (g - 1)))));
      for (const g of [1, 2, 3, 4]) XR.watch('/config/mute/' + g, upd);
      XR.watch(s.base + '/grp/mute', upd);
    }
    return root;
  }

  const busStrip = (b, master) => XR.strip({
    name: XR.busName(b), sub: master ? 'Master' : null, color: S.state[`/bus/${b}/config/color`] ?? 0,
    addr: `/bus/${b}/mix/fader`, meter: S.meterMap.bus[b - 1], master,
    muteAddr: `/bus/${b}/mix/on`, muteMode: 'button', soloAddr: SOLO.bus(b), alerta: true,
    onScribble: () => openSalida(`/bus/${b}`),
  });
  const fxStrip = (f, master) => XR.strip({
    name: fxName(f), sub: master ? 'Master' : null, color: S.state[`/fxsend/${f}/config/color`] ?? 0,
    addr: `/fxsend/${f}/mix/fader`, meter: S.meterMap.fxsend[f - 1], master,
    muteAddr: `/fxsend/${f}/mix/on`, muteMode: 'button', soloAddr: SOLO.fxsend(f), alerta: true,
    onScribble: () => openFx(f),
  });

  // DCA de la consola: un fader que sube/baja varios canales a la vez (sin medidor propio).
  const dcaName = (d) => S.state[`/dca/${d}/config/name`] || `DCA ${d}`;
  const dcaStrip = (d) => XR.strip({
    name: dcaName(d), sub: 'DCA', color: S.state[`/dca/${d}/config/color`] ?? 0, addr: `/dca/${d}/fader`,
    muteAddr: `/dca/${d}/on`, muteMode: 'button', onScribble: () => openDca(d),
  });
  // Grupos de mute: 4 botones siempre a mano en la barra de páginas.
  const muteName = (g) => S.muteNombres[g - 1] || String(g);
  function muteBar() {
    const bar = el('div', 'mgbar');
    const lbl = el('button', 'mglbl');
    lbl.type = 'button';
    // Engranaje: deja claro que este botón configura los grupos (los de al lado los activan).
    lbl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg><span>Mute</span>';
    lbl.title = 'Configurar los grupos de mute: nombre y canales de cada grupo';
    lbl.setAttribute('aria-label', 'Configurar grupos de mute');
    lbl.onclick = () => openMute(1);
    bar.append(lbl);
    for (const g of [1, 2, 3, 4]) {
      const a = `/config/mute/${g}`;
      const b = el('button', 'mg', muteName(g));
      const n = S.strips.filter((x) => (S.state[x.base + '/grp/mute'] ?? 0) & (1 << (g - 1))).map(XR.stripName);
      b.title = `Grupo de mute ${g}${S.muteNombres[g - 1] ? ' · ' + S.muteNombres[g - 1] : ''}: ${n.length ? n.join(', ') : 'sin canales asignados'}`;
      b.classList.toggle('vacio', !n.length);
      b.onclick = () => XR.send(a, S.state[a] ? 0 : 1);
      XR.watch(a, () => b.classList.toggle('on', !!S.state[a]));
      bar.append(b);
    }
    return bar;
  }

  // ---------------------------------------------------------------- Render
  function render() {
    if (!S.cfg) return;
    $('subtitle').textContent = S.mixerName || 'XR18';
    if (!S.cfg.tecnico) { $('main').innerHTML = '<div class="pinbox"><h2>Modo técnico desactivado</h2><p>Pon un "pinTecnico" en config.json y reinicia el servidor.</p></div>'; return; }
    if (!authed) { if (!$('main').querySelector('form.pinbox')) pinScreen(); return; }
    ['btnTools', 'btnFbd', 'btnOut'].forEach((id) => ($(id).hidden = false));
    fillLayerSelect();
    XR.resetWatches();
    const main = $('main');
    main.innerHTML = '';
    const masters = el('div', 'masters');
    const kind = layer[0], n = Number(layer.slice(1));
    const filter = (s) => kind !== 'f' || s.kind === 'ch'; // los retornos FX no se envían a los FX
    const groups = XR.groupedStrips(filter).map((g) => ({ nombre: g.nombre, items: g.items.map(stripFor) }));
    if (kind === 'l') {
      groups.push({ nombre: 'Buses', items: [1, 2, 3, 4, 5, 6].map((b) => busStrip(b, false)) });
      groups.push({ nombre: 'FX sends', items: [1, 2, 3, 4].map((f) => fxStrip(f, false)) });
      groups.push({ nombre: 'DCA', items: [1, 2, 3, 4].map(dcaStrip) });
      masters.append(XR.strip({
        name: 'Main LR', sub: 'Master', color: 7, addr: '/lr/mix/fader', meter: S.meterMap.lr, master: true,
        panAddr: '/lr/mix/pan', muteAddr: '/lr/mix/on', muteMode: 'button', soloAddr: SOLO.lr, alerta: true,
        onScribble: () => openSalida('/lr'),
      }));
    } else if (kind === 'b') masters.append(busStrip(n, true));
    else masters.append(fxStrip(n, true));
    XR.paged(main, 't' + layer, groups, masters, { extra: muteBar() });
    if ($('chDlg').open) reabrir?.();
    if ($('nameDlg').open) reabrirNombre?.();
    if ($('roDlg').open) roPinta?.(true); // sus controles también se vigilan de nuevo
  }

  $('layer').onchange = (e) => { layer = e.target.value; localStorage.setItem('tec-layer', layer); render(); };
  $('btnOut').onclick = () => { XR.setPin(''); pinScreen(); };
  XR.on('eqslots', render);
  XR.compactButton($('btnCompact'));
  XR.fullscreenButton($('btnFs'));
  XR.on('denied', () => { XR.setPin(''); pinScreen('El PIN ya no es válido.'); });

  // ---------------------------------------------------------------- Controles de parámetros
  const lin = (a, b) => (f) => a + (b - a) * f;
  const logm = (a, b) => (f) => a * Math.pow(b / a, f);
  const unlog = (a, b) => (v) => Math.log(v / a) / Math.log(b / a);
  const hz = (v) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz');
  const ms = (v) => (v >= 100 ? Math.round(v) : v.toFixed(v < 10 ? 1 : 0)) + ' ms';
  const dbf = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB';

  // Dónde están los 0 dB de un control (null si no tiene). Se pregunta antes si llegar ahí puede subir el volumen de golpe;
  // las ganancias que se quedan neutras a 0 dB (EQ, ajuste de USB, compensación) van directas.
  function ceroDe(toV, fmt) {
    if (!/ dB$/.test(fmt(toV(1)))) return null;
    const a = toV(0), b = toV(1), texto = (f) => fmt(toV(f));
    if (a === 0 && b === 1) return { f: XR.UNIDAD, pregunta: true, texto }; // ley del fader
    if (a > 0 || b < 0) return null;
    const f = -a / (b - a);
    return { f, pregunta: f !== 0 && Math.abs(f - 0.5) > 0.001, texto };
  }
  function param(label, addr, toV, fmt, def = 0, cero = ceroDe(toV, fmt)) {
    const row = el('div', 'prm');
    const hs = el('div', 'hs'), hf = el('div', 'hf'), hc = el('div', 'hc'), out = el('output');
    hs.append(hf, hc);
    row.append(el('span', '', label), hs, out);
    XR.bindDrag(hs, addr, { axis: 'x', def, pad: 0, doble: cero && XR.alCero(hs, addr, cero) });
    if (cero) hs.title = cero.centro ? 'Panorama (doble toque: centro)' : 'Desliza para mover · doble toque: 0 dB';
    XR.watch(addr, () => {
      const f = S.state[addr] ?? def;
      hf.style.width = f * 100 + '%';
      hc.style.left = f * 100 + '%';
      out.textContent = fmt(toV(f));
    });
    return row;
  }
  function toggle(label, addr, cls = '') {
    const b = el('button', 'tg ' + cls, label);
    b.type = 'button';
    b.onclick = () => XR.send(addr, S.state[addr] ? 0 : 1);
    XR.watch(addr, () => b.classList.toggle('on', !!S.state[addr]));
    return b;
  }
  function choice(label, addr, options) {
    const row = el('label', 'sel-row');
    const sel = el('select');
    options.forEach((t, i) => { const o = el('option', '', t); o.value = i; sel.append(o); });
    sel.onchange = () => XR.send(addr, Number(sel.value));
    // Si el valor aún no ha llegado de la consola, en blanco (antes mostraba la primera opción).
    XR.watch(addr, () => { if (S.state[addr] === undefined) sel.selectedIndex = -1; else sel.value = S.state[addr]; });
    row.append(el('span', '', label), sel);
    return row;
  }
  const box = (...kids) => { const d = el('div', 'prms'); d.append(...kids); return d; };
  const rowOf = (...kids) => { const d = el('div', 'row'); d.append(...kids); return d; };

  // ---------------------------------------------------------------- Gráficas
  function canvasCtx(cv) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }
  const FMIN = 20, FMAX = 20000;
  const fx = (f, w) => (Math.log(f / FMIN) / Math.log(FMAX / FMIN)) * w;
  const xf = (x, w) => FMIN * Math.pow(FMAX / FMIN, clamp(x / w));

  // Respuesta de un filtro bicuadrático (fórmulas RBJ) en dB.
  function biquadDb(type, f0, gain, Q, f) {
    const fs = 48000, w0 = (2 * Math.PI * f0) / fs, w = (2 * Math.PI * f) / fs;
    const A = Math.pow(10, gain / 40), cs = Math.cos(w0), al = Math.sin(w0) / (2 * Q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 0) { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; } // low cut (HP)
    else if (type === 5) { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; } // high cut (LP)
    else if (type === 1 || type === 4) {
      const s = type === 1 ? 1 : -1, sq = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - s * (A - 1) * cs + sq); b1 = s * 2 * A * ((A - 1) - s * (A + 1) * cs); b2 = A * ((A + 1) - s * (A - 1) * cs - sq);
      a0 = (A + 1) + s * (A - 1) * cs + sq; a1 = -s * 2 * ((A - 1) + s * (A + 1) * cs); a2 = (A + 1) + s * (A - 1) * cs - sq;
    } else { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; } // PEQ / VEQ
    const c1 = Math.cos(w), c2 = Math.cos(2 * w), s1 = Math.sin(w), s2 = Math.sin(2 * w);
    const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
    return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }

  const BAND_COLORS = ['#ff6b6b', '#ffd21f', '#3fd25a', '#33b8ff', '#c77dff', '#ff9f43'];
  const EQ = {
    f: logm(20, 20000), uf: unlog(20, 20000),
    g: lin(-15, 15),
    q: logm(10, 0.3),
  };
  const HPF = logm(20, 400);
  let rtaOn = localStorage.getItem('rta') !== '0';

  function eqBands(b, st = S.state, nb = 4) {
    return Array.from({ length: nb }, (_, k) => k + 1).map((n) => ({
      n, type: st[`${b}/eq/${n}/type`] ?? 2,
      f: EQ.f(st[`${b}/eq/${n}/f`] ?? 0.5), g: EQ.g(st[`${b}/eq/${n}/g`] ?? 0.5), q: EQ.q(st[`${b}/eq/${n}/q`] ?? 0.5),
    }));
  }
  // Respuesta total (EQ + paso alto) en dB a la frecuencia f, para un estado dado.
  function responseDb(b, st, f, nb = 4) {
    const eqOn = !!st[b + '/eq/on'];
    let db = eqOn ? eqBands(b, st, nb).reduce((a, k) => a + biquadDb(k.type, k.f, k.g, k.q, f), 0) : 0;
    if (st[b + '/preamp/hpon']) db += biquadDb(0, HPF(st[b + '/preamp/hpf'] ?? 0), 0, 0.707, f);
    return db;
  }

  // opts: { propuesta: estado con los cambios del asistente (se dibuja encima), sinPuntos,
  //         nb: bandas de la EQ (6 en buses y LR), canal: canal del espectro, marcas: [{ f, color, texto }] }
  function drawEq(cv, b, opts = {}) {
    const { g, w, h } = canvasCtx(cv);
    const C = (n) => XR.cssVar(n);
    const yOf = (db) => h / 2 - (db / 18) * (h / 2);
    g.strokeStyle = C('--g-grid'); g.lineWidth = 1; g.font = '10px system-ui'; g.fillStyle = C('--g-label');
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = fx(f, w); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 3, h - 5); }
    for (const d of [-12, -6, 0, 6, 12]) { const y = yOf(d); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillText((d > 0 ? '+' : '') + d, 4, y - 3); }

    // Espectro: el suavizado del servidor si es de este canal; si no, el RTA en bruto.
    const nb = opts.nb || 4;
    const num = opts.canal ?? Number(b.slice(-2));
    const an = S.analisis && S.analisis.canal === num ? S.analisis : null;
    const ocupado = S.acoples.activo && typeof num === 'number'; // el detector de acoples usa el analizador
    if ((rtaOn || opts.canal) && !ocupado && (an || (!opts.canal && S.rta.length))) {
      const vals = an ? an.espectro : S.rta;
      const top = Math.max(...vals) + 6, range = 60;
      const ys = (db) => clamp((top - db) / range) * h;
      g.beginPath(); g.moveTo(0, h);
      vals.forEach((db, i) => g.lineTo((i / (vals.length - 1)) * w, ys(db)));
      g.lineTo(w, h); g.closePath();
      g.fillStyle = C('--g-spec'); g.fill();
      g.beginPath(); vals.forEach((db, i) => { const x = (i / (vals.length - 1)) * w; i ? g.lineTo(x, ys(db)) : g.moveTo(x, ys(db)); });
      g.strokeStyle = C('--g-spec-line'); g.lineWidth = 1.5; g.stroke();
      // Resonancias detectadas por el servidor
      const marcas = opts.marcas || (an ? an.resonancias.map((r) => ({ f: r.f, color: '#e5484d', texto: hz(r.f) })) : []);
      let lastX = -1e9;
      for (const r of [...marcas].sort((a, b) => a.f - b.f)) {
        const x = fx(r.f, w), i = Math.round((Math.log(r.f / 20) / Math.log(1000)) * (vals.length - 1)), y = Math.max(28, ys(vals[i]) - 8);
        g.fillStyle = r.color; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 6, y - 10); g.lineTo(x + 6, y - 10); g.closePath(); g.fill();
        if (x - lastX > 62) { g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText(r.texto, x, y - 14); g.textAlign = 'start'; lastX = x; }
      }
    }

    // Lo que hace cada banda, en su color (de la propuesta, si la hay)
    const bandSt = opts.propuesta || S.state;
    if (bandSt[b + '/eq/on']) for (const k of eqBands(b, bandSt, nb)) {
      const corte = k.type === 0 || k.type === 5;
      if (!corte && Math.abs(k.g) < 0.25) continue;
      const col = BAND_COLORS[k.n - 1];
      g.beginPath(); g.moveTo(0, yOf(0));
      for (let x = 0; x <= w; x += 2) g.lineTo(x, clamp(yOf(biquadDb(k.type, k.f, k.g, k.q, xf(x, w))), 0, h));
      g.lineTo(w, yOf(0)); g.closePath();
      g.globalAlpha = 0.16; g.fillStyle = col; g.fill();
      g.globalAlpha = 0.75; g.strokeStyle = col; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
    }

    // Curva total actual (y la propuesta del asistente, si la hay)
    const eqOn = !!S.state[b + '/eq/on'];
    const curve = (st, color, width, dash) => {
      g.beginPath();
      for (let x = 0; x <= w; x += 2) { const y = clamp(yOf(responseDb(b, st, xf(x, w), nb)), 0, h); x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.setLineDash(dash || []); g.strokeStyle = color; g.lineWidth = width; g.stroke(); g.setLineDash([]);
    };
    curve(S.state, eqOn ? C('--g-curve') : C('--g-label'), 2, opts.propuesta ? [5, 4] : null);
    if (opts.propuesta) curve(opts.propuesta, C('--acc'), 3);
    // Puntos de banda
    const bands = eqBands(b, S.state, nb);
    if (!opts.sinPuntos) for (const k of bands) {
      const x = fx(k.f, w), y = k.type === 0 || k.type === 5 ? yOf(0) : yOf(k.g);
      g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fillStyle = BAND_COLORS[k.n - 1]; g.globalAlpha = eqOn ? 1 : 0.4; g.fill(); g.globalAlpha = 1;
      g.fillStyle = '#111'; g.font = 'bold 12px system-ui'; g.textAlign = 'center'; g.fillText(k.n, x, y + 4); g.textAlign = 'start';
    }
    cv._pts = bands.map((k) => ({ n: k.n, x: fx(k.f, w), y: k.type === 0 || k.type === 5 ? yOf(0) : yOf(k.g), cut: k.type === 0 || k.type === 5 }));
    cv._yToDb = (y) => ((h / 2 - y) / (h / 2)) * 18;
  }

  // Arrastrar los puntos de la curva de EQ: horizontal = frecuencia, vertical = ganancia.
  function bindEqCanvas(cv, b) {
    let drag = null, toque = { n: 0, t: 0 };
    cv.addEventListener('pointerdown', (e) => {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null, bd = 40;
      for (const p of cv._pts || []) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
      if (!best) return;
      drag = { p: best, id: e.pointerId, x: e.clientX, y: e.clientY, movido: false };
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.movido && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
      drag.movido = true;
      const r = cv.getBoundingClientRect(), x = clamp(e.clientX - r.left, 0, r.width), y = e.clientY - r.top;
      XR.send(`${b}/eq/${drag.p.n}/f`, clamp(EQ.uf(xf(x, r.width))));
      if (!drag.p.cut) XR.send(`${b}/eq/${drag.p.n}/g`, clamp((clamp(cv._yToDb(y), -15, 15) + 15) / 30));
      drawEq(cv, b);
    });
    const end = () => (drag = null);
    cv.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { p, movido } = drag, t = Date.now();
      drag = null;
      if (movido || p.cut) { toque = { n: 0, t: 0 }; return; }
      if (toque.n === p.n && t - toque.t < 400) { toque = { n: 0, t: 0 }; XR.send(`${b}/eq/${p.n}/g`, 0.5); drawEq(cv, b); } // doble toque en un punto: 0 dB
      else toque = { n: p.n, t };
    });
    cv.addEventListener('pointercancel', end);
  }

  const RATIOS = [1.1, 1.3, 1.5, 2, 2.5, 3, 4, 5, 7, 10, 20, 100];
  function drawTransfer(cv, kind, b, meterIdx) {
    const { g, w, h } = canvasCtx(cv);
    const lo = kind === 'gate' ? -80 : -60;
    const X = (d) => ((d - lo) / -lo) * w, Y = (d) => h - ((d - lo) / -lo) * h;
    g.strokeStyle = XR.cssVar('--g-grid'); g.fillStyle = XR.cssVar('--g-label'); g.font = '10px system-ui';
    for (let d = lo; d <= 0; d += 10) { g.beginPath(); g.moveTo(X(d), 0); g.lineTo(X(d), h); g.moveTo(0, Y(d)); g.lineTo(w, Y(d)); g.stroke(); g.fillText(d, X(d) + 2, h - 3); }
    g.strokeStyle = XR.cssVar('--g-grid'); g.beginPath(); g.moveTo(X(lo), Y(lo)); g.lineTo(X(0), Y(0)); g.stroke();
    const st = (k, d) => S.state[`${b}/${kind}/${k}`] ?? d;
    const isOn = !!st('on', 0);
    let curve;
    if (kind === 'dyn') {
      const thr = lin(-60, 0)(st('thr', 1)), r = RATIOS[st('ratio', 0)] || 2, mg = lin(0, 24)(st('mgain', 0));
      curve = (i) => (i <= thr ? i : thr + (i - thr) / r) + mg;
    } else {
      const thr = lin(-80, 0)(st('thr', 0)), range = lin(3, 60)(st('range', 1)), mode = st('mode', 3);
      const r = [2, 3, 4][mode];
      curve = mode === 3 ? (i) => (i < thr ? i - range : i)
        : mode === 4 ? (i) => (i > thr ? i - range : i)
        : (i) => (i < thr ? Math.max(thr + (i - thr) * r, i - range) : i);
    }
    g.beginPath();
    for (let x = 0; x <= w; x += 2) { const i = lo + (x / w) * -lo; const y = Y(isOn ? curve(i) : i); x ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.strokeStyle = isOn ? (kind === 'dyn' ? XR.cssVar('--acc') : '#1fae63') : XR.cssVar('--g-label'); g.lineWidth = 2; g.stroke(); g.lineWidth = 1;
    const lvl = XR.meterDb(meterIdx);
    if (lvl > lo) { const o = isOn ? curve(lvl) : lvl; g.beginPath(); g.arc(X(lvl), Y(clamp(o, lo, 0)), 6, 0, Math.PI * 2); g.fillStyle = XR.cssVar('--g-curve'); g.fill(); }
  }

  // ---------------------------------------------------------------- Panel de canal
  let current = null, currentTab = 'can', redraw = null, rtaTimer = null, asisPaint = null;
  let reabrir = null; // vuelve a pintar el editor abierto (canal, salida o efecto) tras un cambio de estructura
  const asisSel = {};
  const asisEq = {}; // canal -> EQ (1 o 2) en la que aplicar la propuesta
  // Claridad de la sala por octava (diferencia entre la voz y lo que queda entre palabras) y reverberación aproximada.
  function salaVista(R) {
    const box = el('div', 'sala');
    if (!R.fiable) { box.append(el('div', 'sala-t', 'Sala: no se pudo medir'), el('p', 'note', 'Hacen falta pausas claras entre frases: que hable con normalidad, sin música de fondo, y vuelve a escuchar. Si aun así no se puede, el analizador de la consola está suavizando las caídas.')); return box; }
    const txt = { seca: 'Sala seca', media: 'Sala con algo de reverberación', reverberante: 'Sala muy reverberante' }[R.estado];
    box.append(el('div', 'sala-t', `${txt}${R.rt ? ` · reverberación ~${R.rt} s` : ''}`));
    const fila = el('div', 'sala-b');
    for (const b of R.bandas) {
      const col = el('div', 'sala-c');
      col.title = `${b.f >= 1000 ? b.f / 1000 + ' kHz' : b.f + ' Hz'}: claridad ${b.claridad} dB${b.rt && R.fiable ? `, reverberación ~${b.rt} s` : ''}`;
      const barra = el('i');
      barra.style.height = Math.round(clamp(b.claridad / 35) * 100) + '%';
      barra.style.background = b.claridad < 12 ? 'var(--mute)' : b.claridad < 20 ? 'var(--solo)' : 'var(--ok)';
      col.append(el('span', 'sala-v', String(Math.round(b.claridad))), el('div', 'sala-bar'), el('span', 'sala-f', b.f >= 1000 ? b.f / 1000 + 'k' : String(b.f)));
      col.children[1].append(barra);
      fila.append(col);
    }
    box.append(fila, el('p', 'note', 'Claridad (dB) por banda: cuánto destaca la voz sobre lo que queda entre palabras (sala, PA, ruido). Más alto, más inteligible.'));
    return box;
  }
  XR.on('asistente', () => asisPaint?.());
  XR.on('deshacer', () => asisPaint?.());

  function colorPicker(base) {
    const sw = el('div', 'swatches');
    for (let i = 0; i < 16; i++) {
      const c = XR.colorOf(i);
      const b = el('button', c.inv ? 'inv' : '');
      b.type = 'button';
      b.style.setProperty('--c', c.c);
      b.title = (i === 0 ? 'Sin color' : i === 8 ? 'Sin color (invertido)' : i >= 8 ? 'Invertido' : 'Color') + ` ${i}`;
      b.onclick = () => XR.send(base + '/config/color', i);
      sw.append(b);
    }
    XR.watch(base + '/config/color', () => [...sw.children].forEach((b, i) => b.classList.toggle('sel', i === (S.state[base + '/config/color'] ?? 0))));
    return sw;
  }
  function nameInput(base, fallback) {
    const inp = el('input');
    inp.type = 'text'; inp.maxLength = 16; inp.value = S.state[base + '/config/name'] || ''; inp.placeholder = fallback;
    inp.title = 'Nombre (máx. 12 caracteres). Se guarda en la consola.';
    inp.onchange = () => XR.send(base + '/config/name', inp.value.trim());
    inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
    return inp;
  }

  // Canales que se pueden editar (en orden de la consola) y salto al anterior / siguiente.
  const editables = () => S.strips.filter((x) => x.kind === 'ch');
  function stepChannel(d) {
    const list = editables();
    const i = list.findIndex((x) => x.id === current?.id);
    if (i >= 0) openChannel(list[(i + d + list.length) % list.length], currentTab);
  }
  document.addEventListener('keydown', (e) => {
    if (!$('chDlg').open || e.target.closest('input, select, textarea')) return;
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    if (current) stepChannel(d); else if (salidaActual) stepSalida(d); else if (fxActual) openFx(((fxActual - 1 + d + 4) % 4) + 1);
  });

  // Barra inferior con todos los canales: cambiar de canal sin cerrar el editor (se queda en la misma pestaña).
  let barPaint = null;
  function channelBar(s) {
    const bar = el('nav', 'chbar');
    const items = [];
    for (const x of editables()) {
      const c = XR.colorOf(XR.stripColor(x));
      const bt = el('button', x.id === s.id ? 'sel' : '');
      bt.type = 'button';
      bt.style.setProperty('--c', c.off ? 'var(--muted)' : c.c);
      const lvl = el('i');
      bt.append(el('span', 'cn', 'CH ' + Number(x.id.slice(2))), el('span', 'nm', XR.stripName(x)), lvl);
      bt.title = XR.stripName(x);
      bt.onclick = () => openChannel(x, currentTab);
      bar.append(bt);
      items.push({ x, bt, lvl });
    }
    barPaint = () => {
      for (const { x, bt, lvl } of items) {
        lvl.style.width = clamp((XR.meterDb(x.meter) + 60) / 60) * 100 + '%';
        bt.classList.toggle('muted', S.state[x.base + '/mix/on'] === 0);
      }
    };
    requestAnimationFrame(() => bar.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
    return bar;
  }

  // ---------------------------------------------------------------- Piezas del editor de canal
  // Desactiva un control si la consola no ha dicho cuánto vale (versión de firmware sin ese ajuste).
  const siResponde = (nodo, addr) => { XR.watch(addr, () => { const no = S.state[addr] === undefined; nodo.classList.toggle('sinresp', no); if ('disabled' in nodo) nodo.disabled = no; }); return nodo; };
  // Salida al Main L/R: apagada, el canal no se oye en la sala aunque su fader esté arriba.
  function botonMain(b) {
    const a = b + '/mix/lr', bt = el('button', 'mainlr'), t = el('b', '', 'Main L/R'), d = el('small');
    bt.type = 'button';
    bt.append(el('i', 'luz'), t, d);
    bt.onclick = () => XR.send(a, S.state[a] ? 0 : 1);
    XR.watch(a, () => {
      const v = S.state[a];
      bt.classList.toggle('on', !!v); bt.classList.toggle('no', v === 0);
      bt.setAttribute('aria-pressed', String(!!v));
      d.textContent = v === undefined ? 'La consola no ha dicho su estado' : v ? 'Encendido: sale por la sala' : 'Apagado: no se oye en la sala';
    });
    return siResponde(bt, a);
  }
  function botonEstereo(c) {
    const i = c % 2 ? c : c - 1, a = `/config/chlink/${i}-${i + 1}`, bt = el('button', 'tg', `Estéreo ${i}-${i + 1}`);
    bt.type = 'button';
    bt.title = 'Enlaza los dos canales: lo que cambies en uno cambia también en el otro';
    bt.onclick = async () => {
      if (S.state[a]) { XR.send(a, 0); return; }
      const n = (k) => S.state[`/ch/${pad2(k)}/config/name`] || 'Canal ' + k;
      if (await preguntar({ titulo: `¿Enlazar los canales ${i} y ${i + 1}?`, si: 'Enlazar', texto: `«${n(i)}» y «${n(i + 1)}» funcionarán como un par estéreo: lo que cambies en uno cambiará también en el otro. Úsalo solo si llevan la misma fuente en estéreo.` })) XR.send(a, 1);
    };
    XR.watch(a, () => bt.classList.toggle('on', !!S.state[a]));
    return siResponde(bt, a);
  }
  function botonUsb(s) {
    const a = s.base + '/preamp/rtnsw', bt = el('button', 'tg warn', 'Retorno USB');
    bt.type = 'button';
    bt.title = 'El canal suena con lo que manda el ordenador por USB, en vez de con su entrada';
    bt.onclick = async () => {
      const v = S.state[a] ? 0 : 1;
      if (XR.meterDb(s.meter) > -50 && !await preguntar({ titulo: v ? '¿Tomar el retorno USB?' : '¿Volver a su entrada?', si: 'Cambiar', texto: `${XR.stripName(s)} tiene señal ahora. Dejará de sonar lo que entra por este canal.` })) return;
      XR.send(a, v);
    };
    XR.watch(a, () => bt.classList.toggle('on', !!S.state[a]));
    return siResponde(bt, a);
  }
  const ajusteUsb = (b) => siResponde(param('Ajuste USB', b + '/preamp/rtntrim', lin(-18, 18), dbf, 0.5), b + '/preamp/rtntrim');
  const nombreMute = (g) => (S.muteNombres[g - 1] ? `${g} · ${S.muteNombres[g - 1]}` : `Mute ${g}`);
  // Máscaras de bits de la consola: bit 0 = DCA/grupo 1 ... bit 3 = DCA/grupo 4.
  function bits(addr, label, names) {
    const r = el('div', 'asg');
    r.append(el('span', 'asgl', label));
    for (let i = 0; i < 4; i++) {
      const bt = el('button', 'tg', names(i + 1));
      bt.type = 'button';
      bt.onclick = () => XR.send(addr, (S.state[addr] ?? 0) ^ (1 << i));
      XR.watch(addr, () => bt.classList.toggle('on', !!((S.state[addr] ?? 0) & (1 << i))));
      r.append(bt);
    }
    return r;
  }
  // Inserción de un efecto en el canal (de-esser, compresor de válvulas…): FxNA / FxNB son las dos mitades del FX N.
  const opsInsercion = () => ['Ninguno', ...[1, 2, 3, 4].flatMap((f) => ['A', 'B'].map((l) => `FX ${f}${l} · ${XREfectos.nombre(S.state[`/fx/${f}/type`])}`))];
  // Reducción de ganancia en vivo: i = índice en /meters/6 (gates 0-15, compresores 16-31).
  function medidorGr(i, tope) {
    const fila = el('div', 'prm grm'), bar = el('div', 'grb'), lleno = el('i'), txt = el('output', '', '—');
    bar.append(lleno);
    fila.title = 'Cuánto está bajando la señal ahora mismo';
    fila.append(el('span', '', 'Reducción'), bar, txt);
    let v = 0;
    return { fila, pinta() {
      const x = S.reduccion?.[i];
      if (x === undefined) return;
      v = Math.max(x, v - 1.5); // sube al momento y baja despacio, para que se pueda leer
      lleno.style.width = clamp(v / tope) * 100 + '%';
      txt.textContent = v < 0.3 ? '0 dB' : '−' + v.toFixed(1) + ' dB';
    } };
  }
  function pedirReduccion() {
    const pedir = () => { if ($('chDlg').open) XR.post('api/reduccion', {}); };
    XR.post('api/reduccion', {});
    rtaTimer = setInterval(pedir, 4000);
  }

  // Pestaña «Canal»: todo el canal de un vistazo, como la pestaña Channel de X AIR Edit.
  function fichaCanal(s, body) {
    const b = s.base, c = Number(s.id.slice(2)), num = pad2(c);
    const tarjeta = (titulo, tab, ...hijos) => {
      const t = el('section', 'fc'), h = el('div', 'fch');
      h.append(el('h3', '', titulo));
      if (tab) { const m = el('button', 'fcm', 'Todo ›'); m.type = 'button'; m.title = `Abrir ${titulo} con todos sus ajustes`; m.onclick = () => openChannel(s, tab); h.append(m); }
      t.append(h, ...hijos);
      return t;
    };
    const lienzo = (tab, tit) => { const cv = el('canvas', 'graph mini'); cv.title = tit; cv.onclick = () => openChannel(s, tab); return cv; };
    const cvG = lienzo('gate', 'Abrir el gate'), cvE = lienzo('eq', 'Abrir la EQ'), cvD = lienzo('dyn', 'Abrir el compresor');
    const grG = medidorGr(c - 1, 60), grD = medidorGr(15 + c, 18);
    const fdb = (x) => XR.fmtDb(x) + ' dB';
    const pan = (a, t = 'Panorama') => { const p = param(t, a, (x) => x, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L ' : 'R ') + Math.round(Math.abs(v - 0.5) * 200)), 0.5, { f: 0.5, centro: true }); p.classList.add('pan0'); return p; };
    const mezclas = box(), efectos = box();
    for (let n = 1; n <= 6; n++) {
      if (linked(n) && n % 2 === 0) continue;
      const p = param(`${linked(n) ? `${n}-${n + 1}` : n} · ${XR.busName(n)}`, `${b}/mix/${pad2(n)}/level`, (x) => x, fdb);
      p.style.setProperty('--acc', XR.colorOf(S.state[`/bus/${n}/config/color`] ?? 0).c);
      mezclas.append(p);
      if (linked(n)) mezclas.append(pan(`${b}/mix/${pad2(n)}/pan`, 'Panorama'));
    }
    for (let f = 1; f <= 4; f++) efectos.append(param(`${f} · ${fxName(f)}`, `${b}/mix/${pad2(6 + f)}/level`, (x) => x, fdb));
    const g = el('div', 'fcs');
    g.append(
      tarjeta('Salida', null, botonMain(b), box(param('Fader', b + '/mix/fader', (x) => x, fdb), pan(b + '/mix/pan')),
        bits(b + '/grp/dca', 'DCA', dcaName), bits(b + '/grp/mute', 'Grupos de mute', nombreMute)),
      tarjeta('Entrada', 'in', rowOf(botonUsb(s), toggle('48V', `/headamp/${num}/phantom`, 'warn'), toggle('Ø Polaridad', b + '/preamp/invert'), botonEstereo(c)),
        box(param('Ganancia', `/headamp/${num}/gain`, lin(-12, 60), dbf), ajusteUsb(b)),
        rowOf(toggle('Inserción FX', b + '/insert/on')), choice('Efecto', b + '/insert/sel', opsInsercion())),
      tarjeta('Gate', 'gate', cvG, rowOf(toggle('Gate', b + '/gate/on')), box(param('Umbral', b + '/gate/thr', lin(-80, 0), dbf, 0, null), grG.fila)),
      tarjeta('EQ', 'eq', cvE, rowOf(toggle('EQ', b + '/eq/on'), toggle('Paso alto', b + '/preamp/hpon')), box(param('Paso alto', b + '/preamp/hpf', HPF, hz))),
      tarjeta('Compresor', 'dyn', cvD, rowOf(toggle('Compresor', b + '/dyn/on')), box(param('Umbral', b + '/dyn/thr', lin(-60, 0), dbf), grD.fila)),
      tarjeta('Envíos a mezclas', null, mezclas),
      tarjeta('Envíos a efectos', null, efectos),
    );
    body.append(g);
    redraw = () => { drawTransfer(cvG, 'gate', b, s.meter); drawEq(cvE, b, { sinPuntos: true }); drawTransfer(cvD, 'dyn', b, s.meter); grG.pinta(); grD.pinta(); };
    pedirReduccion();
  }

  const openChannel = (s, tab = currentTab) => XR.ambito('ficha', () => pintarCanal(s, tab));
  function pintarCanal(s, tab) {
    current = s; currentTab = tab;
    reabrir = () => openChannel(current, currentTab);
    const dlg = $('chDlg');
    const b = s.base, num = s.id.slice(2);
    dlg.innerHTML = '';
    const head = el('div', 'chhead');
    const close = el('button', 'step x', '✕');
    close.type = 'button'; close.title = 'Cerrar (Esc)';
    close.onclick = () => dlg.close();
    const prev = el('button', 'step', '‹'), next = el('button', 'step', '›');
    prev.type = next.type = 'button';
    prev.title = 'Canal anterior (←)'; next.title = 'Canal siguiente (→)';
    prev.onclick = () => stepChannel(-1); next.onclick = () => stepChannel(1);
    const copiar = el('button', 'cpbtn');
    copiar.append(el('span', 'ico', '⧉'), el('span', 't', 'Copiar a…'));
    copiar.type = 'button'; copiar.title = 'Copiar paso alto, gate, EQ o compresor de este canal a otros';
    copiar.onclick = () => openCopiar(Number(num));
    head.append(prev, el('strong', '', 'Canal ' + Number(num)), next, nameInput(b, s.label), colorPicker(b), el('span', 'sp'), copiar, close);
    const tabs = el('div', 'tabs');
    const body = el('div', 'tabbody');
    const T = { can: 'Canal', in: 'Entrada', gate: 'Gate', eq: 'EQ', dyn: 'Compresor', asis: 'Asistente ✦', grp: 'Asignar' };
    const PW = { gate: '/gate/on', eq: '/eq/on', dyn: '/dyn/on' }; // punto verde = bloque encendido
    const dots = [];
    for (const [k, t] of Object.entries(T)) {
      const bt = el('button', k === tab ? 'sel' : '', t);
      if (PW[k]) { const d = el('b', 'pw'); bt.append(d); dots.push([d, b + PW[k]]); }
      bt.onclick = () => openChannel(s, k);
      tabs.append(bt);
    }
    // Fader del canal en la capa actual (Main LR o la mezcla elegida): a la izquierda en tablet/PC, arriba en el móvil.
    const capa = layer[0] === 'l' ? 'Main LR' : layer[0] === 'b' ? '→ ' + XR.busName(Number(layer.slice(1))) : '→ ' + fxName(Number(layer.slice(1)));
    const fo = (() => {
      const kind = layer[0], n = Number(layer.slice(1));
      if (kind === 'l') return { addr: b + '/mix/fader', panAddr: b + '/mix/pan' };
      if (kind === 'b') return { addr: `${b}/mix/${pad2(n)}/level`, panAddr: linked(n) ? `${b}/mix/${pad2(n)}/pan` : null };
      return { addr: `${b}/mix/${pad2(6 + n)}/level` };
    })();
    const fopts = {
      name: XR.stripName(s), sub: capa, color: XR.stripColor(s), ...fo, meter: s.meter,
      muteAddr: b + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(s),
    };
    const side = el('aside', 'chside');
    side.append(XR.strip(fopts));
    const main = el('div', 'chmain');
    const rowF = el('div', 'chfader');
    rowF.append(XR.row({ ...fopts, panAddr: null }));
    main.append(rowF, tabs, body);
    const wrap = el('div', 'chwrap');
    wrap.append(side, main);
    dlg.append(head, wrap, channelBar(s));
    const paintBar = barPaint;
    barPaint = () => { paintBar(); for (const [d, a] of dots) d.classList.toggle('on', !!S.state[a]); };
    redraw = null;
    clearInterval(rtaTimer);

    if (tab === 'can') fichaCanal(s, body);
    else if (tab === 'grp') {
      body.append(
        bits(b + '/grp/dca', 'DCA', dcaName),
        bits(b + '/grp/mute', 'Grupos de mute', nombreMute),
        botonMain(b),
        el('p', 'note', 'Un canal puede estar en varios DCA y grupos de mute a la vez. Los botones de mute están arriba, junto a las páginas; toca «Mute» junto a ellos para poner nombre a cada grupo y elegir sus canales (también desde aquí). Tocando el nombre de un DCA eliges sus canales.'),
      );
    } else if (tab === 'in') {
      // Medidor grande para ajustar la ganancia mirando el nivel.
      const mt = el('div', 'inmeter');
      const bar = el('div', 'imbar'), fill = el('i'), pk = el('b'), val = el('output');
      bar.append(fill, pk);
      for (const d of [-48, -36, -24, -18, -12, -6]) { const t = el('span', 'tick', String(d)); t.style.left = ((d + 60) / 60) * 100 + '%'; bar.append(t); }
      const zone = el('u'); zone.style.left = (42 / 60) * 100 + '%'; zone.style.width = (12 / 60) * 100 + '%'; bar.append(zone);
      mt.append(el('span', 'imlbl', 'Nivel'), bar, val);
      let peak = -90, peakT = 0;
      redraw = () => {
        const v = Math.max(...s.meter.map((i) => S.meters[i] ?? -90));
        const now = Date.now();
        if (v >= peak || now - peakT > 1500) { peak = v; peakT = now; }
        const pos = (d) => clamp((d + 60) / 60) * 100 + '%';
        fill.style.width = pos(v);
        fill.className = v > -3 ? 'hot' : v > -12 ? 'warm' : '';
        pk.style.left = pos(peak);
        val.textContent = peak <= -89 ? '—' : (peak > -0.5 ? 'CLIP ' : '') + peak.toFixed(1) + ' dB';
        val.classList.toggle('clip', peak > -0.5);
      };
      body.append(mt, el('p', 'note', 'Que cante o hable a su volumen real. Busca picos en la zona marcada (−18 a −6 dB): con margen y sin llegar a rojo.'));
      body.append(
        rowOf(botonUsb(s), toggle('48V', `/headamp/${num}/phantom`, 'warn'), toggle('Ø Polaridad', b + '/preamp/invert'), botonEstereo(Number(num)), toggle('HPF', b + '/preamp/hpon')),
        box(param('Ganancia', `/headamp/${num}/gain`, lin(-12, 60), dbf), ajusteUsb(b), param('HPF', b + '/preamp/hpf', HPF, hz)),
        el('p', 'note', 'Ganancia y 48V corresponden a la entrada física ' + Number(num) + '. Cuidado con el 48V en micrófonos de cinta. «Retorno USB» hace que el canal suene con lo que manda el ordenador; «Ajuste USB» sube o baja ese retorno.'),
      );
      const ag = el('button', '', 'Asistente de ganancia para este canal');
      ag.type = 'button';
      ag.title = 'Mide los picos de este canal mientras suena y propone la ganancia';
      ag.onclick = () => openGanancia(Number(num));
      body.append(rowOf(ag, el('span', 'note', 'Mide unos segundos mientras canta o toca fuerte y propone la ganancia para dejar los picos en −12 dB (o −18 dB).')));
    } else if (tab === 'gate') {
      const cv = el('canvas', 'graph'), gr = medidorGr(Number(num) - 1, 60);
      body.append(el('div', 'two'));
      body.firstChild.append(cv, box(
        rowOf(toggle('Gate ON', b + '/gate/on')),
        choice('Modo', b + '/gate/mode', ['Expansor 2:1', 'Expansor 3:1', 'Expansor 4:1', 'Gate', 'Ducker']),
        param('Umbral', b + '/gate/thr', lin(-80, 0), dbf, 0, null), // sin doble toque: a 0 dB, el gate cierra el canal
        param('Rango', b + '/gate/range', lin(3, 60), (v) => v.toFixed(1) + ' dB'),
        param('Ataque', b + '/gate/attack', lin(0, 120), ms), param('Hold', b + '/gate/hold', logm(0.02, 2000), ms),
        param('Release', b + '/gate/release', logm(5, 4000), ms), gr.fila,
      ));
      redraw = () => { drawTransfer(cv, 'gate', b, s.meter); gr.pinta(); };
      pedirReduccion();
    } else if (tab === 'dyn') {
      const cv = el('canvas', 'graph'), gr = medidorGr(15 + Number(num), 18);
      body.append(el('div', 'two'));
      const dyn = dynBox(b);
      const opts = opsInsercion();
      const abrir = el('button', '', 'Abrir el efecto');
      abrir.type = 'button';
      abrir.onclick = () => { const v = S.state[b + '/insert/sel'] || 0; if (v) openFx(Math.ceil(v / 2)); };
      dyn.append(gr.fila, el('h4', 'sub', 'Inserción de efecto'), rowOf(toggle('Inserción ON', b + '/insert/on')),
        choice('Efecto', b + '/insert/sel', opts), rowOf(abrir),
        el('p', 'note', 'A y B son las dos mitades del efecto: con un efecto doble (dos mitades independientes) cada canal usa la suya. Un efecto insertado ya no sirve como envío.'));
      body.firstChild.append(cv, dyn);
      redraw = () => { drawTransfer(cv, 'dyn', b, s.meter); gr.pinta(); };
      pedirReduccion();
    } else if (tab === 'eq') {
      const ch = Number(num);
      const cv = el('canvas', 'graph eq');
      const rtaBtn = el('button', 'tg' + (rtaOn ? ' on' : ''), 'Analizador');
      rtaBtn.type = 'button';
      rtaBtn.onclick = () => { rtaOn = !rtaOn; localStorage.setItem('rta', rtaOn ? '1' : '0'); rtaBtn.classList.toggle('on', rtaOn); askRta(); };
      const bands = el('div', 'bands');
      for (const n of [1, 2, 3, 4]) {
        const bd = el('div', 'band');
        bd.style.setProperty('--bc', BAND_COLORS[n - 1]);
        bd.append(el('h3', '', 'Banda ' + n),
          choice('Tipo', `${b}/eq/${n}/type`, ['Low cut', 'Low shelf', 'Paramétrico', 'Vintage', 'High shelf', 'High cut']),
          param('Frec.', `${b}/eq/${n}/f`, EQ.f, hz, 0.5), param('Ganancia', `${b}/eq/${n}/g`, EQ.g, dbf, 0.5),
          param('Q', `${b}/eq/${n}/q`, EQ.q, (v) => v.toFixed(2), 0.5));
        bands.append(bd);
      }
      // Resonancias detectadas por el servidor: un toque para cortarlas (se puede deshacer).
      const resBox = el('div', 'reschips');
      let lastRes = '';
      const paintRes = () => {
        const an = S.analisis && S.analisis.canal === ch ? S.analisis : null;
        const list = an && rtaOn ? an.resonancias : [];
        const key = JSON.stringify(list) + S.deshacer[ch] + rtaOn + S.acoples.activo;
        if (key === lastRes) return;
        lastRes = key;
        resBox.innerHTML = '';
        resBox.append(el('span', 'reslabel', 'Resonancias'));
        if (S.acoples.activo) resBox.append(el('span', 'note', 'El detector de acoples está usando el analizador. Detenlo para ver el espectro de los canales.'));
        else if (!rtaOn) resBox.append(el('span', 'note', 'Activa el analizador para detectarlas.'));
        else if (!list.length) resBox.append(el('span', 'note', an ? 'Ninguna marcada ahora mismo.' : 'Esperando datos del analizador…'));
        for (const r of list) {
          const bt = el('button', 'reschip');
          bt.type = 'button';
          bt.innerHTML = `<b>${hz(r.f)}</b> +${r.exceso} dB <span>Cortar ${r.ganancia} dB</span>`;
          bt.onclick = () => XR.post('api/cortar', { canal: ch, f: r.f, ganancia: r.ganancia, q: r.q });
          resBox.append(bt);
        }
        if (S.deshacer[ch]) {
          const u = el('button', 'tg', 'Deshacer');
          u.type = 'button';
          u.onclick = () => XR.post('api/deshacer', { canal: ch });
          resBox.append(u);
        }
      };
      // EQ 1 / EQ 2: dos ajustes por canal (p. ej. dos personas con el mismo micrófono).
      const slots = el('div', 'slots');
      const seg = el('div', 'seg');
      const slotName = el('input');
      slotName.type = 'text'; slotName.maxLength = 16; slotName.placeholder = 'Nombre (p. ej. Voz principal)';
      slotName.title = 'Nombre de este ajuste de EQ';
      slotName.onkeydown = (e) => { if (e.key === 'Enter') slotName.blur(); };
      const slotOf = () => S.eqSlots[ch] || { activo: 1, nombres: ['', ''], slots: [null, null] };
      slotName.onchange = () => XR.post('api/eqslot', { canal: ch, slot: slotOf().activo, nombre: slotName.value });
      let lastSlots = '';
      const paintSlots = () => {
        const e = slotOf(), key = JSON.stringify([e.activo, e.nombres]);
        if (key === lastSlots) return;
        lastSlots = key;
        seg.innerHTML = '';
        for (const n of [1, 2]) {
          const bt = el('button', e.activo === n ? 'sel' : '', 'EQ ' + n);
          bt.type = 'button';
          if (e.nombres[n - 1]) bt.append(el('small', '', e.nombres[n - 1]));
          bt.onclick = () => e.activo !== n && XR.post('api/eqslot', { canal: ch, slot: n });
          seg.append(bt);
        }
        if (document.activeElement !== slotName) slotName.value = e.nombres[e.activo - 1] || '';
      };
      slots.append(seg, slotName, el('span', 'note', 'Cada EQ guarda sus bandas y el paso alto. Al cambiar, el ajuste actual queda guardado.'));
      body.append(slots, rowOf(toggle('EQ ON', b + '/eq/on'), rtaBtn, el('span', 'note', 'Arrastra los puntos de colores sobre la curva. Doble toque en un punto: 0 dB.')), cv, resBox, bands);
      bindEqCanvas(cv, b);
      redraw = () => { drawEq(cv, b); paintRes(); paintSlots(); };
      var askRta = () => { if (rtaOn && dlg.open) XR.post('api/rta', { canal: ch }); };
      askRta();
      rtaTimer = setInterval(askRta, 4000);
    } else {
      // ---- Asistente de punto de partida
      const ch = Number(num);
      // Guion para la persona que prueba el micrófono: se ilumina la frase que toca según avanza la escucha.
      // Voz hablada: frases con P/B (golpes de aire), con S (sibilantes) y pausas entre ellas (para medir la sala).
      const GUION = {
        habla: [['Buenos días a todos, bienvenidos.', 2.4], ['', 0.8], ['Pedro y Pablo compraron pan para papá.', 2.4], ['', 0.8],
          ['Sus seis hijos cantaban salmos con sencillez.', 2.4], ['', 0.8], ['Hoy leeremos juntos el capítulo tres.', 2.4]],
        voz: [['Una estrofa a su volumen normal', 4], ['El estribillo, como en la parte más fuerte', 4]],
        coros: [['El estribillo todos juntos, cada uno a su volumen', 5], ['Una nota larga en «aaa»', 3]],
        'bombo-suave': [['Golpes sueltos, uno por segundo, como en la canción', 4], ['Un ritmo de la canción más fuerte', 4]],
        bombo: [['Golpes sueltos, uno por segundo, como en la canción', 4], ['Un ritmo de la canción más fuerte', 4]],
        caja: [['Golpes sueltos, a volumen de canción', 3], ['Un ritmo con caja y algún golpe fuerte', 5]],
        toms: [['Golpes sueltos en este tom, a volumen de canción', 4], ['Un redoble por los toms', 4]],
        overheads: [['Platos y charles, como en la canción', 4], ['Toda la batería: el ritmo más fuerte', 4]],
        bajo: [['Notas largas, de grave a agudo', 4], ['La línea de la canción más fuerte', 4]],
        guitarra: [['Acordes rasgueados con su sonido normal', 4], ['Un solo o el sonido más fuerte que use', 4]],
        acustica: [['Acordes rasgueados, como en la canción', 4], ['Unas notas punteadas', 4]],
        teclado: [['Acordes con la mano izquierda en los graves', 4], ['Una parte de la canción con el sonido normal', 4]],
        viento: [['Una melodía a su volumen normal', 4], ['Notas largas, de grave a agudo', 4]],
      };
      // Perfiles: voces e instrumentos (los mismos nombres que PERFILES en analizador.js).
      const PERFILES = [['Voces', [['voz', 'Voz cantada'], ['coros', 'Coros'], ['habla', 'Voz hablada']]],
        ['Batería', [['bombo', 'Bombo (con pegada)'], ['bombo-suave', 'Bombo (suave)'], ['caja', 'Caja'], ['toms', 'Tom'], ['overheads', 'Overheads / platos']]],
        ['Instrumentos', [['bajo', 'Bajo'], ['guitarra', 'Guitarra eléctrica'], ['acustica', 'Guitarra acústica'], ['teclado', 'Teclado / piano'], ['viento', 'Viento (saxo, trompeta, flauta)']]]];
      const GOLPES = new Set(['bombo', 'bombo-suave', 'caja', 'toms']); // golpes sueltos: entre medias hay silencio
      const esVoz = () => ['voz', 'coros', 'habla'].includes(perfil.value);
      // Perfil propuesto según el nombre del canal (si no se eligió antes uno para este canal).
      const porNombre = (n) => {
        n = (n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const R = [[/kick|bombo|bd\b/, 'bombo'], [/snare|caja|sn\b/, 'caja'], [/tom|floor|base\b/, 'toms'], [/oh\b|over|plato|cymb|hat|charles|ride/, 'overheads'],
          [/bass|bajo/, 'bajo'], [/acus|acust|ac\.? ?gt|guit.*ac|ag\b/, 'acustica'], [/guit|gtr|gt\b|elec/, 'guitarra'],
          [/key|tecl|piano|pno|synth|sint|org/, 'teclado'], [/sax|tromp|trump|tpt|flaut|flute|vient|horn|trombon|clarin/, 'viento'],
          [/coro|choir|bvox|bv\b/, 'coros'], [/speech|habla|pastor|predic|anunc|locu|mc\b|host/, 'habla'], [/vox|voz|voice|vocal|cant|lead/, 'voz']];
        for (const [re, id] of R) if (re.test(n)) return id;
        return null;
      };
      const guion = () => {
        const g = GUION[perfil.value] || GUION.voz, tot = g.reduce((a, x) => a + x[1], 0);
        let t = 0;
        return g.map(([txt, d]) => { const it = { txt, ini: t / tot, fin: (t + d) / tot }; t += d; return it; });
      };
      const perfil = el('select');
      for (const [g, ops] of PERFILES) { const og = el('optgroup'); og.label = g; ops.forEach(([v, t]) => og.append(new Option(t, v))); perfil.append(og); }
      const validos = PERFILES.flatMap((g) => g[1].map((o) => o[0]));
      const guardado = (k) => { try { const v = localStorage.getItem(k); return validos.includes(v) ? v : null; } catch { return null; } };
      perfil.value = guardado('asis-perfil-' + ch) || porNombre(S.state[`/ch/${pad2(ch)}/config/name`]) || guardado('asis-perfil') || 'voz';
      const dur = el('select');
      [6, 8, 12].forEach((v) => dur.append(new Option(v + ' s', v)));
      dur.value = perfil.value === 'habla' ? '12' : '8'; // la voz hablada necesita pausas para medir la sala
      perfil.onchange = () => {
        try { localStorage.setItem('asis-perfil-' + ch, perfil.value); localStorage.setItem('asis-perfil', perfil.value); } catch {}
        dur.value = perfil.value === 'habla' ? '12' : '8';
      };
      const go = el('button', 'primary', 'Escuchar');
      go.type = 'button';
      const gan = el('button', '', 'Ajustar ganancia');
      gan.type = 'button';
      gan.title = 'Asistente de ganancia solo para este canal';
      gan.onclick = () => openGanancia(ch);
      // Apuntador (guion) e indicaciones en vivo
      const apunta = el('div', 'apunta'), vivoTxt = el('p', 'vivo'), vivoBar = el('div', 'asbar vivobar'), vivoIn = el('i');
      vivoBar.append(vivoIn);
      let cuenta = 0; // segundos de la cuenta atrás (0: no hay)
      const vivo = { total: 0, voz: 0, max: -128, silencio: 0, env: -30, pausa: 0, pausas: 0, enPausa: false, recientes: [] };
      const resetVivo = () => Object.assign(vivo, { total: 0, voz: 0, max: -128, silencio: 0, env: -30, pausa: 0, pausas: 0, enPausa: false, recientes: [] });
      const bar = el('div', 'asbar'), barIn = el('i');
      bar.append(barIn);
      const status = el('p', 'note');
      const cv = el('canvas', 'graph eq');
      const list = el('div', 'prop');
      const apply = el('button', 'primary', 'Aplicar seleccionados');
      const undo = el('button', '', 'Deshacer');
      apply.type = undo.type = 'button';
      const sel = (asisSel[ch] ||= new Set());
      // EQ 1 / EQ 2: dónde va la curva propuesta (bandas y paso alto). Si no es la activa, se activa al aplicar.
      const eqsDe = () => S.eqSlots[ch] || { activo: 1, nombres: ['', ''], slots: [null, null] };
      const destino = () => asisEq[ch] || eqsDe().activo;
      const eqSeg = el('div', 'seg sm');
      const eqNota = el('p', 'note');
      // div y no label: dentro de un <label>, el clic en EQ 2 (que se redibuja) se reenviaba al primer botón (EQ 1).
      const eqFila = el('div', 'sel-row');
      eqFila.append(el('span', '', 'Aplicar en'), eqSeg);
      const paintEqSeg = () => {
        const e = eqsDe(), d = destino();
        eqSeg.innerHTML = '';
        for (const n of [1, 2]) {
          const bt = el('button', d === n ? 'sel' : '', 'EQ ' + n);
          bt.type = 'button';
          bt.title = n === e.activo ? 'La EQ que está sonando ahora' : 'Se activará al aplicar';
          if (e.nombres[n - 1]) bt.append(el('small', '', e.nombres[n - 1]));
          bt.onclick = () => { asisEq[ch] = n; paintEqSeg(); redraw?.(); };
          eqSeg.append(bt);
        }
        eqNota.textContent = d === e.activo ? `Ahora suena la EQ ${e.activo}.` : `Ahora suena la EQ ${e.activo}: al aplicar se cambia a la EQ ${d} (la ${e.activo} queda guardada).`;
        eqNota.textContent += ' La EQ y el paso alto van a esa EQ; compresor y expansor son del canal (los mismos para EQ 1 y EQ 2).';
        apply.textContent = 'Aplicar en EQ ' + d;
      };

      const keyOf = (c) => { const m = c.addr.match(/\/eq\/(\d)\//); return m ? 'eq' + m[1] : /\/preamp\/hp/.test(c.addr) ? 'hpf' : /\/gate\//.test(c.addr) ? 'gate' : c.oculto && /\/dyn\//.test(c.addr) ? 'dyn-extra' : c.addr; };
      const selected = (r) => r.cambios.filter((c) => sel.has(keyOf(c)) || (keyOf(c) === 'dyn-extra' && r.cambios.some((d) => /\/dyn\//.test(d.addr) && sel.has(keyOf(d)))));
      const propuesta = () => {
        const r = S.asistente[ch];
        if (!r || r.estado !== 'listo') return null;
        const e = eqsDe(), d = destino();
        const st = { ...S.state, ...(d !== e.activo && e.slots?.[d - 1] || {}) }; // la curva de la EQ de destino
        for (const c of selected(r)) st[c.addr] = c.value;
        return st;
      };
      let shown = null;
      const pintaGuion = (r, busy) => {
        apunta.innerHTML = '';
        if (cuenta) { apunta.append(el('div', 'cuenta', String(cuenta)), el('p', 'note', 'Prepárate… empieza al llegar a cero.')); return; }
        const g = guion(), pr = busy ? r.progreso : -1;
        apunta.append(el('small', '', busy ? 'Ahora:' : perfil.value === 'habla' ? 'Pide que diga, con una pausa entre frases:' : esVoz() ? 'Pide que cante:' : 'Pide que toque:'));
        for (const it of g) {
          const act = pr >= it.ini && pr < it.fin, hecho = pr >= it.fin;
          const li = el('div', 'fr' + (act ? ' act' : '') + (hecho ? ' hecho' : '') + (it.txt ? '' : ' pausa'), it.txt || '(pausa)');
          if (!busy && !it.txt) continue;
          apunta.append(li);
        }
      };
      // Calidad de la toma (con lo medido en vivo en este navegador).
      const resumen = () => {
        if (!vivo.total) return null;
        const conVoz = vivo.voz / vivo.total;
        if (vivo.max > -1) return ['err', 'Saturó durante la toma: baja la ganancia (botón «Ajustar ganancia») y vuelve a escuchar.'];
        if (conVoz < (GOLPES.has(perfil.value) ? 0.15 : 0.35)) return ['err', esVoz() ? 'Hubo poca señal: que cante o hable durante todo el tiempo y repite.' : 'Hubo poca señal: que toque durante todo el tiempo y repite.'];
        if (vivo.max < -30) return ['warn', 'Llegó flojo: acerca el micrófono o sube la ganancia y repite para una propuesta más fiable.'];
        if (perfil.value === 'habla' && vivo.pausas < 2) return ['warn', `Solo ${vivo.pausas} pausa${vivo.pausas === 1 ? '' : 's'} claras: la sala se mide en las pausas entre frases.`];
        return ['ok', `Toma buena ✓ · pico ${vivo.max.toFixed(0)} dB${perfil.value === 'habla' ? ` · ${vivo.pausas} pausas` : ''}`];
      };
      asisPaint = () => {
        const r = S.asistente[ch];
        const busy = r?.estado === 'escuchando';
        go.disabled = busy || !!cuenta;
        pintaGuion(r, busy);
        if (!busy && !cuenta && (r?.estado === 'listo' || r?.estado === 'error')) {
          const q = resumen();
          vivoTxt.textContent = q ? q[1] : '';
          vivoTxt.className = 'vivo ' + (q ? q[0] : '');
        }
        barIn.style.width = (busy ? r.progreso * 100 : r?.estado === 'listo' ? 100 : 0) + '%';
        status.textContent = busy ? (esVoz() ? 'Escuchando… que canten o hablen con normalidad por este canal.' : 'Escuchando… que toquen con normalidad por este canal.')
          : r?.estado === 'error' ? r.error
          : r?.estado === 'listo' ? `Propuesta para ${r.perfil}. Revisa, desmarca lo que no quieras y aplica.` : 'Pulsa Escuchar mientras suena el canal. El servidor analiza el espectro y la dinámica y propone un punto de partida.';
        status.classList.toggle('err', r?.estado === 'error');
        undo.hidden = !S.deshacer[ch];
        if (r?.estado !== 'listo') { list.innerHTML = ''; apply.hidden = eqFila.hidden = eqNota.hidden = true; shown = null; return; }
        apply.hidden = eqFila.hidden = eqNota.hidden = false;
        if (shown === r) return;
        shown = r;
        // Una casilla agrupa varios cambios (p. ej. todos los de la puerta): va desmarcada si alguno lo pide.
        if (!sel.size) { const no = new Set(r.cambios.filter((c) => c.marcado === false).map(keyOf)); r.cambios.forEach((c) => { if (!no.has(keyOf(c))) sel.add(keyOf(c)); }); }
        list.innerHTML = '';
        if (r.sala) list.append(salaVista(r.sala));
        if (r.notas?.length) { const ul = el('ul', 'notas'); r.notas.forEach((n) => ul.append(el('li', '', n))); list.append(ul); }
        const groups = new Map();
        for (const c of r.cambios) {
          const k = keyOf(c);
          if (k === 'dyn-extra') continue;
          if (!groups.has(c.grupo)) groups.set(c.grupo, new Map());
          const g = groups.get(c.grupo);
          if (!c.oculto || !g.has(k)) g.set(k, c.oculto && g.has(k) ? g.get(k) : c.label);
        }
        for (const [grupo, items] of groups) {
          list.append(el('h4', '', grupo));
          for (const [k, label] of items) {
            const lab = el('label', 'chk');
            const cb = el('input');
            cb.type = 'checkbox'; cb.checked = sel.has(k);
            cb.onchange = () => { cb.checked ? sel.add(k) : sel.delete(k); };
            const m = /^eq(\d)$/.exec(k);
            const dot = el('i', 'bdot');
            dot.style.background = m ? BAND_COLORS[m[1] - 1] : k === 'hpf' ? 'var(--muted)' : 'transparent';
            lab.append(cb, dot, el('span', '', label));
            list.append(lab);
          }
        }
      };
      go.onclick = () => {
        delete S.asistente[ch]; sel.clear(); resetVivo();
        cuenta = 3; asisPaint();
        const paso = () => {
          cuenta--;
          if (cuenta > 0) { asisPaint(); setTimeout(paso, 1000); return; }
          XR.post('api/asistente', { canal: ch, perfil: perfil.value, segundos: Number(dur.value) });
          asisPaint();
        };
        setTimeout(paso, 1000);
      };
      perfil.addEventListener('change', () => asisPaint());
      apply.onclick = () => { const r = S.asistente[ch]; if (r) XR.post('api/aplicar', { canal: ch, eq: destino(), cambios: selected(r).map(({ addr, value }) => ({ addr, value })) }); delete asisEq[ch]; };
      undo.onclick = () => XR.post('api/deshacer', { canal: ch });
      const labeled = (t, c) => { const l = el('label', 'sel-row'); l.append(el('span', '', t), c); return l; };
      body.append(
        el('div', 'two'),
      );
      const left = el('div', 'prms'), right = el('div', 'prms');
      left.append(labeled('Perfil', perfil), labeled('Duración', dur), rowOf(go, gan), bar, apunta, vivoBar, vivoTxt, status, list, eqFila, eqNota, rowOf(apply, undo));
      paintEqSeg();
      right.append(cv, el('p', 'note', 'Cada color es una banda de la propuesta (el mismo color que en la lista). Línea discontinua: EQ actual; línea naranja: cómo quedaría en total. Detrás, el espectro del canal.'));
      body.firstChild.append(left, right);
      const enVivo = () => {
        const v = Math.max(...s.meter.map((i) => S.meters[i] ?? -128));
        vivoIn.style.width = clamp((v + 60) / 60) * 100 + '%';
        vivoIn.className = v > -3 ? 'hot' : v > -12 ? 'warm' : '';
        const r = S.asistente[ch];
        const busy = r?.estado === 'escuchando';
        if (!busy && !cuenta) {
          if (!(r?.estado === 'listo' || r?.estado === 'error') || !vivo.total) {
            // Antes de escuchar: comprobar que llega señal.
            vivoTxt.textContent = v > -50 ? (v > -3 ? 'Llega señal, pero satura: baja la ganancia antes de escuchar.' : 'Llega señal ✓ Cuando estén listos, pulsa Escuchar.') : esVoz() ? 'Sin señal en este canal: pide que hablen o canten para comprobar el micrófono.' : 'Sin señal en este canal: pide que toquen para comprobar el micrófono o la caja de inyección.';
            vivoTxt.className = 'vivo ' + (v > -3 ? 'err' : v > -50 ? 'ok' : '');
          }
          return;
        }
        if (!busy) return;
        vivo.total++;
        vivo.recientes.push(v); if (vivo.recientes.length > 10) vivo.recientes.shift();
        if (v > -50) { vivo.voz++; vivo.silencio = 0; } else vivo.silencio++;
        vivo.max = Math.max(vivo.max, v);
        if (v > -45) vivo.env = 0.9 * vivo.env + 0.1 * v;
        // Pausa: el nivel cae 15 dB por debajo de la voz durante 300 ms o más.
        if (v < vivo.env - 15) { if (++vivo.pausa === 3 && !vivo.enPausa) { vivo.enPausa = true; vivo.pausas++; } }
        else if (v > vivo.env - 8) { vivo.pausa = 0; vivo.enPausa = false; }
        const pico1s = Math.max(...vivo.recientes);
        let t, k;
        const voz = esVoz(), golpes = GOLPES.has(perfil.value);
        if (pico1s > -3) { t = voz ? '⚠ Satura: que se aleje un poco del micrófono o baja la ganancia.' : '⚠ Satura: baja la ganancia (o el volumen del instrumento/ampli).'; k = 'err'; }
        else if (vivo.silencio >= (golpes ? 30 : 20)) { t = voz ? 'No llega voz: ¿micrófono encendido? ¿Es el canal correcto?' : 'No llega sonido: ¿micrófono o cable conectado? ¿Es el canal correcto?'; k = 'err'; }
        // −38: con la ganancia a pico −18 (lo más fuerte), una estrofa suave puede ir por −30 y está bien.
        else if (pico1s < -38 && vivo.silencio < 3) { t = voz ? 'Llega flojo: que se acerque al micrófono (un palmo) o sube la ganancia.' : 'Llega flojo: acerca el micrófono o sube la ganancia.'; k = 'warn'; }
        else { t = perfil.value === 'habla' ? 'Bien, sigue así.' : voz ? 'Bien, sigue cantando así.' : 'Bien, sigue tocando así.'; k = 'ok'; }
        if (perfil.value === 'habla') t += ` · Pausas: ${vivo.pausas}`;
        vivoTxt.textContent = t;
        vivoTxt.className = 'vivo ' + k;
      };
      redraw = () => { drawEq(cv, b, { propuesta: propuesta(), sinPuntos: true, canal: ch }); enVivo(); };
      var askRta = () => { if (dlg.open) XR.post('api/rta', { canal: ch }); };
      askRta();
      rtaTimer = setInterval(askRta, 4000);
      asisPaint();
    }
    if (!dlg.open) dlg.showModal();
    requestAnimationFrame(() => redraw?.());
  }

  // ---------------------------------------------------------------- Compresor (canales y salidas)
  const DYN_FILTROS = ['LC6', 'LC12', 'HC6', 'HC12', '1.0', '2.0', '3.0', '5.0', '10.0'];
  const claveNombres = () => ['Propia',
    ...Array.from({ length: 16 }, (_, i) => `Canal ${i + 1}${S.state[`/ch/${pad2(i + 1)}/config/name`] ? ' · ' + S.state[`/ch/${pad2(i + 1)}/config/name`] : ''}`),
    ...[1, 2, 3, 4, 5, 6].map((n) => `Bus ${n} · ${XR.busName(n)}`)];
  function dynBox(b) {
    return box(
      rowOf(toggle('Comp ON', b + '/dyn/on'), toggle('Auto', b + '/dyn/auto')),
      choice('Modo', b + '/dyn/mode', ['Compresor', 'Expansor']),
      param('Umbral', b + '/dyn/thr', lin(-60, 0), dbf),
      choice('Ratio', b + '/dyn/ratio', RATIOS.map((r) => r + ':1')),
      param('Knee', b + '/dyn/knee', lin(0, 5), (v) => String(Math.round(v))), // la XR18 solo tiene 0-5 enteros
      param('Ganancia', b + '/dyn/mgain', lin(0, 24), dbf),
      param('Ataque', b + '/dyn/attack', lin(0, 120), ms), param('Hold', b + '/dyn/hold', logm(0.02, 2000), ms),
      param('Release', b + '/dyn/release', logm(5, 4000), ms),
      param('Mezcla', b + '/dyn/mix', lin(0, 100), (v) => Math.round(v) + ' %'),
      choice('Detección', b + '/dyn/det', ['Pico', 'RMS']), choice('Envolvente', b + '/dyn/env', ['Lineal', 'Logarítmica']),
      el('h4', 'sub', 'Señal de control (sidechain)'),
      ...(b === '/lr' ? [] : [choice('Fuente', b + '/dyn/keysrc', claveNombres())]), // el Main LR no tiene fuente externa
      rowOf(toggle('Filtro', b + '/dyn/filter/on')),
      choice('Tipo', b + '/dyn/filter/type', DYN_FILTROS),
      param('Frecuencia', b + '/dyn/filter/f', logm(20, 20000), hz),
    );
  }

  // ---------------------------------------------------------------- Ecualizador gráfico (31 bandas)
  // addrs: 31 direcciones (−15..+15 dB, 0..1). Barras verticales: se arrastran (tocar no cambia nada).
  function geqBox(addrs, etiquetas) {
    const g = el('div', 'geq');
    addrs.forEach((a, i) => {
      const col = el('div', 'gq'), val = el('output'), tr = el('div', 'gt'), fill = el('i'), cap = el('b');
      tr.append(fill, cap);
      col.append(val, tr, el('span', '', etiquetas[i]));
      XR.bindDrag(tr, a, { axis: 'y', def: 0.5, pad: 0, doble: () => XR.send(a, 0.5) }); // doble toque: 0 dB
      tr.title = 'Arrastra arriba o abajo · doble toque: 0 dB';
      XR.watch(a, () => {
        const f = S.state[a] ?? 0.5, d = f * 30 - 15;
        fill.style.bottom = Math.min(f, 0.5) * 100 + '%';
        fill.style.height = Math.abs(f - 0.5) * 100 + '%';
        fill.classList.toggle('neg', f < 0.5);
        cap.style.bottom = f * 100 + '%';
        val.textContent = Math.abs(d) < 0.25 ? '0' : (d > 0 ? '+' : '') + d.toFixed(1);
      });
      g.append(col);
    });
    return g;
  }
  const geqEtiqueta = (f) => f.replace('k', 'k').replace('31.5', '31');

  // ---------------------------------------------------------------- Editor de salidas (Main LR y buses)
  let salidaActual = null, salidaTab = 'env';
  const SALIDAS = ['/lr', '/bus/1', '/bus/2', '/bus/3', '/bus/4', '/bus/5', '/bus/6'];
  const salidaNum = (b) => (b === '/lr' ? 0 : Number(b.slice(5)));
  const salidaNombre = (b) => (b === '/lr' ? 'Main LR' : XR.busName(salidaNum(b)));
  const insercionDe = (b) => (S.state[b + '/insert/on'] ? S.state[b + '/insert/sel'] || 0 : 0);
  function stepSalida(d) {
    const i = SALIDAS.indexOf(salidaActual);
    openSalida(SALIDAS[(i + d + SALIDAS.length) % SALIDAS.length], salidaTab);
  }
  // Qué ve el músico de la mezcla n: si se le ofrece y qué tiras le aparecen (lo guarda el servidor, no la consola).
  // En estéreo, un par enlazado se configura en la impar, como los envíos. «filas»: id → fila de envío, para atenuar las ocultas.
  let vistaAbierta = false;
  let pintaVista = null, cajaVista = null;
  XR.on('vista', () => { if (cajaVista?.isConnected) pintaVista(); });
  function vistaMusico(n, filas) {
    const vb = S.cfg.estereo && linked(n) && n % 2 === 0 ? n - 1 : n;
    const ocultos = () => S.cfg.ocultos?.[vb] || [];
    const ofrecida = () => S.cfg.mezclas.includes(vb);
    const guardar = (cambio) => {
      if ('ocultos' in cambio) S.cfg.ocultos = { ...S.cfg.ocultos, [vb]: cambio.ocultos };
      if ('ofrecida' in cambio) S.cfg.mezclas = cambio.ofrecida ? [...new Set([...S.cfg.mezclas, vb])].sort((x, y) => x - y) : S.cfg.mezclas.filter((x) => x !== vb);
      pinta();
      XR.post('api/vista', { bus: vb, ...cambio });
    };
    const box = el('details', 'vista');
    box.open = vistaAbierta;
    box.ontoggle = () => (vistaAbierta = box.open);
    const resumen = el('span', '');
    const sum = el('summary');
    sum.append(el('b', '', 'Qué ve el músico'), resumen);
    box.append(sum);
    const ofr = el('button', 'tg', 'Se ofrece a los músicos');
    ofr.type = 'button';
    ofr.onclick = () => guardar({ ofrecida: !ofrecida() });
    const todos = el('button', 'sm', 'Ver todos'), ninguno = el('button', 'sm', 'Ocultar todos');
    todos.type = ninguno.type = 'button';
    todos.onclick = () => guardar({ ocultos: [] });
    ninguno.onclick = () => guardar({ ocultos: S.strips.map((x) => x.id) });
    const grid = el('div', 'miembros');
    const botones = S.strips.map((x) => {
      const bt = el('button', 'mb');
      bt.type = 'button';
      bt.style.setProperty('--c', XR.colorOf(XR.stripColor(x)).c);
      bt.append(el('small', '', x.kind === 'ch' ? 'Canal ' + Number(x.id.slice(2)) : x.id === 'aux' ? 'Aux / USB' : 'Retorno FX ' + x.id.slice(2)), el('span', '', XR.stripName(x)));
      bt.onclick = () => { const o = ocultos(); guardar({ ocultos: o.includes(x.id) ? o.filter((id) => id !== x.id) : [...o, x.id] }); };
      grid.append(bt);
      return [x.id, bt];
    });
    box.append(rowOf(ofr, todos, ninguno), grid,
      el('p', 'note', `Marcados: los canales que aparecen en el móvil de quien elige ${vb === n ? 'esta mezcla' : `la mezcla ${vb}-${vb + 1}`}. Un canal oculto sigue sonando en la mezcla con su nivel actual; solo que el músico no lo ve ni lo puede mover. Si la mezcla no se ofrece, no aparece en la lista de los músicos (quien ya estaba en ella vuelve a elegir).`));
    function pinta() {
      const o = ocultos(), on = ofrecida();
      ofr.classList.toggle('on', on);
      ofr.textContent = on ? 'Se ofrece a los músicos' : 'No se ofrece a los músicos';
      for (const [id, bt] of botones) { const v = !o.includes(id); bt.classList.toggle('on', v); bt.setAttribute('aria-pressed', String(v)); }
      for (const [id, r] of filas) { r.classList.toggle('novis', o.includes(id)); r.title = o.includes(id) ? 'El músico no ve este canal' : ''; }
      const vis = S.strips.length - S.strips.filter((x) => o.includes(x.id)).length;
      resumen.textContent = on ? ` · ve ${vis} de ${S.strips.length}` : ' · no se ofrece';
      box.classList.toggle('off', !on);
      grid.classList.toggle('apagada', !on);
    }
    pintaVista = pinta; cajaVista = box;
    pinta();
    return box;
  }

  const openSalida = (b, tab = salidaTab) => XR.ambito('ficha', () => pintarSalida(b, tab));
  function pintarSalida(b, tab) {
    if (tab === 'env' && !salidaNum(b)) tab = 'eq'; // Main LR no tiene envíos (son los faders de los canales)
    current = null; fxActual = null; salidaActual = b; salidaTab = tab;
    reabrir = () => openSalida(salidaActual, salidaTab);
    const dlg = $('chDlg'), n = salidaNum(b);
    dlg.innerHTML = '';
    S.rta = [];
    const head = el('div', 'chhead');
    const close = el('button', 'step x', '✕');
    close.type = 'button'; close.title = 'Cerrar (Esc)'; close.onclick = () => dlg.close();
    const prev = el('button', 'step', '‹'), next = el('button', 'step', '›');
    prev.type = next.type = 'button'; prev.title = 'Salida anterior (←)'; next.title = 'Salida siguiente (→)';
    prev.onclick = () => stepSalida(-1); next.onclick = () => stepSalida(1);
    head.append(prev, el('strong', '', n ? 'Mezcla ' + n : 'Main LR'), next);
    if (n) head.append(nameInput(b, 'Mezcla ' + n), colorPicker(b));
    head.append(el('span', 'sp'), close);

    const meter = n ? S.meterMap.bus[n - 1] : S.meterMap.lr;
    const fopts = {
      name: salidaNombre(b), sub: n ? 'Mezcla' : 'Master', color: n ? S.state[b + '/config/color'] ?? 0 : 7, addr: b + '/mix/fader', meter,
      muteAddr: b + '/mix/on', muteMode: 'button', soloAddr: n ? SOLO.bus(n) : SOLO.lr, master: true,
    };
    const side = el('aside', 'chside');
    side.append(XR.strip(fopts));
    const main = el('div', 'chmain'), rowF = el('div', 'chfader');
    rowF.append(XR.row({ ...fopts, panAddr: null }));
    const tabs = el('div', 'tabs'), body = el('div', 'tabbody');
    const T = { ...(n ? { env: 'Envíos' } : {}), eq: 'EQ', dyn: 'Compresor', ins: 'Inserción' };
    const PW = { eq: '/eq/on', dyn: '/dyn/on', ins: '/insert/on' };
    const dots = [];
    for (const [k, t] of Object.entries(T)) {
      const bt = el('button', k === tab ? 'sel' : '', t);
      bt.type = 'button';
      if (PW[k]) { const d = el('b', 'pw'); bt.append(d); dots.push([d, b + PW[k]]); }
      bt.onclick = () => openSalida(b, k);
      tabs.append(bt);
    }
    main.append(rowF, tabs, body);
    const wrap = el('div', 'chwrap');
    wrap.append(side, main);
    dlg.append(head, wrap);
    barPaint = () => { for (const [d, a] of dots) d.classList.toggle('on', !!S.state[a]); };
    redraw = null;
    clearInterval(rtaTimer);

    if (tab === 'env') {
      // Cuánto manda cada canal, el aux y los retornos de FX a esta mezcla (lo mismo que ajusta el músico en su móvil).
      // Con dos mezclas enlazadas en estéreo, los envíos y el panorama están en la impar.
      const eb = linked(n) && n % 2 === 0 ? n - 1 : n, estereo = linked(n);
      const filas = new Map();
      const grupos = XR.groupedStrips(() => true).map((g) => ({
        nombre: g.nombre,
        items: g.items.map((x) => {
          const r = XR.row({
            name: XR.stripName(x), color: XR.stripColor(x), addr: `${x.base}/mix/${pad2(eb)}/level`, meter: x.meter,
            panAddr: estereo ? `${x.base}/mix/${pad2(eb)}/pan` : null, muteAddr: x.base + '/mix/on',
          });
          filas.set(x.id, r);
          return r;
        }),
      }));
      body.append(
        vistaMusico(n, filas),
        el('p', 'note', `Cuánto manda cada canal a ${salidaNombre(b)}${estereo ? ` (mezcla estéreo ${eb}-${eb + 1}, con panorama)` : ''}: lo mismo que ajusta el músico desde su móvil. «MUTE» indica un canal silenciado, que no llega a ninguna mezcla. El volumen general de la mezcla es su fader (a la izquierda; arriba en el móvil).`),
        XR.list(grupos, 'env'),
      );
    } else if (tab === 'eq') {
      const modo = S.state[b + '/eq/mode'] ?? 0;
      const seg = el('div', 'seg');
      ['Paramétrica (6 bandas)', 'Gráfica (31 bandas)', 'TrueEQ (31 bandas)'].forEach((t, i) => {
        const bt = el('button', i === modo ? 'sel' : '', t);
        bt.type = 'button';
        bt.onclick = () => { if (i !== modo) { XR.send(b + '/eq/mode', i); setTimeout(() => openSalida(b, 'eq'), 50); } };
        seg.append(bt);
      });
      body.append(rowOf(toggle('EQ ON', b + '/eq/on'), seg));
      if (modo === 0) {
        const cv = el('canvas', 'graph eq');
        const rtaBtn = el('button', 'tg' + (rtaOn ? ' on' : ''), 'Analizador');
        rtaBtn.type = 'button';
        rtaBtn.onclick = () => { rtaOn = !rtaOn; localStorage.setItem('rta', rtaOn ? '1' : '0'); rtaBtn.classList.toggle('on', rtaOn); if (!rtaOn) S.rta = []; askRta(); };
        const bands = el('div', 'bands');
        const sid = n ? 'b' + n : 'lr';
        const muesca = (k) => S.acoples.salidas?.find((o) => o.id === sid)?.bandas?.find((x) => x.n === k)?.tipo === 'muesca';
        for (let k = 1; k <= 6; k++) {
          const bd = el('div', 'band');
          bd.style.setProperty('--bc', BAND_COLORS[k - 1]);
          bd.append(el('h3', '', 'Banda ' + k + (muesca(k) ? ' · muesca del detector' : '')),
            choice('Tipo', `${b}/eq/${k}/type`, ['Low cut', 'Low shelf', 'Paramétrico', 'Vintage', 'High shelf', 'High cut']),
            param('Frec.', `${b}/eq/${k}/f`, EQ.f, hz, 0.5), param('Ganancia', `${b}/eq/${k}/g`, EQ.g, dbf, 0.5),
            param('Q', `${b}/eq/${k}/q`, EQ.q, (v) => v.toFixed(2), 0.5));
          bands.append(bd);
        }
        body.append(rowOf(rtaBtn, el('span', 'note', 'Arrastra los puntos de colores sobre la curva (doble toque en un punto: 0 dB). El analizador muestra lo que sale por esta salida.')), cv, bands,
          el('p', 'note', 'El detector de acoples pone sus muescas en estas bandas (las marca en el título).'));
        bindEqCanvas(cv, b);
        redraw = () => drawEq(cv, b, { nb: 6 });
        var askRta = () => { if (rtaOn && dlg.open && !S.acoples.activo) XR.post('api/rta', { salida: n ? 'b' + n : 'lr' }); };
        askRta();
        rtaTimer = setInterval(askRta, 4000);
      } else {
        const g = geqBox(XREfectos.GEQ_BANDAS.map((f) => `${b}/geq/${f}`), XREfectos.GEQ_BANDAS.map(geqEtiqueta));
        const plano = el('button', 'sm', 'Poner todo a 0 dB');
        plano.type = 'button';
        plano.onclick = async () => { if (await preguntar({ titulo: '¿Poner las 31 bandas a 0 dB?', si: 'Poner a 0 dB' })) XREfectos.GEQ_BANDAS.forEach((f) => XR.send(`${b}/geq/${f}`, 0.5)); };
        body.append(g, rowOf(plano, el('span', 'note', modo === 2
          ? 'TrueEQ corrige la interacción entre bandas vecinas: la curva sale como la dibujas.'
          : 'Arrastra cada barra arriba o abajo; doble toque la deja a 0 dB.')),
        el('p', 'note', 'Con la EQ gráfica, el detector de acoples no puede poner muescas en esta salida (las pone en la paramétrica).'));
      }
    } else if (tab === 'dyn') {
      const cv = el('canvas', 'graph');
      body.append(el('div', 'two'));
      body.firstChild.append(cv, dynBox(b));
      redraw = () => drawTransfer(cv, 'dyn', b, meter);
    } else {
      const opts = ['Ninguno', ...[1, 2, 3, 4].map((f) => `FX ${f} · ${XREfectos.nombre(S.state[`/fx/${f}/type`])}`)];
      const abrir = el('button', '', 'Abrir el efecto');
      abrir.type = 'button';
      abrir.onclick = () => { const f = S.state[b + '/insert/sel'] || 0; if (f) openFx(f); };
      body.append(rowOf(toggle('Inserción ON', b + '/insert/on')), choice('Efecto', b + '/insert/sel', opts), rowOf(abrir),
        el('p', 'note', 'Un efecto insertado procesa toda la salida (por ejemplo un GEQ, un limitador o un de-esser) y deja de estar disponible como efecto de envío.'));
    }
    if (!dlg.open) dlg.showModal();
    requestAnimationFrame(() => redraw?.());
  }

  // ---------------------------------------------------------------- Efectos (FX 1-4)
  let fxActual = null;
  // ¿Dónde está insertado el efecto f? Canales: sel 2f-1 / 2f (FxNA, FxNB); salidas: sel f.
  function insertadoEn(f) {
    const out = [];
    for (let c = 1; c <= 16; c++) {
      const b = '/ch/' + pad2(c), s = S.state[b + '/insert/sel'];
      if (S.state[b + '/insert/on'] && (s === 2 * f - 1 || s === 2 * f)) out.push(S.state[b + '/config/name'] || 'Canal ' + c);
    }
    for (const b of SALIDAS) if (insercionDe(b) === f) out.push(salidaNombre(b));
    return out;
  }
  // ---- Frente del efecto: como el aparato de rack que simula la consola.
  // Perillas (arrastrar arriba/abajo), botones con LED, medidores de entrada/salida (/meters/3) y una pantalla
  // que dibuja lo que hace el efecto: cola de la reverb, ecos del retardo, onda de la modulación…
  const FXH = [[], [], [], []]; // historial de niveles por FX (entrada, salida) para la pantalla
  let fxTimer = null, fxAnim = null;
  const fxNivel = (f) => {
    const m = S.fxMet || [], o = (f - 1) * 14;
    const v = (i) => (m[o + i] ?? -128);
    return { inL: v(0), inR: v(1), outL: v(12), outR: v(13), ent: Math.max(v(0), v(1)), sal: Math.max(v(12), v(13)), hay: m.length >= o + 14 };
  };
  XR.on('fxmeters', () => {
    for (let f = 1; f <= 4; f++) {
      const n = fxNivel(f), h = FXH[f - 1];
      h.push([n.ent, n.sal]);
      if (h.length > 90) h.shift();
    }
  });
  const fxAddr = (f, k) => `/fx/${f}/par/${pad2(k)}`;
  // Valor real del primer parámetro cuyo nombre encaja (null si el efecto no lo tiene o aún no llegó).
  function fxVal(f, T, re) {
    const i = T.p.findIndex((p) => re.test(p[0]));
    if (i < 0) return null;
    const x = S.state[fxAddr(f, i + 1)];
    if (x === undefined) return null;
    const p = T.p[i], v = XREfectos.valor(p, x);
    return p[6] ? { v, t: XREfectos.OPC[p[6]]?.[v] } : p[4] === 'ms' ? v / 1000 : v;
  }
  const fraccion = (t) => { const m = String(t || '').match(/^(\d+)(?:\/(\d+))?/); return m ? Number(m[1]) / Number(m[2] || 1) : 1; };

  function knob(f, k, p) {
    const a = fxAddr(f, k);
    const w = el('div', 'kn'), dial = el('div', 'knd'), out = el('output');
    dial.innerHTML = '<svg viewBox="0 0 64 64" aria-hidden="true"><circle class="kt" cx="32" cy="32" r="26" pathLength="100" transform="rotate(135 32 32)"/>'
      + '<circle class="kv" cx="32" cy="32" r="26" pathLength="100" transform="rotate(135 32 32)"/><circle class="kc" cx="32" cy="32" r="19"/>'
      + '<line class="kp" x1="32" y1="31" x2="32" y2="17"/></svg>';
    dial.title = p[0] + ' (arrastra arriba o abajo)';
    w.append(dial, out, el('span', '', p[0]));
    const kv = dial.querySelector('.kv'), kp = dial.querySelector('.kp');
    // Parámetros con cero en medio (dB, panorama): el arco sale del centro.
    const centro = p[5] === 'f' && p[1] < 0 && p[2] > 0 && p[3] >= 0 ? XREfectos.osc(p, 0) : 0;
    const f0 = p[5] === 'f' && p[1] <= 0 && p[2] >= 0 && p[3] >= 0 && (p[4] === 'dB' || centro) ? XREfectos.osc(p, 0) : null;
    if (f0 !== null) dial.title = `${p[0]} (arrastra arriba o abajo; doble toque: ${p[4] === 'dB' ? '0 dB' : 'centro'})`;
    XR.bindDrag(dial, a, { axis: 'y', def: 0.5, pad: -120,
      doble: f0 !== null && XR.alCero(dial, a, { f: f0, pregunta: f0 > 0.6, texto: (x) => XREfectos.texto(p, x) }) });
    XR.watch(a, () => {
      const x = S.state[a];
      const v = x === undefined ? 0 : Math.max(0, Math.min(1, x));
      const ini = Math.min(v, centro), len = Math.abs(v - centro);
      kv.setAttribute('stroke-dasharray', `0 ${(75 * ini).toFixed(2)} ${(75 * len).toFixed(2)} 100`);
      kp.setAttribute('transform', `rotate(${-135 + 270 * v} 32 32)`);
      out.textContent = XREfectos.texto(p, x);
    });
    return w;
  }
  function boton(f, k, p) {
    const a = fxAddr(f, k);
    const b = el('button', 'kbtn');
    b.type = 'button';
    b.append(el('i'), el('span', '', p[0]));
    b.onclick = () => XR.send(a, S.state[a] ? 0 : 1);
    XR.watch(a, () => b.classList.toggle('on', !!S.state[a]));
    return b;
  }
  function selector(f, k, p) {
    const a = fxAddr(f, k);
    const o = p[6] ? XREfectos.OPC[p[6]] : Array.from({ length: p[2] - p[1] + 1 }, (_, i) => String(p[1] + i));
    const w = el('div', 'ksel');
    if (o.length <= 4) {
      const seg = el('div', 'kseg');
      const bs = o.map((t, i) => { const b = el('button', '', t); b.type = 'button'; b.onclick = () => XR.send(a, i); seg.append(b); return b; });
      XR.watch(a, () => bs.forEach((b, i) => b.classList.toggle('on', S.state[a] === i)));
      w.append(seg);
    } else {
      const sel = el('select');
      o.forEach((t, i) => { const op = el('option', '', t); op.value = i; sel.append(op); });
      sel.onchange = () => XR.send(a, Number(sel.value));
      XR.watch(a, () => { if (S.state[a] === undefined) sel.selectedIndex = -1; else sel.value = S.state[a]; });
      w.append(sel);
    }
    w.append(el('span', '', p[0]));
    return w;
  }
  const mando = (f, k, p) => (p[5] === 'i' ? (p[6] === 'onoff' ? boton(f, k, p) : selector(f, k, p)) : knob(f, k, p));
  // Efectos dobles: dos bloques (A y B, o 1 y 2) y lo común aparte.
  function gruposFx(T) {
    const todos = T.p.map((_, i) => i);
    if (!/^(Dual|M\/S)/.test(T.n)) return [{ t: '', ks: todos }];
    if (!T.g) {
      const suf = T.p.map((p) => (p[0].match(/ ([AB12])$/) || [])[1]);
      if (suf.filter(Boolean).length >= 2) {
        const g = { A: [], B: [], C: [] };
        suf.forEach((s, i) => g[s === 'A' || s === '1' ? 'A' : s === 'B' || s === '2' ? 'B' : 'C'].push(i));
        const num = suf.includes('1');
        return [['A', num ? 'Voz 1' : 'Lado A'], ['B', num ? 'Voz 2' : 'Lado B'], ['C', 'Común']].filter(([k]) => g[k].length).map(([k, t]) => ({ t, ks: g[k] }));
      }
    }
    const m = Math.ceil(T.p.length / 2);
    return [{ t: T.n.startsWith('M/S') ? 'Medio (M)' : 'Lado A', ks: todos.slice(0, m) }, { t: T.n.startsWith('M/S') ? 'Lados (S)' : 'Lado B', ks: todos.slice(m) }];
  }

  // ---- Pantalla
  function lienzo(cv) {
    const r = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
    const c = cv.getContext('2d');
    c.setTransform(r, 0, 0, r, 0, 0);
    c.clearRect(0, 0, w, h);
    return { c, w, h };
  }
  const LCD = '#5fe3e8', LCD2 = 'rgba(95,227,232,.35)', LCDG = 'rgba(95,227,232,.08)';
  const tSeg = (s) => (s >= 1 ? s.toFixed(s >= 10 ? 0 : 1) + ' s' : Math.round(s * 1000) + ' ms');
  function rejilla(c, w, h, pie) {
    c.strokeStyle = LCDG; c.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = Math.round((h - 16) * i / 4) + 0.5; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    c.fillStyle = LCD2; c.font = '10px ui-monospace, Menlo, monospace'; c.textBaseline = 'alphabetic';
    if (pie) { c.textAlign = 'left'; c.fillText(pie[0], 6, h - 4); c.textAlign = 'right'; c.fillText(pie[1], w - 6, h - 4); }
  }
  function rotulo(c, w, txt, act) {
    c.fillStyle = LCD; c.font = '600 12px ui-monospace, Menlo, monospace'; c.textAlign = 'left'; c.textBaseline = 'top';
    c.globalAlpha = 0.85 + 0.15 * act; c.fillText(txt, 8, 7); c.globalAlpha = 1;
  }
  // Reverb: nivel de la cola en dB, de 0 a −60 dB en el tiempo de decaimiento (RT60), tras el predelay.
  function pintaReverb(c, w, h, pre, dec, act, conEcos) {
    const H = h - 18, tmax = Math.max(0.4, pre + dec * 1.15 + (conEcos ? conEcos.span : 0));
    const x = (t) => 6 + (t / tmax) * (w - 12), y = (db) => 24 + ((-db) / 60) * (H - 24);
    rejilla(c, w, h, ['0', tSeg(tmax)]);
    if (conEcos) pintaEcos(c, w, h, conEcos, tmax, act, true);
    const g = c.createLinearGradient(0, y(0), 0, y(-60));
    g.addColorStop(0, `rgba(95,227,232,${0.25 + 0.5 * act})`); g.addColorStop(1, 'rgba(95,227,232,0)');
    c.beginPath(); c.moveTo(x(pre), y(-60)); c.lineTo(x(pre), y(0)); c.lineTo(x(pre + dec), y(-60)); c.closePath();
    c.fillStyle = g; c.fill();
    c.strokeStyle = LCD; c.lineWidth = 2; c.shadowColor = LCD; c.shadowBlur = 6 * act;
    c.beginPath(); c.moveTo(x(0), y(-60)); c.lineTo(x(pre), y(-60)); c.lineTo(x(pre), y(0)); c.lineTo(x(pre + dec), y(-60)); c.lineTo(w - 6, y(-60)); c.stroke();
    c.shadowBlur = 0;
    // Primeras reflexiones: pocas líneas justo tras el predelay.
    c.strokeStyle = LCD2; c.lineWidth = 1.5;
    for (let i = 1; i <= 6; i++) { const t = pre + dec * 0.025 * i * (1 + (i % 2) * 0.4); c.beginPath(); c.moveTo(x(t), y(-60)); c.lineTo(x(t), y(-6 - i * 4)); c.stroke(); }
    if (pre > 0.002) { c.fillStyle = LCD2; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.font = '10px ui-monospace, Menlo, monospace'; c.fillText('pre', x(pre / 2), y(-60) - 2); }
  }
  // Retardo: cada eco con su nivel; la realimentación hace que se repitan cada vez más bajos.
  function pintaEcos(c, w, h, e, tmax, act, suave) {
    const H = h - 18, x = (t) => 6 + (t / tmax) * (w - 12), y = (db) => 24 + ((-db) / 60) * (H - 24);
    if (!suave) rejilla(c, w, h, ['0', tSeg(tmax)]);
    c.lineWidth = suave ? 2 : 3; c.lineCap = 'round';
    for (const tap of e.taps) {
      let db = tap.db;
      for (let n = 1; n <= 24 && tap.t * n <= tmax; n++) {
        if (db < -60) break;
        c.strokeStyle = n === 1 ? LCD : LCD2; c.shadowColor = LCD; c.shadowBlur = n === 1 ? 6 * act : 0;
        c.beginPath(); c.moveTo(x(tap.t * n), y(-60)); c.lineTo(x(tap.t * n), y(db)); c.stroke();
        db += e.fbDb;
        if (!(e.fbDb > -60)) break;
      }
    }
    c.shadowBlur = 0;
    c.fillStyle = LCD; c.beginPath(); c.arc(x(0), y(0), 3, 0, 7); c.fill();
  }
  function ecosDe(f, T) {
    const t0 = fxVal(f, T, /^Tiempo$/);
    if (!t0) return null;
    const fb = fxVal(f, T, /^Realimentación$/) ?? (((fxVal(f, T, /^Realim\. L$/) || 0) + (fxVal(f, T, /^Realim\. R$/) || 0)) / 2);
    const fbDb = fb > 0 ? 20 * Math.log10(fb / 100) : -999;
    const taps = [];
    const fac = (re) => { const o = fxVal(f, T, re); return o ? fraccion(o.t) : null; };
    if (T.id === 'DLY') { taps.push({ t: t0 * (fac(/^Factor L$/) ?? 1), db: 0 }, { t: t0 * (fac(/^Factor R$/) ?? 1), db: -2 }); }
    else if (T.id === 'MODD') taps.push({ t: t0 * (fac(/^Factor$/) ?? 1), db: 0 });
    else {
      taps.push({ t: t0, db: 0 });
      for (const L of ['A', 'B', 'C']) {
        const fa = fac(new RegExp('^Factor ' + L + '$'));
        if (fa === null) continue;
        const g = fxVal(f, T, new RegExp('^Ganancia ' + L + '$'));
        taps.push({ t: t0 * fa, db: g > 0 ? 20 * Math.log10(g / 100) : -60 });
      }
    }
    const span = Math.min(3, Math.max(...taps.map((x) => x.t)) * (fbDb > -60 ? 4 : 1.3));
    const tiempos = [...new Set(taps.map((x) => tSeg(x.t)))].join(' / ');
    return { taps, fbDb, span, txt: `ECOS ${tiempos}  ·  REALIM. ${Math.round(fb || 0)} %` };
  }
  // Modulación: la onda del LFO desplazándose a su velocidad (L brillante, R tenue con su desfase).
  const ONDA = { TRI: (u) => 1 - 4 * Math.abs(((u + 0.25) % 1) - 0.5), SIN: (u) => Math.sin(2 * Math.PI * u), SAW: (u) => 2 * (u % 1) - 1, 'SAW-': (u) => 1 - 2 * (u % 1), RMP: (u) => 2 * (u % 1) - 1, SQU: (u) => ((u % 1) < 0.5 ? 1 : -1), RND: (u) => Math.sin(2 * Math.PI * u) * Math.cos(5.3 * u) };
  function pintaLfo(c, w, h, f, T, t, act) {
    const vel = fxVal(f, T, /^Velocidad$/) || 1, prof = fxVal(f, T, /^Profundidad( L)?$/) ?? 50;
    const fase = fxVal(f, T, /^Fase$/) || 0, ondaO = fxVal(f, T, /^Onda$/);
    const fn = ondaO && ondaO.t ? ONDA[ondaO.t] || ONDA.SIN : ONDA.SIN;
    const H = h - 18, mid = 24 + (H - 24) / 2, amp = ((H - 24) / 2 - 2) * Math.max(0.05, Math.min(1, prof / 100));
    const seg = 2; // segundos visibles
    rejilla(c, w, h, ['−2 s', 'ahora']);
    for (const [off, col, lw] of [[fase / 360, LCD2, 1.5], [0, LCD, 2]]) {
      c.strokeStyle = col; c.lineWidth = lw; c.shadowColor = LCD; c.shadowBlur = col === LCD ? 6 * act : 0;
      c.beginPath();
      for (let px = 0; px <= w; px += 2) {
        const u = (t - seg + (px / w) * seg) * vel + off;
        const yy = mid - amp * fn(((u % 1) + 1) % 1);
        if (px) c.lineTo(px, yy); else c.moveTo(px, yy);
      }
      c.stroke();
    }
    c.shadowBlur = 0;
    return `VEL ${vel.toFixed(2)} Hz  ·  PROF ${Math.round(prof)} %`;
  }
  function pintaRotor(c, w, h, f, T, dt, act, st) {
    const parado = fxVal(f, T, /^Rotor$/)?.v === 1, rapido = fxVal(f, T, /^Velocidad rotor$/)?.v === 1;
    const obj = parado ? 0 : (rapido ? fxVal(f, T, /^Vel\. rápida$/) : fxVal(f, T, /^Vel\. lenta$/)) || 1;
    st.vel = (st.vel ?? obj) + (obj - (st.vel ?? obj)) * Math.min(1, dt * 1.5); // acelera poco a poco, como el real
    st.ang = ((st.ang || 0) + st.vel * dt * 2 * Math.PI) % (2 * Math.PI);
    const cx = w / 2, cy = (h - 4) / 2 + 8, r = Math.min(w / 4, (h - 30) / 2);
    c.strokeStyle = LCD2; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, r, 0, 7); c.stroke();
    c.strokeStyle = LCD; c.lineWidth = 3; c.shadowColor = LCD; c.shadowBlur = 8 * act;
    for (const s of [0, Math.PI]) { c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + r * Math.cos(st.ang + s), cy + r * Math.sin(st.ang + s)); c.stroke(); }
    c.shadowBlur = 0;
    return parado ? 'ROTOR PARADO' : `${rapido ? 'RÁPIDO' : 'LENTO'}  ${st.vel.toFixed(1)} Hz`;
  }
  // Historial de entrada (relleno tenue) y salida (línea) de los últimos segundos.
  function pintaNiveles(c, w, h, f) {
    const hst = FXH[f - 1], H = h - 18;
    const yy = (db) => 24 + ((-Math.max(-60, Math.min(0, db))) / 60) * (H - 24);
    rejilla(c, w, h, ['−7 s', 'ahora']);
    if (hst.length < 2) return;
    const x = (i) => w - 4 - (hst.length - 1 - i) * ((w - 8) / 89);
    c.fillStyle = 'rgba(95,227,232,.16)'; c.beginPath(); c.moveTo(x(0), yy(-60));
    hst.forEach((v, i) => c.lineTo(x(i), yy(v[0]))); c.lineTo(x(hst.length - 1), yy(-60)); c.closePath(); c.fill();
    c.strokeStyle = LCD; c.lineWidth = 2; c.beginPath();
    hst.forEach((v, i) => (i ? c.lineTo(x(i), yy(v[1])) : c.moveTo(x(i), yy(v[1])))); c.stroke();
  }

  function frente(f, T, tipo, ins) {
    const rack = el('div', 'rack');
    const oreja = () => { const o = el('div', 'rk-ear'); o.append(el('i'), el('i')); return o; };
    const cuerpo = el('div', 'rk-body');
    const top = el('div', 'rk-top');
    const marca = el('div', 'rk-brand');
    marca.append(el('b', 'rk-slot', 'FX ' + f), el('strong', '', T.n), el('small', '', XREfectos.familia(tipo)));
    const leds = el('div', 'rk-leds');
    const led = (t) => { const d = el('span', 'rk-led'); d.append(el('i'), document.createTextNode(t)); leds.append(d); return d; };
    const ledIn = led('Entrada'), ledOut = led('Salida');
    leds.append(el('span', 'rk-modo', ins.length ? 'Insertado' : 'Envío'));
    top.append(marca, leds);
    const medidor = (lado) => { const m = el('div', 'rk-met ' + lado); const a = el('div', 'rk-bar'), b = el('div', 'rk-bar'); a.append(el('i')); b.append(el('i')); m.append(a, b, el('small', '', lado === 'in' ? 'ENT' : 'SAL')); return m; };
    const mIn = medidor('in'), mOut = medidor('out');
    const mid = el('div', 'rk-mid');
    const geq = XREfectos.ES_GEQ(tipo);
    let cv = null;
    if (geq) {
      const centro = el('div', 'rk-geq');
      const lados = tipo === 27 || tipo === 29 ? [0, 1] : [0];
      for (const l of lados) {
        if (lados.length > 1) centro.append(el('h4', 'sub', l ? 'Lado B' : 'Lado A'));
        centro.append(geqBox(XREfectos.GEQ_BANDAS.map((_, i) => fxAddr(f, l * 32 + i + 1)), XREfectos.GEQ_BANDAS.map(geqEtiqueta)));
      }
      mid.append(mIn, centro, mOut);
    } else {
      cv = el('canvas', 'rk-lcd');
      mid.append(mIn, cv, mOut);
    }
    const mandos = el('div', 'rk-ctl');
    for (const g of gruposFx(T)) {
      const ks = geq ? g.ks.filter((i) => i % 32 === 31) : g.ks;
      if (!ks.length) continue;
      const fila = el('div', 'rk-grp');
      if (g.t) fila.append(el('div', 'rk-gt', g.t));
      const cel = el('div', 'rk-knobs');
      for (const i of ks) cel.append(mando(f, i + 1, T.p[i]));
      fila.append(cel);
      mandos.append(fila);
    }
    cuerpo.append(top, mid, mandos);
    rack.append(oreja(), cuerpo, oreja());

    // Animación: medidores, LEDs y pantalla.
    const barra = (m, l, r) => {
      const [a, b] = m.querySelectorAll('.rk-bar i');
      const pc = (db) => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      a.style.height = 100 - pc(l) + '%'; b.style.height = 100 - pc(r) + '%';
    };
    const st = {};
    let last = performance.now(), t = 0;
    const dinamica = XREfectos.familia(tipo) === 'Dinámica' || /^DES/.test(T.id);
    const paso = (now) => {
      if (!rack.isConnected || !$('chDlg').open) { fxAnim = null; return; }
      const dt = Math.min(0.1, (now - last) / 1000); last = now; t += dt;
      const n = fxNivel(f);
      barra(mIn, n.inL, n.inR); barra(mOut, n.outL, n.outR);
      ledIn.classList.toggle('on', n.ent > -55); ledIn.classList.toggle('clip', n.ent > -1);
      ledOut.classList.toggle('on', n.sal > -55); ledOut.classList.toggle('clip', n.sal > -1);
      if (cv && cv.clientWidth) {
        const act = Math.max(0, Math.min(1, (n.sal + 55) / 45));
        const { c, w, h } = lienzo(cv);
        let txt = '';
        const ecos = ecosDe(f, T), dec = fxVal(f, T, /^Decaimiento$/);
        if (T.id === 'ROTA') txt = pintaRotor(c, w, h, f, T, dt, act, st);
        else if (dec && T.id !== 'MODD') {
          const pre = fxVal(f, T, /^(Predelay|Retardo reverb)$/) || 0;
          pintaReverb(c, w, h, pre, dec, act, ecos && tipo >= 21 ? ecos : null);
          txt = `PRE ${tSeg(pre)}  ·  DECAY ${tSeg(dec)}`;
        } else if (ecos) {
          const tmax = Math.max(0.3, ecos.span);
          pintaEcos(c, w, h, ecos, tmax, act, false);
          txt = ecos.txt;
        } else if (fxVal(f, T, /^Velocidad$/) !== null) txt = pintaLfo(c, w, h, f, T, t, act);
        else if (/^PIT/.test(T.id)) {
          pintaNiveles(c, w, h, f);
          const s1 = fxVal(f, T, /^Semitonos( 1)?$/), s2 = fxVal(f, T, /^Semitonos 2$/), c1 = fxVal(f, T, /^Cents( 1)?$/);
          const fmt = (s) => (s > 0 ? '+' : s < 0 ? '−' : '±') + Math.abs(Math.round(s ?? 0));
          c.fillStyle = LCD; c.font = '700 26px ui-monospace, Menlo, monospace'; c.textAlign = 'right'; c.textBaseline = 'top';
          c.fillText(fmt(s1) + (s2 !== null ? ' / ' + fmt(s2) : '') + ' st', w - 10, 6);
          txt = c1 !== null ? `CENTS ${Math.round(c1)}` : '';
        } else {
          pintaNiveles(c, w, h, f);
          txt = dinamica && n.ent > -55 ? `SALIDA − ENTRADA ${(n.sal - n.ent).toFixed(1)} dB` : dinamica ? 'SIN SEÑAL' : 'ENTRADA Y SALIDA';
        }
        rotulo(c, w, txt, act);
        if (!n.hay) { c.fillStyle = LCD2; c.textAlign = 'right'; c.textBaseline = 'top'; c.font = '10px ui-monospace, Menlo, monospace'; c.fillText('esperando medidores…', w - 8, 26); }
      }
      fxAnim = requestAnimationFrame(paso);
    };
    if (fxAnim) cancelAnimationFrame(fxAnim);
    fxAnim = requestAnimationFrame(paso);
    return rack;
  }

  const openFx = (f) => XR.ambito('ficha', () => pintarFx(f));
  function pintarFx(f) {
    current = null; salidaActual = null; fxActual = f;
    reabrir = () => openFx(fxActual);
    const dlg = $('chDlg');
    dlg.innerHTML = '';
    const tipo = S.state[`/fx/${f}/type`];
    const T = tipo === undefined ? null : XREfectos.TIPOS[tipo];
    const head = el('div', 'chhead');
    const close = el('button', 'step x', '✕');
    close.type = 'button'; close.title = 'Cerrar (Esc)'; close.onclick = () => dlg.close();
    const seg = el('div', 'seg');
    for (let i = 1; i <= 4; i++) {
      const t = S.state[`/fx/${i}/type`];
      const bt = el('button', i === f ? 'sel' : '', 'FX ' + i);
      bt.type = 'button';
      if (t !== undefined) bt.append(el('small', '', XREfectos.TIPOS[t]?.id || ''));
      bt.onclick = () => openFx(i);
      seg.append(bt);
    }
    head.append(el('strong', '', 'Efectos'), seg, nameInput(`/fxsend/${f}`, 'FX ' + f), el('span', 'sp'), close);

    const rtn = S.strips.find((x) => x.id === 'fx' + f);
    const side = el('aside', 'chside');
    if (rtn) side.append(XR.strip({ name: XR.stripName(rtn), sub: 'Retorno', color: XR.stripColor(rtn), addr: rtn.base + '/mix/fader', meter: rtn.meter, muteAddr: rtn.base + '/mix/on', muteMode: 'button', soloAddr: SOLO.strip(rtn) }));
    const main = el('div', 'chmain'), body = el('div', 'tabbody');
    main.append(body);
    const wrap = el('div', 'chwrap');
    wrap.append(side, main);
    dlg.append(head, wrap);

    // Tipo de efecto, agrupado por familias.
    const sel = el('select', 'fxtipo');
    for (const [fam, a, z] of XREfectos.FAMILIAS) {
      const og = el('optgroup'); og.label = fam;
      for (let t = a; t <= z; t++) { const o = el('option', '', XREfectos.TIPOS[t].n); o.value = t; og.append(o); }
      sel.append(og);
    }
    if (tipo === undefined) sel.selectedIndex = -1; else sel.value = tipo;
    sel.onchange = async () => {
      const t = Number(sel.value);
      if (await preguntar({ titulo: `¿Cambiar FX ${f} a «${XREfectos.TIPOS[t].n}»?`, si: 'Cambiar', texto: 'La consola carga sus valores por defecto.' })) XR.send(`/fx/${f}/type`, t);
      else sel.value = tipo;
    };
    const tipoRow = el('div', 'sel-row');
    tipoRow.append(el('span', '', 'Efecto'), sel);
    body.append(tipoRow);

    const ins = insertadoEn(f);
    if (ins.length) body.append(el('p', 'note warn', `Insertado en ${ins.join(', ')}: procesa esa señal directamente y no usa el envío ni el retorno.`));
    else {
      body.append(box(
        param('Envío (master)', `/fxsend/${f}/mix/fader`, (x) => x, (x) => XR.fmtDb(x) + ' dB', 0.75),
        rowOf(toggle('Envío ON', `/fxsend/${f}/mix/on`)), ...(rtn ? [botonMain(rtn.base)] : []),
      ), el('p', 'note', `Abajo, cuánto manda cada canal a este efecto (también con «FX ${f} · ${fxName(f)}» en el selector de capa de arriba). El retorno (fader de la izquierda) es lo que se oye del efecto.`));
    }

    if (!T) body.append(el('p', 'note', 'Esperando el tipo de efecto de la consola…'));
    else {
      body.append(frente(f, T, tipo, ins));
      if (T.g) body.append(el('p', 'note', 'Para este efecto no hay nombres ni unidades confirmados: se muestran los valores en bruto. Ajústalo de oído o con X AIR Edit.'));
      body.append(el('p', 'note', 'Perillas: arrastra arriba o abajo. Los LED de entrada y salida se encienden cuando entra señal al efecto y cuando sale de él.'));
    }
    // Envíos de los canales a este efecto (mix 07-10), salvo si está insertado (entonces no usa envíos).
    if (T && !ins.length) {
      const grupos = XR.groupedStrips((x) => x.kind === 'ch').map((g) => ({
        nombre: g.nombre,
        items: g.items.map((x) => XR.row({ name: XR.stripName(x), color: XR.stripColor(x), addr: `${x.base}/mix/${pad2(6 + f)}/level`, meter: x.meter, muteAddr: x.base + '/mix/on' })),
      }));
      body.append(el('h4', 'sub', 'Envíos de los canales a ' + fxName(f)), XR.list(grupos, 'fxenv'));
    }
    // Medidores de los efectos: el servidor los pide a la consola mientras este editor está abierto.
    const pedir = () => { if ($('chDlg').open && fxActual) XR.post('api/fxmedidores', {}); };
    XR.post('api/fxmedidores', {});
    clearInterval(fxTimer);
    fxTimer = setInterval(pedir, 4000);
    redraw = () => { if (S.state[`/fx/${f}/type`] !== tipo) openFx(f); }; // otro cambió el efecto: se repinta
    barPaint = null;
    clearInterval(rtaTimer);
    if (!dlg.open) dlg.showModal();
  }

  $('chDlg').addEventListener('close', () => {
    current = null; salidaActual = null; fxActual = null; reabrir = null; clearInterval(fxTimer);
    redraw = null; asisPaint = null; barPaint = null; clearInterval(rtaTimer); S.rta = [];
    XR.soltar('ficha');
  });
  setInterval(() => { if (!$('chDlg').open) return; redraw?.(); barPaint?.(); }, 100);

  // ---------------------------------------------------------------- Detector de acoples
  // Como un "feedback destroyer": escucha un micrófono, detecta tonos de acople con precisión
  // y pone muescas estrechas (Q 10) en la EQ de destino: Main LR, una mezcla o el propio canal.
  const hzf = (v) => (v >= 1000 ? (v / 1000).toFixed(2) + ' kHz' : Math.round(v) + ' Hz');
  let fbdVista = null; // salida que se ve en la gráfica (null: la que se está escuchando)
  const khz = (f) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + 'k' : String(Math.round(f)));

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

  // ---------------------------------------------------------------- Asistente de ring-out
  // Cuatro pasos: elegir la salida, preparar la sala, escuchar (el servidor sube el fader y corta) y resultado.
  const sdb = (d) => (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(1) + ' dB';
  const PASOS_RO = ['Salida', 'Preparar', 'Escuchar', 'Resultado'];
  // Lo que hay que confirmar a mano. Se recuerda mientras la página esté abierta: al pasar a otra salida sigue marcado.
  const CONFIRMA_RO = [
    ['silencio', 'La música está parada y nadie habla ni canta'],
    ['micros', 'Los micrófonos están abiertos y en su sitio, como en el servicio'],
    ['aviso', 'Avisé a la gente: puede pitar unos segundos. Nadie lleva los in-ears puestos'],
  ];
  const roW = { paso: 0, salida: null, listo: new Set(), auto: true, error: '' };
  let roPinta = null;
  function openRingout(id) {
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
          cb.onchange = () => { cb.checked ? roW.listo.add(k) : roW.listo.delete(k); roPinta?.(); };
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
    roPinta = (todo) => { if (todo === true || toca() !== vista || (vista === 3 && JSON.stringify(RO()) !== clave)) render(); else pinta?.(); };
    if (!dlg.open) dlg.showModal();
    render();
  }
  // Cerrar el asistente con la prueba en marcha la para: nadie se queda con el volumen subiendo sin verlo.
  $('roDlg').addEventListener('close', () => {
    roPinta = null; XR.soltar('ringout');
    const R = S.acoples.ringout;
    if (R) (R.fase !== 'fin' ? XR.post('api/acoples', { accion: 'ringout-parar' }) : Promise.resolve()).then(() => XR.post('api/acoples', { accion: 'ringout-cerrar' }));
  });
  setInterval(() => { if (roPinta && $('roDlg').open) roPinta(); }, 120);

  // ---------------------------------------------------------------- Renombrar buses / retornos / FX
  let reabrirNombre = null; // para repintar el diálogo si cambia la estructura (nombres, colores…)
  $('nameDlg').addEventListener('close', () => { reabrirNombre = null; XR.soltar('nombre'); });
  const openRename = (base, fallback, conMain = /^\/rtn\//.test(base)) => XR.ambito('nombre', () => pintarNombre(base, fallback, conMain));
  function pintarNombre(base, fallback, conMain) {
    const dlg = $('nameDlg');
    reabrirNombre = null;
    dlg.innerHTML = '';
    const f = el('form');
    f.method = 'dialog';
    const inp = nameInput(base, fallback);
    const ok = el('button', 'primary', 'Listo');
    f.append(el('h2', '', conMain ? 'Nombre, color y salida' : 'Nombre y color'), inp, colorPicker(base), ...(conMain ? [botonMain(base)] : []), rowOf(ok));
    f.lastChild.classList.add('end');
    dlg.append(f);
    dlg.showModal();
  }

  // Canales como botones de pertenencia: bit «bit» de la máscara /ch/NN/grp/<campo> (dca o mute).
  function miembros(campo, bit) {
    const grid = el('div', 'miembros');
    for (const s of S.strips.filter((x) => x.kind === 'ch')) {
      const a = s.base + '/grp/' + campo;
      const b = el('button', 'mb');
      b.type = 'button';
      b.style.setProperty('--c', XR.colorOf(XR.stripColor(s)).c);
      b.append(el('small', '', 'Canal ' + Number(s.id.slice(2))), el('span', '', XR.stripName(s)));
      b.onclick = () => XR.send(a, (S.state[a] ?? 0) ^ (1 << bit));
      XR.watch(a, () => { const on = !!((S.state[a] ?? 0) & (1 << bit)); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      grid.append(b);
    }
    return grid;
  }
  // Copiar ajustes de un canal a otros (p. ej. VOX 1 → VOX 2-4). Cada canal de destino guarda su «Deshacer».
  const COPIA = [
    ['hpf', 'Paso alto', /\/preamp\/hp[a-z]*$/],
    ['gate', 'Gate', /\/gate\/[a-z]+$/],
    ['eq', 'EQ', /\/eq\/(on|[1-4]\/[a-z]+)$/],
    ['dyn', 'Compresor', /\/dyn\/([a-z]+|filter\/(on|type|f))$/],
  ];
  const copiaQue = new Set(['hpf', 'eq', 'dyn']);
  let copiaHecha = null; // { de, a: [canales], que } la última copia, para deshacerla desde el diálogo
  // «VOX 1», «Vox2», «Over L», «Teclado R» → «vox», «over», «teclado»: los de la misma familia se proponen marcados.
  const raiz = (n) => String(n || '').toLowerCase().replace(/(\s+[lr]|[\s._-]*\d+)+$/, '').trim();
  const openCopiar = (ch, marcados) => XR.ambito('nombre', () => pintarCopiar(ch, marcados));
  function pintarCopiar(ch, marcados) {
    const dlg = $('nameDlg');
    reabrirNombre = () => openCopiar(ch, marcados);
    dlg.innerHTML = '';
    const src = '/ch/' + pad2(ch);
    const chs = S.strips.filter((x) => x.kind === 'ch');
    const nombreDe = (n) => XR.stripName(chs.find((x) => x.id === 'ch' + pad2(n)) || { label: 'Canal ' + n });
    const yo = raiz(nombreDe(ch));
    if (!marcados) marcados = new Set(yo.length >= 2 ? chs.map((x) => Number(x.id.slice(2))).filter((n) => n !== ch && raiz(nombreDe(n)) === yo) : []);
    const f = el('form', 'grpform');
    f.method = 'dialog';
    const que = el('div', 'row wrap');
    for (const [k, t] of COPIA) {
      const b = el('button', 'tg' + (copiaQue.has(k) ? ' on' : ''), t);
      b.type = 'button';
      b.onclick = () => { copiaQue.has(k) ? copiaQue.delete(k) : copiaQue.add(k); b.classList.toggle('on', copiaQue.has(k)); pinta(); };
      que.append(b);
    }
    const grid = el('div', 'miembros');
    for (const x of chs) {
      const n = Number(x.id.slice(2));
      const b = el('button', 'mb' + (marcados.has(n) ? ' on' : '') + (n === ch ? ' src' : ''));
      b.type = 'button';
      b.style.setProperty('--c', XR.colorOf(XR.stripColor(x)).c);
      b.append(el('small', '', n === ch ? 'Origen' : 'Canal ' + n), el('span', '', XR.stripName(x)));
      b.disabled = n === ch;
      b.onclick = () => { marcados.has(n) ? marcados.delete(n) : marcados.add(n); b.classList.toggle('on', marcados.has(n)); pinta(); };
      grid.append(b);
    }
    const go = el('button', 'primary', 'Copiar');
    const undo = el('button', '', 'Deshacer la copia');
    const ok = el('button', '', 'Cerrar');
    go.type = undo.type = 'button';
    const res = el('p', 'note');
    const cambiosPara = (n) => {
      const dst = '/ch/' + pad2(n), regs = COPIA.filter(([k]) => copiaQue.has(k)).map((c) => c[2]);
      return Object.keys(S.state).filter((a) => a.startsWith(src + '/') && regs.some((r) => r.test(a.slice(src.length))))
        .map((a) => ({ addr: dst + a.slice(src.length), value: S.state[a] }));
    };
    const pinta = () => {
      go.disabled = !marcados.size || !copiaQue.size;
      go.textContent = marcados.size ? `Copiar a ${marcados.size} ${marcados.size === 1 ? 'canal' : 'canales'}` : 'Copiar';
      undo.hidden = !(copiaHecha && copiaHecha.de === ch);
    };
    const lista = (ns) => ns.map(nombreDe).join(', ');
    go.onclick = async () => {
      const a = [...marcados].sort((x, y) => x - y), qu = COPIA.filter(([k]) => copiaQue.has(k)).map((c) => (c[1] === 'EQ' ? c[1] : c[1].toLowerCase()));
      go.disabled = true;
      const r = await Promise.all(a.map((n) => XR.post('api/aplicar', { canal: n, cambios: cambiosPara(n) })));
      const bien = a.filter((_, i) => r[i]?.ok);
      copiaHecha = bien.length ? { de: ch, a: bien } : null;
      const y = qu.length > 1 ? qu.slice(0, -1).join(', ') + ' y ' + qu.at(-1) : qu[0];
      res.textContent = bien.length ? `Copiado ${y} de ${nombreDe(ch)} a ${lista(bien)}. Va a la EQ que suena en cada canal (EQ 1 o EQ 2). Cada canal se puede deshacer aquí o en su asistente.` : 'No se pudo copiar.';
      if (bien.length < a.length) res.textContent += ` Falló en ${lista(a.filter((n) => !bien.includes(n)))}.`;
      pinta();
    };
    undo.onclick = async () => {
      if (!copiaHecha) return;
      await Promise.all(copiaHecha.a.map((n) => XR.post('api/deshacer', { canal: n })));
      res.textContent = `Deshecho en ${lista(copiaHecha.a)}.`;
      copiaHecha = null;
      pinta();
    };
    f.append(el('h2', '', 'Copiar ajustes de ' + nombreDe(ch)), el('h4', 'sub', 'Qué copiar'), que,
      el('h4', 'sub', 'A qué canales'), grid,
      el('p', 'note', 'No se copian la ganancia ni el phantom (dependen de cada micrófono). Los canales con el mismo nombre (VOX 1, VOX 2…) llegan marcados.'),
      res, rowOf(undo, go, ok));
    f.lastChild.classList.add('end');
    dlg.append(f);
    pinta();
    if (!dlg.open) dlg.showModal();
  }

  // DCA: nombre, color y qué canales controla.
  const openDca = (d) => XR.ambito('nombre', () => pintarDca(d));
  function pintarDca(d) {
    const dlg = $('nameDlg');
    reabrirNombre = () => openDca(d);
    dlg.innerHTML = '';
    const f = el('form', 'grpform');
    f.method = 'dialog';
    const ok = el('button', 'primary', 'Listo');
    f.append(el('h2', '', 'DCA ' + d), nameInput(`/dca/${d}`, `DCA ${d}`), colorPicker(`/dca/${d}`),
      el('h4', 'sub', 'Canales de este DCA'), miembros('dca', d - 1),
      el('p', 'note', 'Toca un canal para meterlo o sacarlo. El fader del DCA sube o baja a la vez todos los canales marcados, sin mover sus faders. Un canal puede estar en varios DCA.'),
      rowOf(ok));
    f.lastChild.classList.add('end');
    dlg.append(f);
    if (!dlg.open) dlg.showModal();
  }
  // Grupos de mute: elegir grupo, su nombre (lo guarda la app), silenciarlo y qué canales calla.
  const openMute = (g) => XR.ambito('nombre', () => pintarMute(g));
  function pintarMute(g) {
    const dlg = $('nameDlg');
    reabrirNombre = () => openMute(g);
    dlg.innerHTML = '';
    const f = el('form', 'grpform');
    f.method = 'dialog';
    const seg = el('div', 'seg');
    for (let i = 1; i <= 4; i++) {
      const b = el('button', i === g ? 'sel' : '', S.muteNombres[i - 1] ? `${i} · ${S.muteNombres[i - 1]}` : 'Mute ' + i);
      b.type = 'button';
      b.onclick = () => openMute(i);
      seg.append(b);
    }
    const inp = el('input');
    inp.type = 'text'; inp.maxLength = 16; inp.value = S.muteNombres[g - 1] || ''; inp.placeholder = 'Nombre del grupo ' + g + ' (Banda, Coro…)';
    inp.onchange = () => { const n = [...S.muteNombres]; n[g - 1] = inp.value.trim(); XR.post('api/mutenombres', { nombres: n }); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    const ok = el('button', 'primary', 'Listo');
    f.append(el('h2', '', 'Grupos de mute'), seg, inp, rowOf(toggle('Silenciar el grupo ahora', `/config/mute/${g}`, 'mutebtn')),
      el('h4', 'sub', 'Canales que calla el grupo ' + g), miembros('mute', g - 1),
      el('p', 'note', 'Toca un canal para meterlo o sacarlo. Al activar el grupo (botón junto a las páginas o el de arriba) se silencian todos los canales marcados. Un canal puede estar en varios grupos.'),
      rowOf(ok));
    f.lastChild.classList.add('end');
    dlg.append(f);
    if (!dlg.open) dlg.showModal();
  }

  // ---------------------------------------------------------------- Escenas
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

  // ---------------------------------------------------------------- Menú Herramientas
  // Diálogos que se repintan con datos en vivo (un solo oyente por evento).
  const vistas = { msg: null, dev: null, hist: null, un: null, rec: null };
  XR.on('mensajes', () => vistas.msg?.());
  XR.on('dispositivos', () => { vistas.msg?.(); vistas.dev?.(); });
  XR.on('historial', () => vistas.hist?.());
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

  const haceCuanto = (t) => {
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`;
  };
  const hora = (t) => new Date(t).toLocaleTimeString(XR.idioma, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const mixLabel = (m) => (m ? `Mezcla ${m} · ${XR.busName(m)}` : 'Eligiendo mezcla');
  // ---------------------------------------------------------------- Ruteo Ultranet
  // Qué sale por cada una de las 16 salidas Ultranet de la XR18: una Midas DN4816-O (16 XLR) o mezcladores P16.
  // Las mezclas siguen siendo las de la consola (Mezcla 1-6); aquí solo se elige por qué salida sale cada cosa.
  const UNX = XRUltranet;
  const nombreCh = (c) => S.state[`/ch/${String(c).padStart(2, '0')}/config/name`];
  function fuenteUn(v) {
    const f = UNX.FUENTES[v];
    if (!f) return v === undefined ? '—' : String(v);
    if (f.tipo === 'ch') return nombreCh(f.n) ? `${f.txt} · ${nombreCh(f.n)}` : f.txt;
    if (f.tipo === 'bus') return `${f.txt} · ${XR.busName(f.n)}`;
    return f.txt;
  }
  // ---------------------------------------------------------------- Ruteo (como In/Out de X AIR Edit)
  // Pestañas: de qué entrada toma cada canal, envíos y retornos USB, Ultranet, salidas Aux, Main y auriculares.
  let unTimer = null, ruteoTab = 'entradas';
  const RUTEO_TABS = [['entradas', 'Entradas'], ['usb', 'USB'], ['ultranet', 'Ultranet'], ['aux', 'Salidas Aux'], ['main', 'Main y auriculares']];
  const RT = UNX.RUTEO;
  const nivelTxt = (v) => (v !== undefined && v > -90 ? Math.round(v) + ' dB' : '—');
  const pintaBarra = (r, v) => {
    const on = v !== undefined && v > -90;
    r.barIn.style.width = (on ? 100 - Math.max(0, Math.min(100, (v + 60) / 60 * 100)) : 100) + '%'; // tapa lo que no suena
    r.txt.textContent = nivelTxt(v);
  };
  const barra = () => { const bar = el('div', 'unbar'), barIn = el('i'), txt = el('small', '', '—'); bar.append(barIn); return { bar, barIn, txt }; };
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

  function openRuteo(tab) {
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

  // ---------------------------------------------------------------- Grabar por USB, paso a paso
  let recTimer = null, recSO = /Win/.test(navigator.userAgent) ? 'win' : 'mac', recModo = 'eq';
  const recTiempo = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].slice(s >= 3600 ? 0 : 1).map((n) => String(n).padStart(2, '0')).join(':');
  function openGrabar() {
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

  function closeBtn(dlg) { const c = el('button', '', 'Cerrar'); c.type = 'button'; c.onclick = () => dlg.close(); const r = rowOf(c); r.classList.add('end'); return r; }

  // ---------------------------------------------------------------- Mensajes a los músicos
  const PRESETS = ['Siguiente canción', 'Revisa tu volumen', '¿Me oyes bien?', 'Pausa de 5 minutos', 'Empezamos en 2 minutos', 'Afinad, por favor', 'Última canción'];
  let msgDestino = 'todos';
  function openMensajes(destino) {
    if (destino) msgDestino = destino;
    const dlg = $('msgDlg');
    dlg.innerHTML = '';
    const f = el('div', 'dbody');
    const sel = el('select');
    sel.onchange = () => (msgDestino = sel.value);
    const inp = el('input');
    inp.type = 'text'; inp.maxLength = 140; inp.placeholder = 'Escribe un mensaje…';
    const pres = el('div', 'presets');
    for (const t of PRESETS) {
      const b = el('button', '', t);
      b.type = 'button';
      b.onclick = () => { inp.value = t; inp.focus(); };
      pres.append(b);
    }
    const out = el('p', 'escmsg');
    const send = el('button', 'primary', 'Enviar');
    send.type = 'button';
    send.onclick = async () => {
      const texto = inp.value.trim();
      if (!texto) { inp.focus(); return; }
      const r = await XR.post('api/mensaje', { texto, a: msgDestino });
      const j = r?.ok ? await r.json() : null;
      if (!j) { out.textContent = 'No se pudo enviar.'; out.className = 'escmsg err'; return; }
      inp.value = '';
      out.textContent = j.destinos ? `Enviado a ${j.destinos} dispositivo${j.destinos > 1 ? 's' : ''}.` : 'Enviado, pero no hay ningún dispositivo conectado en ese destino.';
      out.className = 'escmsg ' + (j.destinos ? 'ok' : 'err');
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') send.click(); };
    const row = el('div', 'escnew');
    row.append(inp, send);
    const para = el('label', 'sel-row');
    para.append(el('span', '', 'Para'), sel);
    const last = el('div');
    f.append(el('h2', '', 'Mensaje a los músicos'), para, pres, row, out, last, closeBtn(dlg));
    dlg.append(f);

    // Lo que cambia en vivo: destinos posibles y quién vio el último mensaje.
    const update = () => {
      const musicos = S.dispositivos.filter((d) => !d.tecnico);
      sel.innerHTML = '';
      sel.append(new Option(`Todos los músicos (${musicos.length})`, 'todos'));
      for (const m of S.cfg.mezclas) sel.append(new Option(`${mixLabel(m)} (${musicos.filter((d) => d.mix === m).length})`, 'mix:' + m));
      for (const d of musicos) sel.append(new Option(`Solo este: ${d.equipo} · ${mixLabel(d.mix)} · ${d.ip}`, 'cid:' + d.cid));
      if (![...sel.options].some((o) => o.value === msgDestino)) msgDestino = 'todos';
      sel.value = msgDestino;
      last.innerHTML = '';
      const m = S.mensajes;
      if (!m) return;
      last.className = 'lastmsg';
      const vistos = m.vistos.map((cid) => S.dispositivos.find((d) => d.cid === cid)).filter(Boolean);
      const dest = m.a === 'todos' ? 'todos' : m.a.startsWith('mix:') ? mixLabel(Number(m.a.slice(4))) : 'un dispositivo';
      last.append(el('small', '', `Último · ${hora(m.t)} · para ${dest}`), el('b', '', '«' + m.texto + '»'),
        el('span', m.vistos.length >= m.destinos && m.destinos ? 'ok' : '', `Visto por ${m.vistos.length} de ${m.destinos}` + (vistos.length ? ': ' + vistos.map((d) => mixLabel(d.mix)).join(', ') : '')));
    };
    vistas.msg = () => { if (dlg.open) update(); };
    update();
    if (!dlg.open) dlg.showModal();
    inp.focus();
  }

  // ---------------------------------------------------------------- Dispositivos conectados
  // Mezcla de un dispositivo: el técnico la cambia o la libera.
  const selMezcla = (h, mix) => {
    const s = el('select'); s.title = 'Mezcla de este móvil';
    const op = (v, t) => { const o = el('option', '', t); o.value = v; s.append(o); };
    op(0, 'Sin mezcla');
    for (const m of S.cfg.mezclas) op(m, mixLabel(m));
    s.value = String(S.cfg.mezclas.includes(mix) ? mix : 0);
    s.onchange = () => XR.post('api/asignar', { h, mix: Number(s.value) });
    return s;
  };
  // Un músico pide entrar en una mezcla que ya tiene otro móvil.
  const pintaPeticiones = () => {
    const lista = (authed && S.asignadas?.peticiones) || [];
    document.querySelectorAll('.peticion').forEach((c) => { if (!lista.some((p) => p.id === c.dataset.pet)) c.remove(); });
    for (const p of lista) {
      if (document.querySelector(`[data-pet="${p.id}"]`)) continue;
      const c = el('div', 'peticion'); c.dataset.pet = p.id;
      const si = el('button', 'primary', 'Permitir'), no = el('button', '', 'No');
      const r = (v) => { XR.post('api/mezcla', { accion: 'responder', id: p.id, si: v }); c.remove(); };
      si.onclick = () => r(true); no.onclick = () => r(false);
      c.append(el('p', '', `Otro móvil (${p.equipo}) quiere entrar en ${mixLabel(p.mix)}`), no, si);
      document.body.append(c);
    }
  };
  XR.on('asignadas', () => { pintaPeticiones(); vistas.dev?.(); });
  XR.on('structure', pintaPeticiones);
  function openDispositivos() {
    const dlg = $('devDlg');
    const draw = () => {
      if (!dlg.open) return;
      dlg.innerHTML = '';
      const f = el('div', 'dbody');
      f.append(el('h2', '', `Dispositivos conectados (${S.dispositivos.length})`));
      const list = el('div', 'devlist');
      const ICON = { iPhone: '📱', Android: '📱', iPad: '▭', 'Tablet Android': '▭', Mac: '💻', Windows: '💻', Linux: '💻' };
      for (const d of S.dispositivos) {
        const it = el('div', 'dev' + (d.tecnico ? ' tec' : ''));
        it.append(el('span', 'ic', ICON[d.equipo] || '🌐'));
        const info = el('div');
        info.append(el('b', '', d.tecnico ? 'Técnico' : mixLabel(d.mix)),
          el('small', '', `${d.equipo} · ${d.ip} · conectado ${haceCuanto(d.desde)}${d.cid === XR.cid ? ' · este equipo' : ''}`));
        it.append(info);
        if (!d.tecnico) {
          const b = el('button', 'sm', 'Mensaje');
          b.type = 'button';
          b.onclick = () => { dlg.close(); openMensajes('cid:' + d.cid); };
          const der = el('div', 'devbt');
          if (d.h) der.append(selMezcla(d.h, d.mix));
          der.append(b);
          it.append(der);
        } else it.append(el('span'));
        list.append(it);
      }
      // Mezclas sin nadie conectado: útil antes de empezar.
      const vacias = S.cfg.mezclas.filter((m) => !S.dispositivos.some((d) => !d.tecnico && d.mix === m));
      f.append(list);
      // Bloqueo: cada móvil, solo su mezcla. Y las mezclas reservadas por móviles que ahora no están.
      const A = S.asignadas || { activo: false, lista: [] };
      const lb = el('label', 'devlock'), ch = el('input');
      ch.type = 'checkbox'; ch.checked = A.activo; ch.onchange = () => XR.post('api/asignar', { activo: ch.checked });
      const lt = el('span'); lt.append(el('b', '', 'Cada móvil, solo su mezcla'), el('small', '', A.activo ? 'Para entrar en una mezcla que ya tiene alguien hace falta tu permiso o el suyo.' : 'Ahora cualquier músico puede entrar en cualquier mezcla y moverla.'));
      lb.append(ch, lt);
      f.append(lb);
      const fuera = A.activo ? A.lista.filter((a) => !a.enLinea).sort((a, b) => a.mix - b.mix) : [];
      if (fuera.length) {
        f.append(el('h3', '', 'Asignadas a móviles que no están conectados'));
        const l2 = el('div', 'devlist');
        for (const a of fuera) {
          const it = el('div', 'dev'), info = el('div');
          info.append(el('b', '', mixLabel(a.mix)), el('small', '', `${a.equipo || 'Navegador'} · visto ${haceCuanto(a.visto)}`));
          const b = el('button', 'sm', 'Liberar'); b.type = 'button'; b.onclick = () => XR.post('api/asignar', { h: a.h, mix: 0 });
          it.append(el('span', 'ic', ICON[a.equipo] || '🌐'), info, b);
          l2.append(it);
        }
        f.append(l2, el('p', 'note', 'Se liberan solas a las 12 horas si otro músico las elige.'));
      }
      if (vacias.length) f.append(el('p', 'note', 'Sin nadie conectado: ' + vacias.map(mixLabel).join(', ') + '.'));
      f.append(closeBtn(dlg));
      dlg.append(f);
    };
    if (!dlg.open) dlg.showModal();
    vistas.dev = draw;
    draw();
  }

  // ---------------------------------------------------------------- Asistente de ganancia
  // Mide el pico de cada entrada mientras tocan y propone la ganancia para dejar el pico en el objetivo.
  const GAIN = { a: -12, b: 60 }; // rango del preamp de la XR18 (dB)
  const gainDb = (f) => GAIN.a + (GAIN.b - GAIN.a) * f;
  const gainF = (db) => (db - GAIN.a) / (GAIN.b - GAIN.a);
  // solo: número de canal (acceso directo desde la pestaña Entrada): solo ese canal, y empieza a medir.
  function openGanancia(solo = 0) {
    const dlg = $('gainDlg');
    const N = 16;
    let soloVer = solo;
    let picos = new Array(N).fill(-200), midiendo = false, desde = 0, objetivo = -12, timer = null;
    const marcados = new Set();
    const tocados = new Set(); // casillas que el técnico tocó a mano: no las reescribimos
    dlg.innerHTML = '';
    const f = el('div', 'dbody');
    const status = el('p', 'note');
    const go = el('button', 'primary', 'Empezar a medir');
    go.type = 'button';
    const target = el('div', 'seg sm');
    for (const [v, t] of [[-12, 'Pico −12 dB'], [-18, 'Pico −18 dB (más margen)']]) {
      const b = el('button', v === objetivo ? 'sel' : '', t);
      b.type = 'button';
      b.onclick = () => { objetivo = v; [...target.children].forEach((x) => x.classList.toggle('sel', x === b)); paint(); };
      target.append(b);
    }
    const table = el('div', 'gtab');
    const rows = [];
    for (let i = 0; i < N; i++) {
      const s = S.strips[i];
      const r = el('label', 'grow');
      const cb = el('input'); cb.type = 'checkbox';
      cb.onchange = () => { tocados.add(i); cb.checked ? marcados.add(i) : marcados.delete(i); };
      const bar = el('span', 'gbar'), fill = el('i'), pk = el('b');
      bar.append(fill, pk);
      const zone = el('u'); zone.style.left = (42 / 60) * 100 + '%'; zone.style.width = (12 / 60) * 100 + '%'; bar.append(zone);
      const c1 = el('span', 'gname', XR.stripName(s)), c2 = el('span', 'gval'), c3 = el('span', 'gval gcur'), c4 = el('span', 'gprop');
      r.append(cb, c1, bar, c2, c3, c4);
      table.append(r);
      rows.push({ cb, fill, pk, c2, c3, c4, r });
    }
    const verFilas = () => rows.forEach((R, i) => (R.r.style.display = soloVer && i !== soloVer - 1 ? 'none' : ''));
    verFilas();
    const head = el('div', 'grow ghead');
    head.append(el('span'), el('span', '', 'Canal'), el('span', 'gbarh', 'Nivel (pico)'), el('span', 'gval', 'Pico'), el('span', 'gval gcur', 'Ganancia'), el('span', 'gprop', 'Propuesta'));
    const apply = el('button', '', 'Aplicar a los marcados');
    apply.type = 'button';
    const propuesta = (i) => {
      const p = picos[i];
      if (p < -50) return null;
      const cur = gainDb(S.state[`/headamp/${pad2(i + 1)}/gain`] ?? 0.5);
      const nuevo = Math.round(Math.max(GAIN.a, Math.min(GAIN.b, cur + (objetivo - p))) * 2) / 2;
      return { cur, nuevo, delta: nuevo - cur };
    };
    function paint() {
      const now = Date.now();
      for (let i = 0; i < N; i++) {
        const R = rows[i];
        const live = S.meters[i] ?? -200;
        if (midiendo && live > picos[i]) picos[i] = live;
        const pos = (d) => clamp((d + 60) / 60) * 100 + '%';
        R.fill.style.width = pos(live);
        R.fill.className = live > -3 ? 'hot' : live > -12 ? 'warm' : '';
        R.pk.style.left = pos(picos[i]);
        R.pk.hidden = picos[i] < -60;
        const cur = gainDb(S.state[`/headamp/${pad2(i + 1)}/gain`] ?? 0.5);
        R.c2.textContent = picos[i] < -60 ? '—' : picos[i].toFixed(1);
        R.c2.classList.toggle('clip', picos[i] >= -1);
        R.c3.textContent = (cur > 0 ? '+' : '') + cur.toFixed(1);
        const pr = propuesta(i);
        R.c4.textContent = !pr ? (desde ? 'sin señal' : '') : Math.abs(pr.delta) < 1.5 ? 'bien ✓' : `${pr.nuevo > 0 ? '+' : ''}${pr.nuevo.toFixed(1)} (${pr.delta > 0 ? '+' : ''}${pr.delta.toFixed(1)})`;
        R.c4.className = 'gprop ' + (!pr ? 'muted' : Math.abs(pr.delta) < 1.5 ? 'ok' : pr.delta < 0 ? 'down' : 'up');
        // Por defecto se marca lo que tiene señal y se aleja más de 1.5 dB del objetivo (con un solo canal, solo ese).
        if (!tocados.has(i)) { const want = !!pr && Math.abs(pr.delta) >= 1.5 && (!soloVer || i === soloVer - 1); want ? marcados.add(i) : marcados.delete(i); }
        R.cb.checked = marcados.has(i);
        R.cb.disabled = !pr;
        R.r.classList.toggle('off', !pr && !!desde);
      }
      const seg = desde ? Math.round(((midiendo ? now : desde.fin) - desde.t) / 1000) : 0;
      const quien = soloVer ? XR.stripName(S.strips[soloVer - 1]) : '';
      status.textContent = midiendo ? (soloVer ? `Midiendo ${quien}… ${seg} s. Que cante o toque como en la parte más fuerte de una canción; pulsa Parar al terminar.` : `Midiendo… ${seg} s. Que cada músico toque/cante a su volumen más fuerte.`)
        : desde ? `Medido durante ${seg} s. Revisa la propuesta y pulsa Aplicar.` : soloVer ? `Pide que cante o toque fuerte por ${quien} y pulsa Empezar.` : 'Pide a todos que toquen o canten como en el momento más fuerte de una canción y pulsa Empezar.';
      apply.disabled = midiendo || !marcados.size;
    }
    go.onclick = () => {
      if (midiendo) { midiendo = false; desde.fin = Date.now(); go.textContent = 'Volver a medir'; }
      else { picos = new Array(N).fill(-200); tocados.clear(); midiendo = true; desde = { t: Date.now() }; go.textContent = 'Parar'; }
      paint();
    };
    apply.onclick = () => {
      let n = 0;
      for (const i of marcados) { const pr = propuesta(i); if (pr) { XR.send(`/headamp/${pad2(i + 1)}/gain`, gainF(pr.nuevo)); picos[i] += pr.delta; n++; } }
      tocados.clear();
      status.textContent = `Aplicado en ${n} canal${n === 1 ? '' : 'es'}. Puedes volver a medir para comprobar (y deshacerlo desde el Historial).`;
      setTimeout(paint, 300);
    };
    const close = el('button', '', 'Cerrar');
    close.type = 'button';
    close.onclick = () => dlg.close();
    const todos = el('button', '', 'Ver todos los canales');
    todos.type = 'button';
    todos.hidden = !solo;
    todos.onclick = () => { soloVer = 0; todos.hidden = true; titulo.textContent = 'Asistente de ganancia'; tocados.clear(); verFilas(); paint(); };
    const actions = rowOf(go, apply, todos, el('span', 'sp'), close);
    const titulo = el('h2', '', solo ? `Asistente de ganancia · ${XR.stripName(S.strips[solo - 1])}` : 'Asistente de ganancia');
    f.append(titulo, status, target, head, table, actions,
      el('p', 'note', 'Ojo: las mezclas de monitores toman la señal después de la ganancia; al cambiarla también cambian los monitores. Mejor hacerlo en la prueba de sonido, antes de ajustar los monitores.'));
    dlg.append(f);
    dlg.showModal();
    if (solo) go.onclick(); // acceso directo: empieza a medir ya
    paint();
    clearInterval(gainTimer);
    timer = gainTimer = setInterval(() => { if (!dlg.open) { clearInterval(timer); return; } paint(); }, 100);
  }
  let gainTimer = null;

  // ---------------------------------------------------------------- Historial y deshacer
  function nombreDe(base) {
    let m;
    if ((m = base.match(/^\/headamp\/(\d\d)$/))) base = '/ch/' + m[1];
    const s = S.strips.find((x) => x.base === base);
    if (s) return XR.stripName(s);
    if ((m = base.match(/^\/bus\/(\d)$/))) return XR.busName(Number(m[1]));
    if ((m = base.match(/^\/fxsend\/(\d)$/))) return fxName(Number(m[1]));
    if ((m = base.match(/^\/dca\/(\d)$/))) return dcaName(Number(m[1]));
    if (base === '/lr') return 'Main LR';
    return base;
  }
  // Traduce una dirección OSC a algo legible: [qué, formato del valor]
  function describir(addr) {
    let m;
    const db = (v) => XR.fmtDb(v) + ' dB';
    const onoff = (v) => (v ? 'encendido' : 'apagado');
    if ((m = addr.match(/^(\/.+?)\/mix\/(\d\d)\/level$/))) {
      const n = Number(m[2]);
      return [`${nombreDe(m[1])} → ${n <= 6 ? 'mezcla ' + XR.busName(n) : 'FX ' + fxName(n - 6)}`, db];
    }
    if ((m = addr.match(/^(\/.+?)\/mix\/(\d\d)\/pan$/))) return [`${nombreDe(m[1])}: panorama en ${XR.busName(Number(m[2]))}`, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L' : 'R') + Math.round(Math.abs(v - 0.5) * 200))];
    if ((m = addr.match(/^\/bus\/(\d)\/mix\/fader$/))) return [`Mezcla ${XR.busName(Number(m[1]))}: volumen general`, db];
    if ((m = addr.match(/^(\/.+?)\/mix\/fader$/))) return [`${nombreDe(m[1])}: fader`, db];
    if ((m = addr.match(/^(\/.+?)\/mix\/on$/))) return [`${nombreDe(m[1])}: mute`, (v) => (v === 0 ? 'MUTE' : 'sonando')];
    if ((m = addr.match(/^(\/.+?)\/mix\/pan$/))) return [`${nombreDe(m[1])}: panorama`, (v) => (Math.abs(v - 0.5) < 0.01 ? 'C' : (v < 0.5 ? 'L' : 'R') + Math.round(Math.abs(v - 0.5) * 200))];
    if ((m = addr.match(/^(\/.+?)\/mix\/lr$/))) return [`${nombreDe(m[1])}: envío a Main LR`, onoff];
    if ((m = addr.match(/^\/config\/chlink\/(\d+)-(\d+)$/))) return [`Canales ${m[1]} y ${m[2]}: enlace estéreo`, onoff];
    if ((m = addr.match(/^(\/.+?)\/preamp\/rtntrim$/))) return [`${nombreDe(m[1])}: ajuste de USB`, (v) => dbf(v * 36 - 18)];
    if ((m = addr.match(/^(\/.+?)\/preamp\/rtnsw$/))) return [`${nombreDe(m[1])}: retorno USB`, onoff];
    if ((m = addr.match(/^(\/.+?)\/config\/name$/))) return [`${nombreDe(m[1])}: nombre`, (v) => `«${v}»`];
    if ((m = addr.match(/^(\/.+?)\/config\/color$/))) return [`${nombreDe(m[1])}: color`, (v) => String(v)];
    if ((m = addr.match(/^\/headamp\/(\d\d)\/gain$/))) return [`${nombreDe('/ch/' + m[1])}: ganancia`, (v) => dbf(gainDb(v))];
    if ((m = addr.match(/^\/headamp\/(\d\d)\/phantom$/))) return [`${nombreDe('/ch/' + m[1])}: 48V`, onoff];
    if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/g$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} ganancia`, (v) => dbf(v * 30 - 15)];
    if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/f$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} frecuencia`, (v) => hz(20 * Math.pow(1000, v))];
    if ((m = addr.match(/^(\/.+?)\/eq\/(\d)\/(\w+)$/))) return [`${nombreDe(m[1])}: EQ banda ${m[2]} ${m[3]}`, (v) => (+v).toFixed(2)];
    if ((m = addr.match(/^(\/.+?)\/(eq|gate|dyn)\/on$/))) return [`${nombreDe(m[1])}: ${{ eq: 'EQ', gate: 'gate', dyn: 'compresor' }[m[2]]}`, onoff];
    if ((m = addr.match(/^(\/.+?)\/(gate|dyn|preamp)\/(\w+)$/))) return [`${nombreDe(m[1])}: ${{ gate: 'gate', dyn: 'compresor', preamp: 'preamp' }[m[2]]} ${m[3]}`, (v) => (+v).toFixed(2)];
    if ((m = addr.match(/^(\/.+?)\/grp\/(dca|mute)$/))) return [`${nombreDe(m[1])}: ${m[2] === 'dca' ? 'DCA' : 'grupos de mute'}`, (v) => [1, 2, 3, 4].filter((g) => v & (1 << (g - 1))).join(', ') || 'ninguno'];
    if ((m = addr.match(/^\/config\/mute\/(\d)$/))) return [`Grupo de mute ${muteName(Number(m[1]))}`, (v) => (v ? 'MUTE' : 'sonando')];
    if ((m = addr.match(/^\/fx\/(\d)\/type$/))) return [`${fxName(Number(m[1]))}: tipo de efecto`, (v) => XREfectos.nombre(v)];
    if ((m = addr.match(/^\/fx\/(\d)\/par\/(\d\d)$/))) {
      const p = XREfectos.TIPOS[S.state[`/fx/${m[1]}/type`]]?.p[Number(m[2]) - 1];
      return [`${fxName(Number(m[1]))}: ${p ? p[0] : 'parámetro ' + Number(m[2])}`, (v) => (p ? XREfectos.texto(p, v) : String(+(+v).toFixed(3)))];
    }
    if ((m = addr.match(/^(\/.+?)\/geq\/(.+)$/))) return [`${nombreDe(m[1])}: EQ gráfica ${m[2]} Hz`, (v) => dbf(v * 30 - 15)];
    if ((m = addr.match(/^(\/.+?)\/eq\/mode$/))) return [`${nombreDe(m[1])}: tipo de EQ`, (v) => ['paramétrica', 'gráfica', 'TrueEQ'][v] ?? String(v)];
    if ((m = addr.match(/^(\/.+?)\/insert\/on$/))) return [`${nombreDe(m[1])}: inserción de efecto`, onoff];
    if ((m = addr.match(/^(\/.+?)\/insert\/sel$/))) return [`${nombreDe(m[1])}: efecto insertado`, (v) => String(v)];
    if ((m = addr.match(/^(\/.+?)\/dyn\/filter\/(\w+)$/))) return [`${nombreDe(m[1])}: compresor, filtro ${m[2]}`, (v) => (+v).toFixed(2)];
    if ((m = addr.match(/^\/routing\/p16\/(\d\d)\/src$/))) return [`Ultranet ${Number(m[1])}: fuente`, (v) => fuenteUn(v)];
    if ((m = addr.match(/^\/routing\/p16\/(\d\d)\/pos$/))) return [`Ultranet ${Number(m[1])}: punto`, (v) => XRUltranet.PUNTOS[v] ?? String(v)];
    return [addr, (v) => String(typeof v === 'number' ? +v.toFixed(3) : v)];
  }
  const quienTxt = (q) => (q.tipo === 'tecnico' ? `Técnico (${q.equipo})` : q.tipo === 'musico' ? `${mixLabel(q.mix)} (${q.equipo})` : 'Desconocido');

  function openHistorial() {
    const dlg = $('histDlg');
    let filtro = 'todo';
    const draw = () => {
      if (!dlg.open) return;
      const scroll = dlg.querySelector('.histlist')?.scrollTop || 0;
      dlg.innerHTML = '';
      const f = el('div', 'dbody');
      f.append(el('h2', '', 'Historial de cambios'));
      const seg = el('div', 'seg sm');
      for (const [k, t] of [['todo', 'Todo'], ['musico', 'Músicos'], ['tecnico', 'Técnico']]) {
        const b = el('button', k === filtro ? 'sel' : '', t);
        b.type = 'button';
        b.onclick = () => { filtro = k; draw(); };
        seg.append(b);
      }
      const list = el('div', 'histlist');
      const items = S.historial.filter((h) => filtro === 'todo' || h.quien?.tipo === filtro);
      if (!items.length) list.append(el('p', 'note', 'Todavía no hay cambios.'));
      for (const h of items) {
        const it = el('div', 'hist' + (h.deshecho ? ' undone' : '') + (h.evento ? ' ev' : ''));
        const info = el('div');
        if (h.evento) info.append(el('b', '', h.evento));
        else {
          const [que, fmt] = describir(h.addr);
          info.append(el('b', '', que), el('span', 'cambio', `${h.antes === undefined ? '?' : fmt(h.antes)} → ${fmt(h.despues)}`));
        }
        info.append(el('small', '', `${hora(h.t)} · ${quienTxt(h.quien || {})}${h.deshace ? ' · deshacer' : ''}${h.deshecho ? ' · deshecho' : ''}`));
        it.append(info);
        if (h.addr && !h.deshecho && h.antes !== undefined) {
          const b = el('button', 'sm', 'Deshacer');
          b.type = 'button';
          b.onclick = async () => { b.disabled = true; await XR.post('api/historial', { id: h.id }); };
          it.append(b);
        } else it.append(el('span'));
        list.append(it);
      }
      f.append(seg, list, el('p', 'note', 'Se guardan los últimos cambios mientras el servidor está en marcha. Un arrastre de fader cuenta como un solo cambio. Para volver atrás una escena entera, usa la copia "Antes de cargar…" en Escenas.'), closeBtn(dlg));
      dlg.append(f);
      dlg.querySelector('.histlist').scrollTop = scroll;
    };
    if (!dlg.open) dlg.showModal();
    fetch('api/historial', { headers: { 'X-Pin': XR.getPin() } }).then((r) => r.json()).then((h) => { S.historial = h; draw(); }).catch(() => draw());
    vistas.hist = draw;
    draw();
  }

  // ---------------------------------------------------------------- Editor de grupos
  $('btnGroups').onclick = () => {
    const dlg = $('grpDlg');
    let grupos = S.grupos.map((g) => ({ nombre: g.nombre, ids: [...g.ids] }));
    const mutes = [...S.muteNombres];
    const draw = () => {
      dlg.innerHTML = '';
      const f = el('form');
      f.onsubmit = (e) => e.preventDefault();
      const names = el('div', 'gnames');
      grupos.forEach((g, i) => {
        const r = el('div', 'r');
        const inp = el('input');
        inp.type = 'text'; inp.value = g.nombre; inp.maxLength = 24;
        inp.oninput = () => (g.nombre = inp.value);
        const del = el('button', '', 'Quitar');
        del.type = 'button';
        del.onclick = () => { grupos.splice(i, 1); draw(); };
        r.append(inp, del);
        names.append(r);
      });
      const add = el('button', '', '+ Añadir grupo');
      add.type = 'button';
      add.onclick = () => { grupos.push({ nombre: 'Grupo ' + (grupos.length + 1), ids: [] }); draw(); };
      const list = el('div', 'glist');
      for (const s of S.strips) {
        const r = el('label', 'r');
        const sel = el('select');
        sel.append(new Option('— Otros —', '-1'));
        grupos.forEach((g, i) => sel.append(new Option(g.nombre, String(i))));
        sel.value = String(grupos.findIndex((g) => g.ids.includes(s.id)));
        sel.onchange = () => {
          grupos.forEach((g) => (g.ids = g.ids.filter((x) => x !== s.id)));
          const gi = Number(sel.value);
          if (gi >= 0) grupos[gi].ids.push(s.id);
        };
        r.append(el('span', '', XR.stripName(s)), sel);
        list.append(r);
      }
      const save = el('button', 'primary', 'Guardar');
      save.onclick = async () => {
        const order = S.strips.map((s) => s.id);
        grupos.forEach((g) => g.ids.sort((a, b) => order.indexOf(a) - order.indexOf(b)));
        await XR.post('api/grupos', { grupos });
        await XR.post('api/mutenombres', { nombres: mutes });
        dlg.close();
      };
      const cancel = el('button', '', 'Cancelar');
      cancel.type = 'button';
      cancel.onclick = () => dlg.close();
      const mg = el('div', 'gnames');
      mutes.forEach((n, i) => {
        const r = el('div', 'r');
        const inp = el('input');
        inp.type = 'text'; inp.value = n; inp.maxLength = 16; inp.placeholder = `Grupo de mute ${i + 1}`;
        inp.oninput = () => (mutes[i] = inp.value);
        r.append(el('span', 'mgn', String(i + 1)), inp);
        mg.append(r);
      });
      f.append(el('h2', '', 'Grupos de canales'), el('p', 'note', 'Los grupos se ven en el modo técnico y en las pantallas de los músicos. Cada grupo se puede plegar tocando su nombre.'),
        names, rowOf(add), list,
        el('h2', '', 'Nombres de los grupos de mute'), el('p', 'note', 'Los 4 grupos de mute de la consola (botones "Mute" arriba). Qué canales van en cada uno se elige en el editor de canal → Asignar.'), mg,
        rowOf(cancel, save));
      f.lastChild.classList.add('end');
      dlg.append(f);
    };
    draw();
    dlg.showModal();
  };

  // ---------------------------------------------------------------- Arranque
  XR.on('structure', render);
  XR.on('status', () => { if (S.cfg) $('subtitle').textContent = S.mixerName || 'XR18'; });
  // Con el PIN de esta pestaña se entra antes de conectar, para recibir desde el principio los datos del técnico.
  if (XR.getPin()) XR.login(XR.getPin()).then((ok) => { authed = ok; if (!ok) XR.setPin(''); XR.connect(true); });
  else XR.connect(true);
}
