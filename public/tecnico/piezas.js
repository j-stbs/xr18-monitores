// Piezas que comparten las fichas de canal y de salida.
import { ui } from './estado.js';
import { box, choice, dbf, hz, lin, logm, ms, param, rowOf, siResponde, toggle } from './controles.js';
import { RATIOS } from './graficas.js';

const { S, el, $, pad2, clamp } = XR;
const { preguntar } = XRDialogo;

export function colorPicker(base) {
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
export function nameInput(base, fallback) {
  const inp = el('input');
  inp.type = 'text'; inp.maxLength = 16; inp.value = S.state[base + '/config/name'] || ''; inp.placeholder = fallback;
  inp.title = 'Nombre (máx. 12 caracteres). Se guarda en la consola.';
  inp.onchange = () => XR.send(base + '/config/name', inp.value.trim());
  inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
  return inp;
}
// Salida al Main L/R: apagada, el canal no se oye en la sala aunque su fader esté arriba.
export function botonMain(b) {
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
export function botonEstereo(c) {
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
export function botonUsb(s) {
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
export const ajusteUsb = (b) => siResponde(param('Ajuste USB', b + '/preamp/rtntrim', lin(-18, 18), dbf, 0.5), b + '/preamp/rtntrim');
// Máscaras de bits de la consola: bit 0 = DCA/grupo 1 ... bit 3 = DCA/grupo 4.
export function bits(addr, label, names) {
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
export const opsInsercion = () => ['Ninguno', ...[1, 2, 3, 4].flatMap((f) => ['A', 'B'].map((l) => `FX ${f}${l} · ${XREfectos.nombre(S.state[`/fx/${f}/type`])}`))];
// Reducción de ganancia en vivo: i = índice en /meters/6 (gates 0-15, compresores 16-31).
export function medidorGr(i, tope) {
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
export function pedirReduccion() {
  const pedir = () => { if ($('chDlg').open) XR.post('api/reduccion', {}); };
  XR.post('api/reduccion', {});
  ui.pideTimer = setInterval(pedir, 4000);
}

// ---------------------------------------------------------------- Compresor (canales y salidas)
const DYN_FILTROS = ['LC6', 'LC12', 'HC6', 'HC12', '1.0', '2.0', '3.0', '5.0', '10.0'];
const claveNombres = () => ['Propia',
  ...Array.from({ length: 16 }, (_, i) => `Canal ${i + 1}${S.state[`/ch/${pad2(i + 1)}/config/name`] ? ' · ' + S.state[`/ch/${pad2(i + 1)}/config/name`] : ''}`),
  ...[1, 2, 3, 4, 5, 6].map((n) => `Bus ${n} · ${XR.busName(n)}`)];
export function dynBox(b) {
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
export function geqBox(addrs, etiquetas) {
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
export const geqEtiqueta = (f) => f.replace('k', 'k').replace('31.5', '31');
