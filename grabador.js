'use strict';
// Grabar por USB en el Mac: compila y maneja herramientas/grabador-usb.swift. Lo usan el servidor (botón «Grabar») y
// herramientas/grabar-usb.js (npm run grabar).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const FUENTE = path.join(__dirname, 'herramientas', 'grabador-usb.swift');
const BASE = process.env.XR_GRABACIONES || path.join(process.env.XR_DIR_DATOS || __dirname, 'grabaciones');
const DISPOSITIVO = process.env.XR_AUDIO || 'XR18';
const pad2 = (n) => String(n).padStart(2, '0');
const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const CONSEJOS = {
  permiso: 'En ese Mac: Ajustes del sistema → Privacidad y seguridad → Micrófono, activa «Monitores XR18» (o la app desde la que se lanza, como Terminal), ciérrala del todo y vuelve a abrirla. Desde la terminal de un editor puede no funcionar: usa Terminal.',
  dispositivo: 'Comprueba el cable USB y que la consola esté encendida (Configuración de Audio MIDI tiene que mostrar «X18/XR18»).',
  canales: 'La interfaz USB de la consola parece estar en modo 2×2. En los ajustes de X AIR Edit, ponla en 18×18.',
};

let compilando = null;
function compilar(avisar = () => {}) {
  if (process.env.XR_GRABADOR && fs.existsSync(process.env.XR_GRABADOR)) { fs.mkdirSync(BASE, { recursive: true }); return Promise.resolve(process.env.XR_GRABADOR); } // la app de Mac lo trae compilado
  const bin = path.join(BASE, '.grabador');
  fs.mkdirSync(BASE, { recursive: true });
  if (fs.existsSync(bin) && fs.statSync(bin).mtimeMs > fs.statSync(FUENTE).mtimeMs) return Promise.resolve(bin);
  avisar();
  compilando ||= new Promise((ok, mal) => {
    const tmp = `${bin}-${process.pid}`, h = spawn('swiftc', ['-O', '-suppress-warnings', FUENTE, '-o', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    h.stderr.on('data', (d) => (err += d));
    h.on('error', (e) => mal(new Error(`No se pudo preparar el grabador (${e.message}). Instala las herramientas de Apple con: xcode-select --install`)));
    h.on('close', (c) => { if (c === 0) { fs.renameSync(tmp, bin); ok(bin); } else mal(new Error('No se pudo preparar el grabador. Si faltan las herramientas de Apple, instálalas con: xcode-select --install\n' + err.slice(0, 600))); });
  }).finally(() => { compilando = null; });
  return compilando;
}

// canales: [1..18] (17 y 18 = Main L/R). Devuelve { dir, pistas, parar(), fin } ; `fin` se resuelve con
// { bien, error, consejo, segundos, cortes, viejos, saturadas:[…], sinSenal:[…] }. alDato recibe cada segundo { t, pico, cortes, libre }.
function empezar({ bin, canales, nombres = {}, sinNombres = false, segundos = 0, punto = '', alDato = () => {}, alInicio = () => {}, alPermiso = () => {} }) {
  const f = new Date();
  const dir = path.join(BASE, `${f.getFullYear()}${pad2(f.getMonth() + 1)}${pad2(f.getDate())}-${pad2(f.getHours())}${pad2(f.getMinutes())}${pad2(f.getSeconds())}`);
  fs.mkdirSync(dir, { recursive: true });
  const pistas = [...canales].sort((a, b) => a - b).map((c) => {
    const n = String(c === 17 ? 'Main L' : c === 18 ? 'Main R' : nombres[c] || '').normalize('NFC').replace(/[^\p{L}\p{N} _-]/gu, '').trim();
    const etiqueta = sinNombres ? `USB ${pad2(c)}` : `${pad2(c)}${n ? ' ' + n : ''}`;
    return { c, etiqueta, archivo: etiqueta + '.wav' };
  });
  // detached: Ctrl+C no le llega directamente; se le pide que cierre bien los archivos con parar(). Si este proceso
  // muere, se le cierra la entrada y también guarda y sale.
  const h = spawn(bin, [dir, DISPOSITIVO, String(segundos), ...pistas.map((p) => `${p.c}:${p.archivo}`)], { stdio: ['pipe', 'pipe', 'ignore'], detached: true });
  h.stdin.on('error', () => {});
  if (h.pid) spawn('caffeinate', ['-ims', '-w', String(h.pid)], { stdio: 'ignore' }).on('error', () => {}); // que el Mac no se duerma
  let final = null, error = null, resto = '', frec = 48000, info = {};
  const linea = (l) => {
    let j; try { j = JSON.parse(l); } catch { return; }
    if (j.frecuencia) { frec = j.frecuencia; info = { bloque: j.bloque, anillos: j.anillos }; }
    if (j.fin) final = j;
    if (j.error) error = j;
    else if (j.aviso === 'permiso') alPermiso();
    else if (j.inicio) alInicio({ dispositivo: j.inicio, frecuencia: frec });
    else if (j.t !== undefined) alDato({ t: j.t, pico: j.pico, cortes: j.huecos, horas: j.libre / (frec * 3 * pistas.length) / 3600 });
  };
  h.stdout.on('data', (d) => { resto += d; const l = resto.split('\n'); resto = l.pop(); l.forEach(linea); });
  const fin = new Promise((ok) => { h.on('close', ok); h.on('error', (e) => { error = { error: 'grabador', texto: e.message }; ok(); }); }).then(() => {
    if (!final) {
      try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* da igual */ }
      return { bien: false, error: error ? error.texto : 'El grabador se cerró sin avisar; los archivos pueden estar incompletos', consejo: CONSEJOS[error?.error] || '' };
    }
    const r = {
      bien: final.fin === 'ok' && !error, segundos: final.segundos, cortes: final.huecos + final.viejos + final.silencios, reparables: final.viejos + final.silencios, dir,
      error: error ? error.texto : final.fin !== 'ok' ? `La grabación se paró sola (${final.fin}). Lo grabado hasta ahí está guardado` : '', consejo: '',
      saturadas: pistas.filter((p, i) => final.saturadas[i] > 0).map((p) => p.etiqueta), sinSenal: pistas.filter((p, i) => dB(final.picos[i]) < -70).map((p) => p.etiqueta),
    };
    const redondo = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
    try {
      fs.writeFileSync(path.join(dir, 'grabacion.json'), JSON.stringify({
        fecha: f.toISOString(), punto, frecuencia: frec, ...info, segundos: final.segundos, cortes: final.huecos, trozosViejos: final.viejos, silenciosIntercalados: final.silencios, trozos: final.trozos,
        pistas: pistas.map((p, i) => ({ usb: p.c, archivo: p.archivo, picoDb: redondo(dB(final.picos[i])), saturadas: final.saturadas[i] })),
      }, null, 1).replace(/\[\n\s+(\d+),\n\s+(\d+)(?:,\n\s+(1))?\n\s+\]/g, (_, a, b, c) => `[${a}, ${b}${c ? ', 1' : ''}]`));
    } catch (e) { r.error ||= e.message; }
    return r;
  });
  return { dir, pistas, fin, parar: () => h.kill('SIGINT') };
}

// Quita los chasquidos (herramientas/reparar-grabacion.js) en una copia «… reparada». Devuelve la carpeta nueva o lanza un error.
function reparar(dir) {
  return new Promise((ok, mal) => {
    let libre = Infinity, ocupa = 0;
    try { const s = fs.statfsSync(dir); libre = s.bavail * s.bsize; for (const f of fs.readdirSync(dir)) ocupa += fs.statSync(path.join(dir, f)).size; } catch { /* se intenta igual */ }
    if (libre < ocupa + 1e9) { mal(new Error('No hay espacio en el disco para la copia reparada')); return; }
    const h = spawn(process.execPath, [path.join(__dirname, 'herramientas', 'reparar-grabacion.js'), dir], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    h.stderr.on('data', (d) => (err += d));
    h.on('error', mal);
    h.on('close', (c) => (c === 0 ? ok(dir + ' reparada') : mal(new Error(err.trim().slice(0, 200) || 'No se pudo reparar la grabación'))));
  });
}

module.exports = { BASE, compilar, empezar, reparar, dB };
