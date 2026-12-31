'use strict';
// Chrome sin ventana, manejado por su protocolo de depuración. Sin dependencias (necesita Node.js 22 o posterior).
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { espera, hasta, PIN } = require('./entorno');
const SITIOS = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA'].map((v) => process.env[v] && path.join(process.env[v], 'Google/Chrome/Application/chrome.exe')),
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const CHROME = SITIOS.find((f) => f && fs.existsSync(f)) || null;
const disponible = !!CHROME && typeof WebSocket === 'function';

async function abrir(url, { ancho = 1400, alto = 900, idioma = 'es', antes = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xr18-chrome-'));
  const ch = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], { stdio: 'ignore' });
  const f = path.join(dir, 'DevToolsActivePort');
  const puerto = await hasta(() => { try { return fs.readFileSync(f, 'utf8').split('\n')[0]; } catch { return null; } }, 30000);
  const t = await hasta(async () => { try { return (await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json()).find((x) => x.type === 'page'); } catch { return null; } });
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, mal) => { ws.onopen = ok; ws.onerror = mal; });
  let id = 0; const pend = new Map(), errores = [];
  const cmd = (method, params = {}) => new Promise((ok) => { pend.set(++id, ok); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errores.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Page.javascriptDialogOpening') { errores.push('Ventana del navegador: ' + m.params.message); cmd('Page.handleJavaScriptDialog', { accept: false }); }
    pend.get(m.id)?.(m); pend.delete(m.id);
  };
  const ev = async (x) => { const r = (await cmd('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await cmd('Runtime.enable'); await cmd('Page.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: ancho, height: alto, deviceScaleFactor: 1, mobile: ancho < 800 });
  await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('idioma','${idioma}');sessionStorage.setItem('xr-pin','${PIN}');${antes}` });
  const ir = async (ruta, listo = "typeof XR!=='undefined'&&Object.keys(XR.S.state||{}).length>2200") => { await cmd('Page.navigate', { url: url + ruta }); if (!await hasta(() => ev(listo).catch(() => false), 15000)) throw new Error('No cargó ' + ruta); await espera(300); };
  // Pulsa el último elemento visible que encaja con el selector y contiene el texto.
  const clic = async (sel, txt = '') => { if (!await ev(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(b=>b.offsetParent&&b.textContent.includes(${JSON.stringify(txt)})).at(-1);b?.click();return !!b})()`)) throw new Error(`No está ${sel} «${txt}»`); await espera(120); };
  const caja = (x) => ev(`(()=>{const e=${x};e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const raton = (type, x, y, clickCount = 1) => cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
  const doble = async (p, dedo = false) => { // con un temblor de 2 px, como un dedo de verdad
    for (let i = 1; i <= 2; i++) {
      if (dedo) {
        await cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
        await cmd('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + 1, y: p.y + 1 }] });
        await cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else { await raton('mousePressed', p.x, p.y, i); await raton('mouseMoved', p.x + 2, p.y); await raton('mouseReleased', p.x + 2, p.y, i); }
    }
    await espera(150);
  };
  const cerrar = async () => { ws.close(); ch.kill(); await hasta(() => ch.exitCode !== null || ch.signalCode !== null, 4000, 50); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows tarda en soltar los archivos */ } };
  return { cmd, ev, ir, clic, caja, raton, doble, errores, cerrar };
}
module.exports = { abrir, disponible };
