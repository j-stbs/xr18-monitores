// El diálogo de las fichas (canal, salida o efecto): teclas ← →, repintado y cierre.
import { ui } from './estado.js';
import { stepChannel } from './canal.js';
import { stepSalida } from './salidas.js';
import { openFx } from './efectos.js';

const { S, $ } = XR;

document.addEventListener('keydown', (e) => {
  if (!$('chDlg').open || e.target.closest('input, select, textarea')) return;
  const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
  if (!d) return;
  e.preventDefault();
  if (ui.canal) stepChannel(d); else if (ui.salida) stepSalida(d); else if (ui.efecto) openFx(((ui.efecto - 1 + d + 4) % 4) + 1);
});

$('chDlg').addEventListener('close', () => {
  ui.canal = null; ui.salida = null; ui.efecto = null; ui.reabrir = null; clearInterval(ui.fxTimer);
  ui.repinta = null; ui.pintaAsistente = null; ui.pintaBarra = null; clearInterval(ui.pideTimer); S.rta = [];
  XR.soltar('ficha');
});
setInterval(() => { if (!$('chDlg').open) return; ui.repinta?.(); ui.pintaBarra?.(); }, 100);
