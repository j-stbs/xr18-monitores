// Pestaña «Asistente» de la ficha de canal: escucha unos segundos y propone un punto de partida.
import { ui } from './estado.js';
import { rowOf } from './controles.js';
import { BAND_COLORS, drawEq } from './graficas.js';
import { openGanancia } from './ganancia.js';

const { S, el, $, pad2, clamp } = XR;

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
XR.on('asistente', () => ui.pintaAsistente?.());
XR.on('deshacer', () => ui.pintaAsistente?.());

export function pestanaAsistente(s, body) {
  const b = s.base, ch = Number(s.id.slice(2));
  const esVoz = () => ['voz', 'coros', 'habla'].includes(perfil.value);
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
      bt.onclick = () => { asisEq[ch] = n; paintEqSeg(); ui.repinta?.(); };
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
  ui.pintaAsistente = () => {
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
    cuenta = 3; ui.pintaAsistente();
    const paso = () => {
      cuenta--;
      if (cuenta > 0) { ui.pintaAsistente(); setTimeout(paso, 1000); return; }
      XR.post('api/asistente', { canal: ch, perfil: perfil.value, segundos: Number(dur.value) });
      ui.pintaAsistente();
    };
    setTimeout(paso, 1000);
  };
  perfil.addEventListener('change', () => ui.pintaAsistente());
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
  ui.repinta = () => { drawEq(cv, b, { propuesta: propuesta(), sinPuntos: true, canal: ch }); enVivo(); };
  const askRta = () => { if ($('chDlg').open) XR.post('api/rta', { canal: ch }); };
  askRta();
  ui.pideTimer = setInterval(askRta, 4000);
  ui.pintaAsistente();
}
