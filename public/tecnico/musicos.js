// Mensajes a los músicos y dispositivos conectados.
import { ui, vistas } from './estado.js';
import { closeBtn } from './controles.js';
import { haceCuanto, hora, mixLabel } from './textos.js';

const { S, el, $ } = XR;

XR.on('mensajes', () => vistas.msg?.());
XR.on('dispositivos', () => { vistas.msg?.(); vistas.dev?.(); });

// ---------------------------------------------------------------- Mensajes a los músicos
const PRESETS = ['Siguiente canción', 'Revisa tu volumen', '¿Me oyes bien?', 'Pausa de 5 minutos', 'Empezamos en 2 minutos', 'Afinad, por favor', 'Última canción'];
let msgDestino = 'todos';
export function openMensajes(destino) {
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
  const lista = (ui.dentro && S.asignadas?.peticiones) || [];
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
export function openDispositivos() {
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
