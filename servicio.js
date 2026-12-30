'use strict';
// Supervisor del servidor: lo usan el servicio de Windows (tarea programada que arranca con el equipo) y la app de Mac.
//   node servicio.js --datos "C:\ProgramData\XR18Web"
// - Guarda config.json, datos.json, escenas y el registro en la carpeta de datos (no en la de la app).
// - Si el servidor se cae, lo vuelve a lanzar (esperando cada vez un poco más, hasta 30 s).
// - Si tras una actualización el servidor no consigue arrancar 3 veces seguidas, vuelve a la versión anterior.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const upd = require('./actualizar');

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const DATOS = path.resolve(arg('--datos') || process.env.XR_DIR_DATOS || path.join(__dirname, 'datos-servicio'));
const RESPALDO = path.join(DATOS, 'version-anterior');
const REG = path.join(DATOS, 'registro');
fs.mkdirSync(path.join(DATOS, 'escenas'), { recursive: true });
fs.mkdirSync(REG, { recursive: true });

// ---- Registro en archivo, con rotación (servidor.log + servidor.1.log, 2 MB cada uno).
const LOG = path.join(REG, 'servidor.log');
const MAX = 2 * 1024 * 1024;
let tam = 0;
try { tam = fs.statSync(LOG).size; } catch { /* nuevo */ }
function escribir(linea) {
  const txt = `${new Date().toLocaleString('sv-SE')}  ${linea}\n`;
  if (tam + txt.length > MAX) {
    try { fs.renameSync(LOG, path.join(REG, 'servidor.1.log')); } catch { /* sin log previo */ }
    tam = 0;
  }
  try { fs.appendFileSync(LOG, txt); tam += Buffer.byteLength(txt); } catch { /* disco lleno o sin permiso: seguimos igual */ }
  if (process.stdout.isTTY) process.stdout.write(txt);
}

const CONFIG = path.join(DATOS, 'config.json');
if (!fs.existsSync(CONFIG)) {
  fs.copyFileSync(path.join(__dirname, 'config.ejemplo.json'), CONFIG);
  escribir(`Creado ${CONFIG} a partir de config.ejemplo.json.`);
}

const env = {
  ...process.env,
  XR_CONFIG: CONFIG, XR_DATOS: path.join(DATOS, 'datos.json'), XR_ESCENAS: path.join(DATOS, 'escenas'),
  XR_DIR_DATOS: DATOS, XR_SUPERVISADO: '1',
};

let hijo = null, parando = false, fallos = 0, confirmar = null;

function lanzar() {
  const t0 = Date.now();
  escribir(`Arrancando el servidor (versión ${leerVersion()}, Node ${process.version}).`);
  // El canal "ipc" hace que el servidor se cierre solo si este supervisor muere (Windows no cierra los hijos).
  hijo = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: DATOS, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  readline.createInterface({ input: hijo.stdout }).on('line', (l) => l.trim() && escribir(l));
  readline.createInterface({ input: hijo.stderr }).on('line', (l) => l.trim() && escribir('ERROR ' + l));
  // Si una versión recién actualizada aguanta un minuto, se da por buena.
  confirmar = setTimeout(() => {
    const m = upd.estadoRespaldo(RESPALDO);
    if (m?.estado === 'pendiente') { upd.marcarRespaldo(RESPALDO, 'confirmada'); escribir(`Actualización a ${m.a} confirmada.`); }
  }, 60000);
  hijo.on('exit', (code, signal) => {
    clearTimeout(confirmar);
    hijo = null;
    const vivio = Date.now() - t0;
    if (parando) return;
    if (code === 0) { // reinicio pedido (actualización o botón "Reiniciar")
      escribir('Reinicio solicitado.');
      fallos = 0;
      return setTimeout(lanzar, 300);
    }
    escribir(`El servidor se detuvo (código ${code ?? '-'}${signal ? ', señal ' + signal : ''}) tras ${Math.round(vivio / 1000)} s.`);
    fallos = vivio < 20000 ? fallos + 1 : 1;
    if (fallos >= 3 && upd.estadoRespaldo(RESPALDO)?.estado === 'pendiente') {
      try {
        const v = upd.revertir(RESPALDO);
        escribir(`La versión nueva no arranca: se ha vuelto a la versión ${v}.`);
        fallos = 0;
      } catch (e) { escribir('No se pudo volver a la versión anterior: ' + e.message); }
    }
    const espera = Math.min(30000, 1000 * 2 ** Math.min(fallos, 5));
    setTimeout(lanzar, espera);
  });
}

function leerVersion() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version; } catch { return '?'; }
}

function parar() {
  if (parando) return;
  parando = true;
  escribir('Servicio detenido.');
  if (hijo) { hijo.kill(); setTimeout(() => process.exit(0), 3000).unref(); hijo.once('exit', () => process.exit(0)); }
  else process.exit(0);
}
process.on('SIGINT', parar);
process.on('SIGTERM', parar);
process.on('SIGBREAK', parar);
// La app de Mac deja abierta la entrada: si se cierra de golpe, este proceso también termina.
if (process.env.XR_PADRE === '1') { process.stdin.on('end', parar).on('close', parar).on('error', parar); process.stdin.resume(); }

escribir(`Servicio iniciado. Datos en ${DATOS}`);
lanzar();
