// Lo que comparten los módulos del técnico: qué está abierto, qué hay que repintar y direcciones de la consola.
const { S, pad2 } = XR;

// Lo que cambia mientras se usa. Las fichas comparten un solo diálogo (chDlg): está abierto un canal, una salida o un efecto.
export const ui = {
  dentro: false, // PIN correcto
  capa: localStorage.getItem('tec-layer') || 'lr', // qué controlan los faders: 'lr' | 'b1'..'b6' | 'f1'..'f4'
  analizador: localStorage.getItem('rta') !== '0', // espectro detrás de la curva de EQ
  canal: null, // tira del canal abierto
  salida: null, // '/lr' o '/bus/N'
  efecto: null, // 1..4
  // Ficha abierta: «repinta» y «pintaBarra» se llaman 10 veces por segundo; «reabrir» la rehace tras un cambio de estructura.
  repinta: null, pintaBarra: null, reabrir: null, pintaAsistente: null,
  pideTimer: null, // vuelve a pedir el analizador o la reducción de ganancia mientras haga falta
  fxTimer: null,
  reabrirNombre: null, // rehace el diálogo de nombres (nombre, DCA, mute, copiar) tras un cambio de estructura
  pintaRingout: null,
};

// Diálogos del menú Herramientas que se repintan con datos en vivo.
export const vistas = { msg: null, dev: null, hist: null, un: null, rec: null };

// Solo: /-stat/solosw/NN. Numeración POR VERIFICAR con diagnostico.js:
// 01-16 canales, 17 aux, 18-21 FX 1-4, 22-27 buses, 28-31 FX sends, 32 LR.
export const SOLO = {
  strip: (s) => '/-stat/solosw/' + pad2(s.kind === 'ch' ? Number(s.id.slice(2)) : s.id === 'aux' ? 17 : 17 + Number(s.id.slice(2))),
  bus: (b) => '/-stat/solosw/' + pad2(21 + b),
  fxsend: (f) => '/-stat/solosw/' + pad2(27 + f),
  lr: '/-stat/solosw/32',
};

export const linked = (b) => { const o = b % 2 ? b : b - 1; return S.state[`/config/buslink/${o}-${o + 1}`] === 1; };
export const SALIDAS = ['/lr', '/bus/1', '/bus/2', '/bus/3', '/bus/4', '/bus/5', '/bus/6'];
export const insercionDe = (b) => (S.state[b + '/insert/on'] ? S.state[b + '/insert/sel'] || 0 : 0);
