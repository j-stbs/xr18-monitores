'use strict';
// Actualizaciones desde GitHub, sin dependencias.
// - buscar(): consulta la última release (o, si no hay, la etiqueta vX.Y.Z más alta) del repositorio.
// - preparar(): descarga el ZIP de esa versión y se queda solo con los archivos de la app.
// - aplicar(): guarda una copia de la versión actual y escribe la nueva encima.
// - revertir(): vuelve a la copia (lo usa servicio.js si la versión nueva no arranca).
// Nunca se actualiza solo: el técnico lo pide desde el aviso.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const APP = __dirname;
const API = process.env.XR_GITHUB_API || 'https://api.github.com'; // otra URL solo para pruebas
const leerPkg = () => JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
const VERSION = leerPkg().version;

// Repositorio "usuario/repo": config.github, o el campo "repository" de package.json.
function repoDe(config = {}) {
  const pkg = leerPkg();
  let r = config.github || (typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url) || '';
  r = String(r).trim().replace(/^github:/, '').replace(/^git\+/, '').replace(/^(https?:\/\/|git@)github\.com[/:]/, '')
    .replace(/\.git$/, '').replace(/\/+$/, '');
  return /^[\w.-]+\/[\w.-]+$/.test(r) ? r : '';
}

// Compara versiones "1.2.3" / "v1.2.3": >0 si a es más nueva.
function cmpVer(a, b) {
  const p = (v) => String(v).replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// Archivos que forman la app (lo que se actualiza). Nunca config.json, datos.json ni escenas.
function esDeLaApp(rel) {
  const partes = rel.split('/');
  if (partes.some((p) => !p || p === '.' || p === '..' || /[\\:]/.test(p))) return false;
  if (partes.length === 1) return /\.(js|json|md)$/.test(rel) && !/^(config|datos)\.json$/.test(rel);
  return partes[0] === 'public';
}

function gh(url, token, accept = 'application/vnd.github+json') {
  return fetch(url, {
    headers: { 'User-Agent': 'xr18-web-actualizador', Accept: accept, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    signal: AbortSignal.timeout(20000),
  });
}

async function buscar(repo, token) {
  const r = await gh(`${API}/repos/${repo}/releases/latest`, token);
  if (r.ok) {
    const j = await r.json();
    return { version: j.tag_name.replace(/^v/i, ''), etiqueta: j.tag_name, nombre: j.name || j.tag_name,
      notas: String(j.body || '').slice(0, 4000), url: j.html_url, zip: j.zipball_url, fecha: j.published_at };
  }
  if (r.status === 401) throw new Error('El token de GitHub no es válido o ha caducado: crea otro y vuelve a ejecutar el instalador.');
  if (r.status !== 404) throw new Error(r.status === 403 ? 'GitHub limitó las consultas; se reintentará más tarde.' : `GitHub respondió ${r.status}.`);
  // Sin releases: la etiqueta con número de versión más alto.
  const t = await gh(`${API}/repos/${repo}/tags?per_page=100`, token);
  if (t.status === 404) throw new Error(token ? `No se encuentra ${repo}: revisa que el token tenga acceso de lectura a ese repositorio.` : `No se encuentra ${repo}. Si es privado, añade un token de GitHub (vuelve a ejecutar el instalador).`);
  if (!t.ok) throw new Error(`GitHub respondió ${t.status}.`);
  const tags = (await t.json()).filter((x) => /^v?\d+\.\d+/.test(x.name)).sort((a, b) => cmpVer(b.name, a.name));
  if (!tags.length) return null;
  const tag = tags[0].name;
  return { version: tag.replace(/^v/i, ''), etiqueta: tag, nombre: tag, notas: '', url: `https://github.com/${repo}/tree/${encodeURIComponent(tag)}`,
    zip: `${API}/repos/${repo}/zipball/${encodeURIComponent(tag)}`, fecha: null };
}

// ---- ZIP (lectura): directorio central + deflate con zlib.
function leerZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('El archivo descargado no es un ZIP válido.');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP dañado.');
    const metodo = buf.readUInt16LE(p + 10), comp = buf.readUInt32LE(p + 20);
    const ln = buf.readUInt16LE(p + 28), lx = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const nombre = buf.toString('utf8', p + 46, p + 46 + ln);
    p += 46 + ln + lx + lc;
    if (nombre.endsWith('/')) continue;
    const ini = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(ini, ini + comp);
    out.push({
      nombre,
      datos() {
        if (metodo === 0) return raw;
        if (metodo === 8) return zlib.inflateRawSync(raw);
        throw new Error(`Compresión ZIP no soportada (${metodo}) en ${nombre}.`);
      },
    });
  }
  return out;
}

