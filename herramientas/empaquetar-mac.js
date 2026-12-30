#!/usr/bin/env node
'use strict';
// Crea el paquete para Mac: dist/XR18Web-Mac.zip, con «Monitores XR18.app» (Apple Silicon e Intel) y LEEME.txt.
//   node herramientas/empaquetar-mac.js      (hace falta un Mac con las herramientas de Apple: xcode-select --install)
// La app lleva dentro Node.js LTS (verificado con SHA-256), el servidor y el grabador USB ya compilado. Va firmada solo
// «ad hoc»: sin una cuenta de desarrollador de Apple, macOS pide confirmarla la primera vez (ver mac/LEEME.txt).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');
const upd = require('../actualizar');
const RAIZ = path.join(__dirname, '..'), DIST = path.join(RAIZ, 'dist'), CACHE = path.join(DIST, 'cache'), V = upd.VERSION, MIN = '13.5';
const corre = (c, a) => new Promise((ok, mal) => execFile(c, a, { maxBuffer: 1e8 }, (e, o, r) => (e ? mal(new Error(`${c}: ${r || e.message}`)) : ok(o))));

async function bajar(url, destino) {
  if (fs.existsSync(destino)) return fs.readFileSync(destino);
  const r = await fetch(url, { headers: { 'User-Agent': 'xr18-web-empaquetador' } });
  if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer()); fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, b);
  return b;
}
async function node(tmp) {
  const lts = (await (await fetch('https://nodejs.org/dist/index.json')).json()).find((v) => v.lts && v.files.includes('osx-arm64-tar') && v.files.includes('osx-x64-tar'));
  if (!lts) throw new Error('No se encontró una versión LTS de Node.js para Mac.');
  const v = lts.version, sumas = (await bajar(`https://nodejs.org/dist/${v}/SHASUMS256.txt`, path.join(CACHE, `SHASUMS256-${v}.txt`))).toString();
  const partes = await Promise.all(['arm64', 'x64'].map(async (arq) => {
    const n = `node-${v}-darwin-${arq}.tar.gz`, f = path.join(CACHE, n), b = await bajar(`https://nodejs.org/dist/${v}/${n}`, f);
    if (crypto.createHash('sha256').update(b).digest('hex') !== sumas.split('\n').find((l) => l.endsWith('  ' + n))?.split(/\s+/)[0]) { fs.rmSync(f); throw new Error(`La suma SHA-256 de ${n} no coincide: descarga dañada o alterada.`); }
    await corre('tar', ['-xzf', f, '-C', tmp, `node-${v}-darwin-${arq}/bin/node`, `node-${v}-darwin-${arq}/LICENSE`]);
    return path.join(tmp, `node-${v}-darwin-${arq}`);
  }));
  console.log(`  Node.js ${v} (LTS «${lts.lts}») verificado con SHA-256.`);
  return partes;
}
async function universal(fuente, destino, tmp, mas = []) {
  const p = await Promise.all(['arm64', 'x86_64'].map(async (a) => { const s = path.join(tmp, path.basename(destino) + '-' + a); await corre('swiftc', ['-O', '-suppress-warnings', '-target', `${a}-apple-macos${MIN}`, ...mas, fuente, '-o', s]); return s; }));
  await corre('lipo', ['-create', ...p, '-output', destino]);
}

