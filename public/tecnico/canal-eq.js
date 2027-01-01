// Pestaña «EQ» de la ficha de canal: curva, bandas, EQ 1 / EQ 2 y resonancias detectadas.
import { ui } from './estado.js';
import { choice, dbf, hz, param, rowOf, toggle } from './controles.js';
import { BAND_COLORS, bindEqCanvas, drawEq, EQ } from './graficas.js';

const { S, el, $ } = XR;

export function pestanaEq(s, body) {
  const b = s.base;
  const ch = Number(s.id.slice(2));
  const cv = el('canvas', 'graph eq');
  const rtaBtn = el('button', 'tg' + (ui.analizador ? ' on' : ''), 'Analizador');
  rtaBtn.type = 'button';
  rtaBtn.onclick = () => { ui.analizador = !ui.analizador; localStorage.setItem('rta', ui.analizador ? '1' : '0'); rtaBtn.classList.toggle('on', ui.analizador); askRta(); };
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
    const list = an && ui.analizador ? an.resonancias : [];
    const key = JSON.stringify(list) + S.deshacer[ch] + ui.analizador + S.acoples.activo;
    if (key === lastRes) return;
    lastRes = key;
    resBox.innerHTML = '';
    resBox.append(el('span', 'reslabel', 'Resonancias'));
    if (S.acoples.activo) resBox.append(el('span', 'note', 'El detector de acoples está usando el analizador. Detenlo para ver el espectro de los canales.'));
    else if (!ui.analizador) resBox.append(el('span', 'note', 'Activa el analizador para detectarlas.'));
    else if (!list.length) resBox.append(el('span', 'note', an ? 'Ninguna marcada ahora mismo.' : 'Esperando datos del analizador…'));
    if (S.deshacer[ch]) { // delante: así no queda fuera de la vista si hay muchas
      const u = el('button', 'tg', 'Deshacer');
      u.type = 'button';
      u.onclick = () => XR.post('api/deshacer', { canal: ch });
      resBox.append(u);
    }
    for (const r of list) {
      const bt = el('button', 'reschip');
      bt.type = 'button';
      bt.innerHTML = `<b>${hz(r.f)}</b> +${r.exceso} dB <span>Cortar ${r.ganancia} dB</span>`;
      bt.onclick = () => XR.post('api/cortar', { canal: ch, f: r.f, ganancia: r.ganancia, q: r.q });
      resBox.append(bt);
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
  ui.repinta = () => { drawEq(cv, b); paintRes(); paintSlots(); };
  const askRta = () => { if (ui.analizador && $('chDlg').open) XR.post('api/rta', { canal: ch }); };
  askRta();
  ui.pideTimer = setInterval(askRta, 4000);
}
