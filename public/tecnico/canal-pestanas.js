// Pestañas sencillas de la ficha de canal: Entrada, Gate, Compresor y Asignar.
import { ui } from './estado.js';
import { box, choice, dbf, hz, lin, logm, ms, param, rowOf, toggle } from './controles.js';
import { dcaName, nombreMute } from './textos.js';
import { drawTransfer, HPF } from './graficas.js';
import { ajusteUsb, bits, botonEstereo, botonMain, botonUsb, dynBox, medidorGr, opsInsercion, pedirReduccion } from './piezas.js';
import { openFx } from './efectos.js';
import { openGanancia } from './ganancia.js';

const { S, el, clamp } = XR;

export function pestanaEntrada(s, body) {
  const b = s.base, num = s.id.slice(2);
  // Medidor grande para ajustar la ganancia mirando el nivel.
  const mt = el('div', 'inmeter');
  const bar = el('div', 'imbar'), fill = el('i'), pk = el('b'), val = el('output');
  bar.append(fill, pk);
  for (const d of [-48, -36, -24, -18, -12, -6]) { const t = el('span', 'tick', String(d)); t.style.left = ((d + 60) / 60) * 100 + '%'; bar.append(t); }
  const zone = el('u'); zone.style.left = (42 / 60) * 100 + '%'; zone.style.width = (12 / 60) * 100 + '%'; bar.append(zone);
  mt.append(el('span', 'imlbl', 'Nivel'), bar, val);
  let peak = -90, peakT = 0;
  ui.repinta = () => {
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
}

export function pestanaGate(s, body) {
  const b = s.base, num = s.id.slice(2);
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
  ui.repinta = () => { drawTransfer(cv, 'gate', b, s.meter); gr.pinta(); };
  pedirReduccion();
}

export function pestanaCompresor(s, body) {
  const b = s.base, num = s.id.slice(2);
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
  ui.repinta = () => { drawTransfer(cv, 'dyn', b, s.meter); gr.pinta(); };
  pedirReduccion();
}

export function pestanaAsignar(s, body) {
  const b = s.base;
  body.append(
    bits(b + '/grp/dca', 'DCA', dcaName),
    bits(b + '/grp/mute', 'Grupos de mute', nombreMute),
    botonMain(b),
    el('p', 'note', 'Un canal puede estar en varios DCA y grupos de mute a la vez. Los botones de mute están arriba, junto a las páginas; toca «Mute» junto a ellos para poner nombre a cada grupo y elegir sus canales (también desde aquí). Tocando el nombre de un DCA eliges sus canales.'),
  );
}
