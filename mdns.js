'use strict';
// Respondedor mDNS mínimo: hace que "<nombre>.local" (p. ej. mezcla.local) apunte a este equipo.
// Funciona en iPhone/iPad, Mac y Windows 10/11. En Android depende de la versión: por eso se muestra también la IP y un QR.
// Responde solo a preguntas de tipo A (IPv4) por ese nombre; no anuncia servicios.

const dgram = require('dgram');
const os = require('os');

const GRUPO = '224.0.0.251', PUERTO = 5353;
const TIPO_A = 1, TIPO_ANY = 255;

function interfaces() {
  const out = [];
  for (const [nombre, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push({ nombre, ip: i.address, mask: i.netmask });
  }
  return out;
}
const num = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);
const mismaRed = (a, b, mask) => ((num(a) & num(mask)) >>> 0) === ((num(b) & num(mask)) >>> 0);

// Lee un nombre DNS (con punteros de compresión). Devuelve [nombre, posición siguiente].
function leerNombre(buf, p) {
  const partes = [];
  let fin = -1, saltos = 0;
  while (p < buf.length) {
    const l = buf[p];
    if (l === 0) { p++; break; }
    if ((l & 0xc0) === 0xc0) {
      if (++saltos > 10) throw new Error('bucle');
      if (fin < 0) fin = p + 2;
      p = ((l & 0x3f) << 8) | buf[p + 1];
      continue;
    }
    partes.push(buf.toString('utf8', p + 1, p + 1 + l));
    p += 1 + l;
  }
  return [partes.join('.'), fin >= 0 ? fin : p];
}

function codificarNombre(nombre) {
  const bufs = nombre.split('.').map((l) => { const b = Buffer.from(l, 'utf8'); return Buffer.concat([Buffer.from([b.length]), b]); });
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

function respuesta(nombre, ip, id = 0, pregunta = null) {
  const cab = Buffer.alloc(12);
  cab.writeUInt16BE(id, 0);
  cab.writeUInt16BE(0x8400, 2); // respuesta autoritativa
  cab.writeUInt16BE(pregunta ? 1 : 0, 4);
  cab.writeUInt16BE(1, 6);
  const n = codificarNombre(nombre);
  const rr = Buffer.alloc(10);
  rr.writeUInt16BE(TIPO_A, 0);
  rr.writeUInt16BE(pregunta ? 0x0001 : 0x8001, 2); // IN (+ cache-flush en multicast)
  rr.writeUInt32BE(120, 4); // TTL
  rr.writeUInt16BE(4, 8);
  const q = pregunta ? Buffer.concat([n, Buffer.from([0, TIPO_A, 0, 1])]) : Buffer.alloc(0);
  return Buffer.concat([cab, q, n, rr, Buffer.from(ip.split('.').map(Number))]);
}

// Arranca el respondedor. Devuelve { estado(): { activo, nombre, error } , parar() }.
function iniciar(nombreCorto, log = console.log, { puerto = PUERTO } = {}) { // otro puerto solo para pruebas
  const nombre = `${nombreCorto}.local`.toLowerCase();
  const st = { activo: false, nombre, error: '', respuestas: 0, ultimaDe: '' };
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const unidas = new Set();
  let cola = Promise.resolve();

  // Envía por la interfaz indicada; en serie para que no se mezcle la interfaz de salida.
  const enviar = (msg, ipLocal, destino = GRUPO, puerto = PUERTO) => {
    cola = cola.then(() => new Promise((ok) => {
      try { if (destino === GRUPO) sock.setMulticastInterface(ipLocal); } catch { /* interfaz desaparecida */ }
      sock.send(msg, puerto, destino, () => ok());
    }));
  };

  function unirse() {
    const actuales = interfaces();
    for (const i of actuales) {
      if (unidas.has(i.ip)) continue;
      try { sock.addMembership(GRUPO, i.ip); unidas.add(i.ip); anunciar(i.ip); } catch { /* aún sin red: se reintenta */ }
    }
    for (const ip of [...unidas]) if (!actuales.some((i) => i.ip === ip)) unidas.delete(ip);
  }
  function anunciar(ip) {
    const m = respuesta(nombre, ip);
    enviar(m, ip);
    setTimeout(() => enviar(m, ip), 1000);
  }

  sock.on('error', (e) => {
    st.activo = false;
    st.error = e.code === 'EADDRINUSE' ? 'el puerto 5353 está ocupado por otro programa' : e.message;
    log(`mDNS: no disponible (${st.error}). Usa la IP para entrar.`);
    try { sock.close(); } catch { /* ya cerrado */ }
  });

  sock.on('message', (buf, rinfo) => {
    if (buf.length < 12 || (buf.readUInt16BE(2) & 0x8000)) return; // solo preguntas
    const qd = buf.readUInt16BE(4);
    let p = 12, pide = null;
    try {
      for (let k = 0; k < qd; k++) {
        const [n, sig] = leerNombre(buf, p);
        const tipo = buf.readUInt16BE(sig);
        p = sig + 4;
        if (n.toLowerCase() === nombre && (tipo === TIPO_A || tipo === TIPO_ANY)) pide = true;
      }
    } catch { return; }
    if (!pide) return;
    const iface = interfaces().find((i) => mismaRed(i.ip, rinfo.address, i.mask)) || interfaces()[0];
    if (!iface) return;
    st.respuestas++; st.ultimaDe = rinfo.address;
    if (rinfo.port !== PUERTO) enviar(respuesta(nombre, iface.ip, buf.readUInt16BE(0), true), iface.ip, rinfo.address, rinfo.port); // consulta "clásica"
    else enviar(respuesta(nombre, iface.ip), iface.ip);
  });

  let timer = null;
  sock.bind(puerto, () => {
    try { sock.setMulticastTTL(255); sock.setMulticastLoopback(true); } catch { /* opcional */ }
    st.activo = true;
    unirse();
    timer = setInterval(unirse, 10000); // la Wi-Fi puede conectarse después del arranque
    log(`mDNS: este equipo responde como ${nombre}`);
  });

  return { estado: () => ({ ...st }), parar() { clearInterval(timer); try { sock.close(); } catch { /* ya cerrado */ } } };
}

module.exports = { iniciar };
