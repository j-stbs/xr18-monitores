#!/usr/bin/env node
'use strict';
// Crea el paquete de instalación para Windows: dist/XR18Web-Windows.zip
//   node herramientas/empaquetar-windows.js            (descarga Node.js LTS para Windows x64 y lo incluye)
//   node herramientas/empaquetar-windows.js --sin-node (más pequeño: el instalador usará el Node.js del equipo o winget)
// Contenido: Instalar.cmd, Desinstalar.cmd, LEEME.txt, instalador\*.ps1, app\ (la app) y node\node.exe.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const upd = require('../actualizar');

const RAIZ = path.join(__dirname, '..');
const DIST = path.join(RAIZ, 'dist');
const CACHE = path.join(DIST, 'cache');
const SIN_NODE = process.argv.includes('--sin-node');
const VERSION = upd.VERSION;

// Archivos de texto para Windows: CRLF; los .ps1 con BOM (PowerShell 5.1 lee como ANSI si no lo llevan).
function paraWindows(rel, datos) {
  const ext = path.extname(rel).toLowerCase();
  if (!['.cmd', '.ps1', '.txt'].includes(ext)) return datos;
  let t = datos.toString('utf8').replace(/^﻿/, '').replace(/\r?\n/g, '\r\n');
  if (ext === '.cmd' && /[^\x00-\x7f]/.test(t)) throw new Error(`${rel} tiene caracteres no ASCII (cmd.exe no los leería bien).`);
  return Buffer.from((ext === '.cmd' ? '' : '﻿') + t, 'utf8');
}

async function bajar(url, destino) {
  if (fs.existsSync(destino)) return fs.readFileSync(destino);
  process.stdout.write(`  Descargando ${url} … `);
  const r = await fetch(url, { headers: { 'User-Agent': 'xr18-web-empaquetador' } });
  if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, b);
  console.log(`${(b.length / 1048576).toFixed(1)} MB`);
  return b;
}

async function nodeExe() {
  const indice = await (await fetch('https://nodejs.org/dist/index.json')).json();
  const lts = indice.find((v) => v.lts && v.files.includes('win-x64-zip'));
  if (!lts) throw new Error('No se encontró una versión LTS de Node.js para Windows.');
  const v = lts.version, nombre = `node-${v}-win-x64.zip`;
  const zip = await bajar(`https://nodejs.org/dist/${v}/${nombre}`, path.join(CACHE, nombre));
  const sumas = (await bajar(`https://nodejs.org/dist/${v}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-${v}.txt`))).toString();
  const esperado = sumas.split('\n').find((l) => l.endsWith('  ' + nombre))?.split(/\s+/)[0];
  const real = crypto.createHash('sha256').update(zip).digest('hex');
  if (!esperado || esperado !== real) { fs.rmSync(path.join(CACHE, nombre), { force: true }); throw new Error(`La suma SHA-256 de ${nombre} no coincide: descarga dañada o alterada.`); }
  const e = upd.leerZip(zip).find((x) => x.nombre === `node-${v}-win-x64/node.exe`);
  if (!e) throw new Error('El ZIP de Node.js no contiene node.exe.');
  console.log(`  Node.js ${v} (LTS "${lts.lts}") verificado con SHA-256.`);
  const lic = upd.leerZip(zip).find((x) => x.nombre === `node-${v}-win-x64/LICENSE`);
  if (!lic) throw new Error('El ZIP de Node.js no contiene su licencia.');
  return { version: v, datos: e.datos(), licencia: lic.datos() };
}

// ---- ZIP (escritura), deflate + CRC-32.
const TABLA = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = zlib.crc32 || ((b) => { let c = ~0; for (const x of b) c = TABLA[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; });
function crearZip(entradas) { // [{ nombre, datos }]
  const locales = [], central = [];
  let off = 0;
  const ahora = new Date();
  const hora = (ahora.getHours() << 11) | (ahora.getMinutes() << 5) | (ahora.getSeconds() >> 1);
  const fecha = ((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate();
  for (const { nombre, datos } of entradas) {
    const n = Buffer.from(nombre, 'utf8');
    const comp = zlib.deflateRawSync(datos, { level: 9 });
    const usar = comp.length < datos.length ? comp : datos, metodo = usar === comp ? 8 : 0;
    const crc = crc32(datos);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(metodo, 8);
    lh.writeUInt16LE(hora, 10); lh.writeUInt16LE(fecha, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(usar.length, 18); lh.writeUInt32LE(datos.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(metodo, 10);
    ch.writeUInt16LE(hora, 12); ch.writeUInt16LE(fecha, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(usar.length, 20); ch.writeUInt32LE(datos.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locales.push(lh, n, usar);
    central.push(ch, n);
    off += 30 + n.length + usar.length;
  }
  const cd = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entradas.length, 8); fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(off, 16);
  return Buffer.concat([...locales, cd, fin]);
}

async function main() {
  const carpeta = `XR18Web-Windows-${VERSION}`;
  console.log(`Empaquetando Monitores XR18 ${VERSION} para Windows…`);
  const entradas = [];
  const poner = (rel, datos) => entradas.push({ nombre: `${carpeta}/${rel}`, datos: paraWindows(rel, datos) });
  const win = (f) => fs.readFileSync(path.join(RAIZ, 'windows', f));
  poner('Instalar.cmd', win('Instalar.cmd'));
  poner('Desinstalar.cmd', win('Desinstalar.cmd'));
  poner('LEEME.txt', win('LEEME.txt'));
  poner('LICENCIA.txt', fs.readFileSync(path.join(RAIZ, 'LICENSE')));
  poner('AVISOS.txt', fs.readFileSync(path.join(RAIZ, 'AVISOS.md')));
  poner('instalador/instalar.ps1', win('instalar.ps1'));
  poner('instalador/desinstalar.ps1', win('desinstalar.ps1'));
  const app = upd.archivosActuales().filter((r) => !['simulador.js'].includes(r));
  for (const rel of app) poner('app/' + rel, fs.readFileSync(path.join(RAIZ, rel)));
  console.log(`  App: ${app.length} archivos.`);
  if (SIN_NODE) console.log('  Sin node.exe (--sin-node).');
  else { const n = await nodeExe(); poner('node/node.exe', n.datos); poner('node/LICENCIA-Node.txt', n.licencia); }
  fs.mkdirSync(DIST, { recursive: true });
  const destino = path.join(DIST, 'XR18Web-Windows' + (SIN_NODE ? '-sin-node' : '') + '.zip'); // sin versión: el enlace de descarga de la página no cambia
  fs.writeFileSync(destino, crearZip(entradas));
  console.log(`\nListo: ${path.relative(RAIZ, destino)} (${(fs.statSync(destino).size / 1048576).toFixed(1)} MB)`);
  console.log('En Windows: descomprimir y ejecutar Instalar.cmd.');
}

module.exports = { crearZip };
if (require.main === module) main().catch((e) => { console.error('\nError: ' + e.message); process.exit(1); });
