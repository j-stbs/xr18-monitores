// Ruteo de la XR18. Sobre todo Ultranet: qué sale por cada una de las 16 salidas Ultranet (P16 o una Midas DN4816-O);
// al final, el resto del ruteo (entradas, USB, salidas Aux, Main y auriculares).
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

  // ---- Resto del ruteo (página «Ruteo», como la de In/Out de X AIR Edit). Las direcciones vienen de la
  // documentación de la comunidad (no hay oficial); herramientas/probar-consola.js las comprueba con la consola.
  // Entrada de cada canal (/ch/NN/config/insrc): las 16 entradas analógicas, las dos de línea y apagada.
  // POR CONFIRMAR con la consola: que «Off» sea el 18 (la prueba lo comprueba en un canal en silencio y silenciado).
  const ENTRADAS = [
    ...Array.from({ length: 16 }, (_, i) => ({ v: i, grupo: 'Entradas analógicas', txt: 'Entrada ' + (i + 1) })),
    { v: 16, grupo: 'Línea (Aux)', txt: 'Línea 17 (Aux L)' }, { v: 17, grupo: 'Línea (Aux)', txt: 'Línea 18 (Aux R)' },
    { v: 18, grupo: 'Apagada', txt: 'Apagada (Off)' },
  ];
  // Envíos USB (/routing/usb/NN/src): las mismas fuentes que Ultranet sin los retornos USB (0-37).
  const USB_FUENTES = FUENTES.slice(0, 38);
  const PARES_USB = Array.from({ length: 9 }, (_, i) => `USB ${2 * i + 1}/${2 * i + 2}`);
  // Main y auriculares (/routing/main/01|02/src): Main LR, el bus de monitor (solo) o un par de retornos USB.
  const MAIN_FUENTES = ['Main LR', 'Monitor (solo)', ...PARES_USB];
  const RUTEO = {
    usb: { n: 18, dir: (k, p) => `/routing/usb/${pad2(k)}/${p}`, medidor: (k) => 24 + k - 1 }, // /meters/5: tras 6 aux, L/R y 16 Ultranet
    aux: { n: 6, dir: (k, p) => `/routing/aux/${pad2(k)}/${p}`, medidor: (k) => k - 1 },
    main: { dir: (k) => `/routing/main/${pad2(k)}/src`, medidor: [[6, 7], [42, 43]] }, // 1: Main L/R · 2: auriculares
    canal: { insrc: (c) => `/ch/${pad2(c)}/config/insrc`, rtnsrc: (c) => `/ch/${pad2(c)}/config/rtnsrc`, rtnsw: (c) => `/ch/${pad2(c)}/preamp/rtnsw` },
    aux_rtn: { rtnsrc: '/rtn/aux/config/rtnsrc', rtnsw: '/rtn/aux/preamp/rtnsw' },
  };
  // Todas las direcciones del ruteo salvo Ultranet (el servidor las lee y las guarda en las escenas).
  const direcciones = () => {
    const l = [];
    for (let c = 1; c <= 16; c++) l.push(RUTEO.canal.insrc(c), RUTEO.canal.rtnsrc(c), RUTEO.canal.rtnsw(c));
    l.push(RUTEO.aux_rtn.rtnsrc, RUTEO.aux_rtn.rtnsw);
    for (let k = 1; k <= RUTEO.usb.n; k++) l.push(RUTEO.usb.dir(k, 'src'), RUTEO.usb.dir(k, 'pos'));
    for (let k = 1; k <= RUTEO.aux.n; k++) l.push(RUTEO.aux.dir(k, 'src'), RUTEO.aux.dir(k, 'pos'));
    l.push(RUTEO.main.dir(1), RUTEO.main.dir(2));
    return l;
  };

  // Ruteo para grabar por USB: canales 1-16 en USB 1-16 (según `modo`) y Main L/R, después del fader, en 17/18.
  const GRABAR = { eq: { pos: 6, txt: 'Después de la EQ' }, crudo: { pos: 2, txt: 'Sin procesar' } };
  const minus = (t) => t[0].toLowerCase() + t.slice(1); // «después de la EQ»
  for (const g of Object.values(GRABAR)) g.min = minus(g.txt);
  const rutaGrabar = (modo) => {
    const l = [];
    for (let k = 1; k <= 18; k++) l.push([RUTEO.usb.dir(k, 'src'), k <= 16 ? k - 1 : 19 + k], [RUTEO.usb.dir(k, 'pos'), k <= 16 ? GRABAR[modo].pos : POST]);
    return l;
  };
  // Qué ruteo de grabar tiene puesto la consola ahora ('eq', 'crudo' o null).
  const modoGrabar = (estado) => Object.keys(GRABAR).find((m) => rutaGrabar(m).every(([a, v]) => estado[a] === v)) || null;

  const U = { FUENTES, PUNTOS, POST, SALIDAS, dir, medidor, MEDIDOR_SALIDA, PREAJUSTE_INEARS, ENTRADAS, USB_FUENTES, PARES_USB, MAIN_FUENTES, RUTEO, direcciones, GRABAR, rutaGrabar, modoGrabar };
  if (typeof module === 'object' && module.exports) module.exports = U;
  else raiz.XRUltranet = U;
})(typeof window !== 'undefined' ? window : globalThis);