async function main() {
  console.log(`Empaquetando Monitores XR18 ${V} para Mac…`);
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'xr18mac-')), carpeta = path.join(tmp, `XR18Web-Mac-${V}`), app = path.join(carpeta, 'Monitores XR18.app'), C = path.join(app, 'Contents'), R = path.join(C, 'Resources');
  try {
    for (const d of [path.join(C, 'MacOS'), path.join(R, 'app', 'herramientas'), path.join(tmp, 'i.iconset')]) fs.mkdirSync(d, { recursive: true });
    const archivos = upd.archivosActuales().filter((r) => r !== 'simulador.js');
    for (const r of [...archivos, 'herramientas/grabador-usb.swift', 'herramientas/reparar-grabacion.js']) { const d = path.join(R, 'app', r); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(RAIZ, r), d); }
    console.log(`  App: ${archivos.length} archivos.`);
    const [nodos] = await Promise.all([node(tmp),
      universal(path.join(RAIZ, 'mac', 'Monitores.swift'), path.join(C, 'MacOS', 'Monitores XR18'), tmp),
      universal(path.join(RAIZ, 'herramientas', 'grabador-usb.swift'), path.join(R, 'grabador-usb'), tmp),
      corre('swift', [path.join(RAIZ, 'mac', 'icono.swift'), path.join(tmp, 'i.iconset')]).then(() => corre('iconutil', ['-c', 'icns', path.join(tmp, 'i.iconset'), '-o', path.join(R, 'icono.icns')]))]);
    await corre('lipo', ['-create', ...nodos.map((n) => path.join(n, 'bin', 'node')), '-output', path.join(R, 'node')]); fs.chmodSync(path.join(R, 'node'), 0o755);
    fs.copyFileSync(path.join(nodos[0], 'LICENSE'), path.join(R, 'LICENCIA-Node.txt'));
    const T = (k, v) => `<key>${k}</key>${v === true ? '<true/>' : `<string>${v}</string>`}`;
    fs.writeFileSync(path.join(C, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${[
      T('CFBundleIdentifier', 'io.github.j-stbs.xr18-monitores'), T('CFBundleName', 'Monitores XR18'), T('CFBundleDisplayName', 'Monitores XR18'), T('CFBundleExecutable', 'Monitores XR18'), T('CFBundleIconFile', 'icono'), T('CFBundlePackageType', 'APPL'),
      T('CFBundleShortVersionString', V), T('CFBundleVersion', V), T('CFBundleDevelopmentRegion', 'es'), T('LSMinimumSystemVersion', MIN), T('LSUIElement', true), T('NSHighResolutionCapable', true),
      T('NSLocalNetworkUsageDescription', 'Para encontrar la XR18 y atender a los móviles de los músicos. / To find the XR18 and serve the musicians’ phones.'),
      T('NSMicrophoneUsageDescription', 'Para grabar los canales de la XR18 por USB cuando pulses «Grabar». / To record the XR18 channels over USB when you press Record.'),
      '<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>', '<key>CFBundleLocalizations</key><array><string>es</string><string>en</string></array>'].join('\n')}\n</dict></plist>\n`);
    await corre('codesign', ['--force', '--sign', '-', path.join(R, 'grabador-usb')]);
    await corre('codesign', ['--force', '--sign', '-', app]); await corre('codesign', ['--verify', '--deep', '--strict', app]);
    fs.copyFileSync(path.join(RAIZ, 'mac', 'LEEME.txt'), path.join(carpeta, 'LEEME.txt')); fs.copyFileSync(path.join(RAIZ, 'LICENSE'), path.join(carpeta, 'LICENCIA.txt')); fs.copyFileSync(path.join(RAIZ, 'AVISOS.md'), path.join(carpeta, 'AVISOS.txt'));
    const z = path.join(DIST, 'XR18Web-Mac.zip'); fs.rmSync(z, { force: true }); await corre('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', carpeta, z]);
    console.log(`\nListo: ${path.relative(RAIZ, z)} (${(fs.statSync(z).size / 1048576).toFixed(1)} MB)`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
if (process.platform !== 'darwin') { console.error('Este paquete solo se puede crear en un Mac.'); process.exit(1); }
try { execFileSync('swiftc', ['--version'], { stdio: 'ignore' }); } catch { console.error('Faltan las herramientas de Apple: xcode-select --install'); process.exit(1); }
main().catch((e) => { console.error('\nError: ' + e.message); process.exit(1); });