// Descarga la versión y devuelve [{ rel, datos }] con los archivos de la app, ya comprobados.
async function preparar(info, token) {
  const r = await gh(info.zip, token, 'application/octet-stream');
  if (!r.ok) throw new Error(`No se pudo descargar la versión ${info.version} (GitHub respondió ${r.status}).`);
  const zip = leerZip(Buffer.from(await r.arrayBuffer()));
  // El ZIP de GitHub lo mete todo en una carpeta "usuario-repo-commit/".
  const archivos = [];
  for (const e of zip) {
    const rel = e.nombre.replace(/^[^/]+\//, '');
    if (esDeLaApp(rel)) archivos.push({ rel, datos: e.datos() });
  }
  const pkg = archivos.find((a) => a.rel === 'package.json');
  if (!pkg || !archivos.some((a) => a.rel === 'server.js')) throw new Error('La versión descargada no contiene la app (falta server.js o package.json).');
  const v = JSON.parse(pkg.datos.toString('utf8')).version;
  if (cmpVer(v, info.version) !== 0) throw new Error(`La etiqueta ${info.etiqueta} no coincide con la versión de package.json (${v}). Corrige la release en GitHub.`);
  for (const a of archivos.filter((x) => x.rel.endsWith('.js') && !x.rel.startsWith('public/'))) {
    try { new (require('vm').Script)(a.datos.toString('utf8'), { filename: a.rel }); } // que al menos compile
    catch (err) { throw new Error(`La versión ${v} tiene un error en ${a.rel}: ${err.message}`); }
  }
  return archivos;
}

function archivosActuales(dir = APP, base = '') {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + d.name : d.name;
    if (d.isDirectory()) { if (rel === 'public' || rel.startsWith('public/')) out.push(...archivosActuales(path.join(dir, d.name), rel)); }
    else if (esDeLaApp(rel)) out.push(rel);
  }
  return out;
}

const copiar = (de, a) => { fs.mkdirSync(path.dirname(a), { recursive: true }); fs.copyFileSync(de, a); };
function escribir(dest, datos) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest + '.nuevo', datos);
  fs.renameSync(dest + '.nuevo', dest);
}

// Copia la versión actual en dirRespaldo y escribe la nueva. Si algo falla a medias, deja la anterior.
function aplicar(archivos, dirRespaldo, version) {
  fs.rmSync(dirRespaldo, { recursive: true, force: true });
  const actuales = archivosActuales();
  for (const rel of actuales) copiar(path.join(APP, rel), path.join(dirRespaldo, 'app', rel));
  fs.writeFileSync(path.join(dirRespaldo, 'actualizacion.json'), JSON.stringify({ de: VERSION, a: version, t: Date.now(), estado: 'pendiente', archivos: actuales }, null, 2));
  try {
    for (const a of archivos) escribir(path.join(APP, a.rel), a.datos);
    // Archivos de la versión anterior que ya no existen en la nueva (en public/ sobre todo).
    const nuevos = new Set(archivos.map((a) => a.rel));
    for (const rel of actuales) if (!nuevos.has(rel)) fs.rmSync(path.join(APP, rel), { force: true });
  } catch (e) {
    revertir(dirRespaldo);
    throw new Error('No se pudieron escribir los archivos nuevos (' + e.message + '). Se mantiene la versión actual.');
  }
}

// Vuelve a la versión guardada en dirRespaldo. Devuelve la versión restaurada, o null si no había copia.
function revertir(dirRespaldo) {
  const marca = path.join(dirRespaldo, 'actualizacion.json');
  let m;
  try { m = JSON.parse(fs.readFileSync(marca, 'utf8')); } catch { return null; }
  const guardados = new Set(m.archivos || []);
  for (const rel of archivosActuales()) if (!guardados.has(rel)) fs.rmSync(path.join(APP, rel), { force: true });
  for (const rel of guardados) {
    const de = path.join(dirRespaldo, 'app', rel);
    if (fs.existsSync(de)) escribir(path.join(APP, rel), fs.readFileSync(de));
  }
  m.estado = 'revertida';
  m.revertida = Date.now();
  fs.writeFileSync(marca, JSON.stringify(m, null, 2));
  return m.de;
}

function estadoRespaldo(dirRespaldo) {
  try { return JSON.parse(fs.readFileSync(path.join(dirRespaldo, 'actualizacion.json'), 'utf8')); } catch { return null; }
}
function marcarRespaldo(dirRespaldo, estado) {
  const m = estadoRespaldo(dirRespaldo);
  if (!m || m.estado === estado) return;
  m.estado = estado;
  fs.writeFileSync(path.join(dirRespaldo, 'actualizacion.json'), JSON.stringify(m, null, 2));
}

module.exports = { APP, VERSION, repoDe, cmpVer, esDeLaApp, buscar, leerZip, preparar, aplicar, revertir, estadoRespaldo, marcarRespaldo, archivosActuales };
