// Ruteo Ultranet de la XR18: qué sale por cada una de las 16 salidas Ultranet (P16 o una Midas DN4816-O).
//   /routing/p16/01..16/src  fuente (entero 0-55)
//   /routing/p16/01..16/pos  punto de la señal (entero 0-10)
// El orden de las fuentes es el mismo que el de /meters/1 (canales, aux, FX, buses, envíos FX, L/R) más los
// 18 retornos USB. Viene de la documentación de la comunidad; herramientas/probar-consola.js lo comprueba
// con la consola. Lo usan el servidor, la vista del técnico, el simulador y la prueba.
(function (raiz) {
  const FUENTES = [];
  const f = (grupo, tipo, n, txt) => FUENTES.push({ v: FUENTES.length, grupo, tipo, n, txt });
  for (let c = 1; c <= 16; c++) f('Canales', 'ch', c, 'Canal ' + c);
  f('Aux', 'aux', 1, 'Aux L'); f('Aux', 'aux', 2, 'Aux R');
  for (let x = 1; x <= 4; x++) { f('Retornos de FX', 'fx', x, `FX ${x} L`); f('Retornos de FX', 'fx', x, `FX ${x} R`); }
  for (let b = 1; b <= 6; b++) f('Mezclas', 'bus', b, 'Mezcla ' + b);
  for (let x = 1; x <= 4; x++) f('Envíos a FX', 'fxsend', x, 'Envío FX ' + x);
  f('Main', 'lr', 1, 'Main L'); f('Main', 'lr', 2, 'Main R');
  for (let u = 1; u <= 18; u++) f('USB', 'usb', u, 'USB ' + u);

  // Punto de la señal: «con mute» quiere decir que el mute del canal también la corta.
  const PUNTOS = [
    'Entrada analógica', 'Entrada analógica (con mute)', 'Entrada', 'Entrada (con mute)',
    'Antes de la EQ', 'Antes de la EQ (con mute)', 'Después de la EQ', 'Después de la EQ (con mute)',
    'Antes del fader', 'Antes del fader (con mute)', 'Después del fader',
  ];
  const POST = 10;
  const SALIDAS = 16;
  const pad2 = (n) => String(n).padStart(2, '0');
  const dir = (salida, k) => `/routing/p16/${pad2(salida)}/${k}`;
  // Índice en /meters/1 de cada fuente (para comparar niveles); los retornos USB no tienen.
  const medidor = (v) => (v >= 0 && v < 38 ? v : null);
  // /meters/5: 6 aux, L/R, 16 Ultranet, 18 USB, auriculares. Ultranet empieza en el 8.
  const MEDIDOR_SALIDA = (salida) => 8 + salida - 1;
  // Preajuste para in-ears: Mezclas 1-6 en las salidas 1-6 y Main L/R en 7-8, después del fader del bus
  // (así el volumen general de cada músico también cuenta).
  const PREAJUSTE_INEARS = [26, 27, 28, 29, 30, 31, 36, 37].map((src, i) => ({ salida: i + 1, src, pos: POST }));

  const U = { FUENTES, PUNTOS, POST, SALIDAS, dir, medidor, MEDIDOR_SALIDA, PREAJUSTE_INEARS };
  if (typeof module === 'object' && module.exports) module.exports = U;
  else raiz.XRUltranet = U;
})(typeof window !== 'undefined' ? window : globalThis);
