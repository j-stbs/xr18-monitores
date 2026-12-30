#!/usr/bin/env node
'use strict';
// Crea el paquete para Linux: dist/XR18Web-Linux.tar.gz (x86-64 y ARM de 64 bits, con systemd).
//   node herramientas/empaquetar-linux.js      (en cualquier sistema con el comando tar)
// Contenido: instalar.sh, desinstalar.sh, LEEME.txt, app/ (la app) y node/x64 y node/arm64 (Node.js LTS, verificado con SHA-256).
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { execFile } = require('child_process');
const upd = require('../actualizar');
const RAIZ = path.join(__dirname, '..'), DIST = path.join(RAIZ, 'dist'), CACHE = path.join(DIST, 'cache'), V = upd.VERSION;
const corre = (c, a) => new Promise((ok, mal) => execFile(c, a, (e, o, r) => (e ? mal(new Error(`${c}: ${r || e.message}`)) : ok(o))));

async function bajar(url, destino) {
  if (fs.existsSync(destino)) return fs.readFileSync(destino);
  const r = await fetch(url, { headers: { 'User-Agent': 'xr18-web-empaquetador' } });
  if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer()); fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, b);
  return b;
}
async function node(tmp) {
  // Node.js 24 (LTS hasta abril de 2028): el 26 necesita libatomic, que Debian y otros sistemas básicos no traen.
  const lts = (await (await fetch('https://nodejs.org/dist/index.json')).json()).find((v) => v.lts && v.version.startsWith('v24.') && v.files.includes('linux-x64') && v.files.includes('linux-arm64'));
  if (!lts) throw new Error('No se encontró una versión LTS de Node.js para Linux.');
  const v = lts.version, sumas = (await bajar(`https://nodejs.org/dist/${v}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-${v}.txt`))).toString();
  const partes = await Promise.all(['x64', 'arm64'].map(async (arq) => {
    const n = `node-${v}-linux-${arq}`, f = path.join(CACHE, n + '.tar.gz'), b = await bajar(`https://nodejs.org/dist/${v}/${n}.tar.gz`, f);
    if (crypto.createHash('sha256').update(b).digest('hex') !== sumas.split('\n').find((l) => l.endsWith(`  ${n}.tar.gz`))?.split(/\s+/)[0]) { fs.rmSync(f); throw new Error(`La suma SHA-256 de ${n} no coincide: descarga dañada o alterada.`); }
    await corre('tar', ['-xzf', f, '-C', tmp, `${n}/bin/node`, `${n}/LICENSE`]);
    return { arq, bin: fs.readFileSync(path.join(tmp, n, 'bin/node')), licencia: fs.readFileSync(path.join(tmp, n, 'LICENSE')) };
  }));
  console.log(`  Node.js ${v} (LTS «${lts.lts}») verificado con SHA-256.`);
  return partes;
}

// ---- TAR (formato ustar), sin usuario ni equipo de quien lo crea.
function crearTar(entradas) { // [{ nombre, datos, modo }]
  const out = [], t = Math.floor(Date.now() / 1000);
  for (const { nombre, datos, modo = 0o644 } of entradas) {
    const n = Buffer.from(nombre, 'utf8'), h = Buffer.alloc(512);
    if (n.length > 100) throw new Error(`Nombre demasiado largo: ${nombre}`);
    const octal = (v, p, l) => h.write(v.toString(8).padStart(l - 1, '0') + '\0', p, 'latin1');
    n.copy(h, 0); octal(modo, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(datos.length, 124, 12); octal(t, 136, 12);
    h.fill(' ', 148, 156); h.write('0', 156); h.write('ustar\x0000', 257, 'latin1'); h.write('root', 265); h.write('root', 297);
    h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
    out.push(h, datos, Buffer.alloc((512 - (datos.length % 512)) % 512));
  }
  return Buffer.concat([...out, Buffer.alloc(1024)]);
}

async function main() {
  console.log(`Empaquetando Monitores XR18 ${V} para Linux…`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xr18-linux-'));
  try {
    const entradas = [], poner = (rel, datos, modo) => entradas.push({ nombre: `XR18Web-Linux-${V}/${rel}`, datos, modo }), leer = (f) => fs.readFileSync(path.join(RAIZ, f));
    poner('instalar.sh', leer('linux/instalar.sh'), 0o755);
    poner('desinstalar.sh', leer('linux/desinstalar.sh'), 0o755);
    poner('LEEME.txt', leer('linux/LEEME.txt'));
    poner('LICENCIA.txt', leer('LICENSE'));
    poner('AVISOS.txt', leer('AVISOS.md'));
    const app = upd.archivosActuales().filter((r) => r !== 'simulador.js');
    for (const rel of app) poner('app/' + rel, leer(rel));
    console.log(`  App: ${app.length} archivos.`);
    const partes = await node(tmp);
    for (const p of partes) poner(`node/${p.arq}/node`, p.bin, 0o755);
    poner('node/LICENCIA-Node.txt', partes[0].licencia);
    const destino = path.join(DIST, 'XR18Web-Linux.tar.gz'); // sin versión: el enlace de descarga de la página no cambia
    fs.writeFileSync(destino, zlib.gzipSync(crearTar(entradas), { level: 9 }));
    console.log(`\nListo: ${path.relative(RAIZ, destino)} (${(fs.statSync(destino).size / 1048576).toFixed(1)} MB)`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
main().catch((e) => { console.error('\nError: ' + e.message); process.exit(1); });
