'use strict';
// Defensas del servidor web, sin dependencias. La app se usa en redes de confianza a medias (la Wi-Fi de un
// local): quien esté conectado no debe poder adivinar el PIN, tumbar el servidor ni mandar órdenes desde otra web.

const crypto = require('crypto');
const net = require('net');
const os = require('os');

// ---- PIN: comparación en tiempo constante y freno a la fuerza bruta.
// Cuentan los PIN distintos que fallan, no las repeticiones: una pestaña con un PIN antiguo no se bloquea sola.
const LIBRES = 5, VENTANA = 15 * 60e3, ESPERA = 30e3, ESPERA_MAX = 15 * 60e3, GLOBAL = 60;
const resumen = (t) => crypto.createHash('sha256').update(String(t)).digest();
function crearPin(PIN, ahora = Date.now) {
  const bueno = resumen(PIN), fallos = new Map(), conocidas = new Set(); // ip -> { vistos, t, hasta, veces }
  let globales = [];
  const limpiar = () => {
    const n = ahora();
    for (const [ip, f] of fallos) if (n - f.t > VENTANA && n > f.hasta) fallos.delete(ip);
    globales = globales.filter((t) => n - t < VENTANA);
  };
  // Segundos que faltan para poder volver a probar (0 = libre).
  function bloqueo(ip) {
    const f = fallos.get(ip), n = ahora();
    if (f && n < f.hasta) return Math.ceil((f.hasta - n) / 1000);
    if (globales.length >= GLOBAL && !conocidas.has(ip)) { limpiar(); if (globales.length >= GLOBAL) return 60; } // muchas IP a la vez
    return 0;
  }
  function comprobar(ip, pin) {
    const p = String(pin || '');
    if (!PIN || !p) return false;
    if (bloqueo(ip)) return false;
    const r = resumen(p);
    if (crypto.timingSafeEqual(r, bueno)) { fallos.delete(ip); if (conocidas.size < 500) conocidas.add(ip); return true; }
    limpiar();
    const f = fallos.get(ip) || { vistos: new Set(), t: 0, hasta: 0, veces: 0 };
    const k = r.toString('base64').slice(0, 12);
    f.t = ahora();
    if (!f.vistos.has(k)) {
      f.vistos.add(k);
      globales.push(f.t);
      if (f.vistos.size >= LIBRES) { f.hasta = f.t + Math.min(ESPERA_MAX, ESPERA * 2 ** f.veces); f.veces++; f.vistos = new Set([k]); }
    }
    fallos.set(ip, f);
    return false;
  }
  return { comprobar, bloqueo };
}

// ---- Cabecera Host: solo direcciones de la red local. Evita que otra web use un nombre suyo que apunte a este
// equipo («DNS rebinding») para leer la app desde el navegador de alguien de la red.
const EQUIPO = os.hostname().toLowerCase();
function hostPermitido(host, extra = []) {
  let h = String(host || '').toLowerCase().trim();
  if (h.startsWith('[')) h = h.slice(1, h.indexOf(']')); else h = h.replace(/:\d+$/, '');
  if (!h) return false;
  return net.isIP(h) > 0 || h === 'localhost' || h.endsWith('.local') || !h.includes('.') || h === EQUIPO || extra.includes(h);
}
// Órdenes (POST) desde otra web: tienen que ser JSON (el navegador pide permiso antes, y aquí nunca se da) y del mismo origen.
function ordenPropia(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return false;
  const o = req.headers.origin;
  if (!o) return true; // herramientas de línea de comandos
  try { return new URL(o).host === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}
const CABECERAS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const pinNuevo = () => String(crypto.randomInt(100000, 1000000));

module.exports = { crearPin, hostPermitido, ordenPropia, CABECERAS, pinNuevo };
