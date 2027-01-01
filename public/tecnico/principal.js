// Modo técnico: control completo de la consola (protegido por PIN). Este módulo carga los demás y arranca.
// Cada pantalla tiene el suyo en esta carpeta; lo que comparten está en estado.js, controles.js, textos.js, graficas.js y piezas.js.
import { ui } from './estado.js';
import { render } from './mesa.js';
import './ficha.js';
import './acoples.js';
import './escenas.js';
import './grupos.js';
import './herramientas.js';

const { S, $ } = XR;

XR.on('structure', render);
XR.on('status', () => { if (S.cfg) $('subtitle').textContent = S.mixerName || 'XR18'; });
// Con el PIN de esta pestaña se entra antes de conectar, para recibir desde el principio los datos del técnico.
if (XR.getPin()) XR.login(XR.getPin()).then((ok) => { ui.dentro = ok; if (!ok) XR.setPin(''); XR.connect(true); });
else XR.connect(true);
