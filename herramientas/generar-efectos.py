"""Genera public/efectos.js (tipos de efecto de la XR18 y sus parámetros).

Uso: python3 herramientas/generar-efectos.py <carpeta con las fuentes> public/efectos.js

La carpeta tiene que tener (descargados de GitHub):
  fxparams.json     https://github.com/JannesStroehlein/Patchbay/blob/main/src/Patchbay.EffectParamCodeGen/fxparams.json
  XAirSetScene.h    https://github.com/pmaillot/X32-Behringer/blob/master/XAirSetScene.h
  XAir_fxparse1.c   https://github.com/pmaillot/X32-Behringer/blob/master/XAir_fxparse1.c
"""
import json, re, sys
D = sys.argv[1]
OUT = sys.argv[2]
fx = json.load(open(f'{D}/fxparams.json'))

# Orden de los tipos (Maillot) y tipo OSC de cada parámetro, sacado del parser (cadena ",ffiii..." de cada caso,
# o del comentario "N parameters f f i ..." cuando el caso no la tiene).
MAIL = re.findall(r'"([^"]+)"', re.search(r'Xfxtyp4\[\] = \{(.*?)\};', open(f'{D}/XAirSetScene.h').read(), re.S).group(1))
assert len(MAIL) == 61 == len(fx)
CLAVE = {'3TAP': '_3TAP', '4TAP': '_4TAP', 'D/RV': 'D_RV', 'CR/R': 'CR_R', 'FL/R': 'FL_R', 'D/CR': 'D_CR', 'D/FL': 'D_FL'}
xs, com, pend = {}, {}, []
for l in open(f'{D}/XAir_fxparse1.c').read().split('\n'):
  m = re.match(r'\s*case\s*\(?\s*(\w+)\s*\)?\s*:\s*(//.*)?', l)
  if m:
    pend.append(m.group(1))
    c = re.search(r'(2\s*[xX]\s*)?(\d+)\s*parameters\s*([fi ]*)', m.group(2) or '')
    if c: com[m.group(1)] = c.group(3).replace(' ', '') * (2 if c.group(1) else 1)
  m2 = re.search(r"Xsprint\(buf,\s*k,\s*'s',\s*\"(,[a-z]+)\"\)", l)
  if m2:
    for q in pend: xs.setdefault(q, m2.group(1)[1:])
  if re.search(r'\bbreak;', l): pend = []
tipos = {}
for i, ab in enumerate(MAIL):
  k = CLAVE.get(ab, ab)
  tipos[str(i)] = {'abbr': ab, 'types': xs.get(k) or com.get(k) or ''}

# Nombres de los efectos (orden de /fx/N/type), como en X AIR Edit.
NOMBRES = ["Hall Reverb", "Ambience", "Rich Plate Reverb", "Room Reverb", "Chamber Reverb", "Plate Reverb",
  "Vintage Reverb", "Vintage Room", "Gated Reverb", "Reverse Reverb", "Stereo Delay", "3-Tap Delay", "Rhythm Delay",
  "Stereo Chorus", "Stereo Flanger", "Stereo Phaser", "Dimensional Chorus", "Mood Filter", "Rotary Speaker",
  "Tremolo / Panner", "Sub Octaver", "Delay / Chamber", "Chorus / Chamber", "Flanger / Chamber", "Delay / Chorus",
  "Delay / Flanger", "Modulation Delay", "Dual Graphic EQ", "Stereo Graphic EQ", "Dual TrueEQ", "Stereo TrueEQ",
  "Dual De-esser", "Stereo De-esser", "Stereo Xtec EQ1", "Dual Xtec EQ1", "Stereo Xtec EQ5", "Dual Xtec EQ5",
  "Wave Designer", "Precision Limiter", "Stereo Combinator", "Dual Combinator", "Stereo Fair Compressor",
  "M/S Fair Compressor", "Dual Fair Compressor", "Stereo Leisure Compressor", "Dual Leisure Compressor",
  "Stereo Ultimo Compressor", "Dual Ultimo Compressor", "Dual Enhancer", "Stereo Enhancer", "Dual Exciter",
  "Stereo Exciter", "Stereo Imager", "Edison EX1", "Sound Maxer", "Dual Guitar Amp", "Stereo Guitar Amp",
  "Dual Tube Stage", "Stereo Tube Stage", "Dual Pitch Shifter", "Stereo Pitch Shifter"]
assert len(NOMBRES) == 61

# Tipo OSC (i/f) de cada parámetro, del parser de Patrick-Gilles Maillot (XAir_fxparse1.c).
T = {int(k): v['types'] for k, v in tipos.items()}
T[9] = 'f' * 9
T[27] = T[29] = 'f' * 64
T[28] = T[30] = 'f' * 32
T[40] = T[39] * 2
T[43] = 'iffffff' * 2
T[50] = T[51] * 2
T[59] = 'ffffff' * 2
# Datos de Patchbay que no coinciden con el parser: controles genéricos (sin nombres ni unidades).
GENERICOS = {41: 'iffffff', 42: 'iffffff' * 2, 48: 'ffffffffiffffffffi'}

OPC = {
  'factor': ["1/4", "3/8", "1/2", "2/3", "1", "4/3", "3/2", "2", "3"],
  'modo': ["ST", "X", "M"],
  'filtro': ["LP", "HP", "BP", "Notch"],
  'onda': ["TRI", "SIN", "SAW", "SAW-", "RMP", "SQU", "RND"],
  'rango': ["LO", "MID", "HI"],
  'patron': ["1/4", "1/3", "3/8", "1/2", "2/3", "3/4", "1", "1/4X", "1/3X", "3/8X", "1/2X", "2/3X", "3/4X", "1X"],
  'sala': ["AMB", "SML", "LRG"],
  'retardo': ["1", "1/2", "2/3", "3/2"],
  'p1aGraves': ["0 Hz", "30 Hz", "60 Hz", "100 Hz"],
  'p1aAgudos': ["3 kHz", "4 kHz", "5 kHz", "8 kHz", "10 kHz", "12 kHz", "16 kHz"],
  'p1aAten': ["5 kHz", "10 kHz", "20 kHz"],
  'pq5Graves': ["200 Hz", "300 Hz", "500 Hz", "700 Hz", "1 kHz"],
  'pq5Medios': ["200 Hz", "300 Hz", "500 Hz", "700 Hz", "1 kHz", "1,5 kHz", "2 kHz", "3 kHz", "4 kHz", "5 kHz", "7 kHz"],
  'pq5Agudos': ["1,5 kHz", "2 kHz", "3 kHz", "4 kHz", "5 kHz"],
  'cmbRatio': ["1.1", "1.2", "1.3", "1.5", "1.7", "2", "2.5", "3", "3.5", "4", "5", "7", "10", "LIM"],
  'cmbBanda': ["OFF", "Bd1", "Bd2", "Bd3", "Bd4", "Bd5"],
  'cmbMedidor': ["GR", "SBC", "PEAK"],
  'ulcRatio': ["4", "8", "12", "20", "ALL"],
  'voz': ["Femenina", "Masculina"],
  'stms': ["Estéreo", "M/S"],
  'rotVel': ["Lenta", "Rápida"],
  'rotStop': ["Gira", "Parado"],
  'lecModo': ["Comp", "Limit"],
  'onoff': ["Off", "On"],
}

def opciones(i, nombre, mn, mx):
  ab = tipos[str(i)]['abbr']
  base = re.sub(r'\s*[AB]$', '', nombre.strip())
  if base.startswith('Factor') and mx == 8: return 'factor'
  if ab == 'MODD' and base == 'Factor': return 'retardo'
  if ab == 'MODD' and base == 'Rtype': return 'sala'
  if ab == 'DLY' and base == 'Mode': return 'modo'
  if ab == 'FILT' and base == 'Mode': return 'filtro'
  if ab == 'FILT' and base == 'Wave': return 'onda'
  if ab == 'SUB' and base.startswith('Range'): return 'rango'
  if base == 'Pattern': return 'patron'
  if ab in ('P1A', 'P1A2'):
    if base == 'Lo Freq': return 'p1aGraves'
    if base == 'Hi Freq': return 'p1aAgudos'
    if base == 'Atten Fr': return 'p1aAten'
  if ab in ('PQ5', 'PQ5S'):
    if base == 'Lo Freq': return 'pq5Graves'
    if base == 'Mid Freq': return 'pq5Medios'
    if base == 'Hi Freq': return 'pq5Agudos'
  if ab in ('CMB', 'CMB2'):
    if base == 'Ratio': return 'cmbRatio'
    if base == 'SoloBd': return 'cmbBanda'
    if base == 'MeterSel': return 'cmbMedidor'
  if ab in ('ULC', 'ULC2') and base == 'Ratio': return 'ulcRatio'
  if base.startswith('Male'): return 'voz'
  if base in ('M/S', 'In ST/MS', 'Out ST/MS'): return 'stms'
  if base == 'SpeedSW': return 'rotVel'
  if base == 'StopSW': return 'rotStop'
  if ab in ('LEC', 'LEC2') and base.startswith('Mode'): return 'lecModo'
  if mn == 0 and mx == 1: return 'onoff'
  return None

PAL = {
  'Pre Delay': 'Predelay', 'Decay': 'Decaimiento', 'Size': 'Tamaño', 'Damping': 'Amortiguación', 'Damp': 'Amortiguación',
  'Diffusion': 'Difusión', 'Level': 'Nivel', 'Lo Cut': 'Corte graves', 'Hi Cut': 'Corte agudos', 'LC': 'Corte graves',
  'HC': 'Corte agudos', 'Bass Mult': 'Mult. graves', 'Lo Mult': 'Mult. graves', 'Hi Mult': 'Mult. agudos', 'Spread': 'Apertura',
  'Shape': 'Forma', 'Mod Speed': 'Vel. modulación', 'Mod Depth': 'Prof. modulación', 'Mod': 'Modulación', 'Tail Gain': 'Ganancia cola',
  'Attack': 'Ataque', 'Release': 'Liberación', 'Hold': 'Hold', 'Density': 'Densidad', 'Mix': 'Mezcla', 'Time': 'Tiempo',
  'Mode': 'Modo', 'Offset': 'Desfase L/R', 'Feed LC': 'Realim. corte graves', 'Feed HC': 'Realim. corte agudos',
  'Feed L': 'Realim. L', 'Feed R': 'Realim. R', 'Feed': 'Realimentación', 'Feedback': 'Realimentación', 'Speed': 'Velocidad',
  'Depth': 'Profundidad', 'Delay': 'Retardo', 'Delay L': 'Retardo L', 'Delay R': 'Retardo R', 'Depth L': 'Profundidad L',
  'Depth R': 'Profundidad R', 'Phase': 'Fase', 'Gain': 'Ganancia', 'In Gain': 'Ganancia entrada', 'Out Gain': 'Ganancia salida',
  'Threshold': 'Umbral', 'Thresh': 'Umbral', 'Ratio': 'Ratio', 'Knee': 'Rodilla', 'Freeze': 'Congelar', 'Vintage': 'Vintage',
  'Output': 'Salida', 'Echo Left': 'Eco L', 'Echo Right': 'Eco R', 'Echo Fb L': 'Realim. eco L', 'Echo Fb R': 'Realim. eco R',
  'ER Left': 'Primeras refl. L', 'ER Right': 'Primeras refl. R', 'ER Level': 'Nivel primeras refl.', 'ER Level L': 'Nivel refl. L',
  'ER Level R': 'Nivel refl. R', 'Rev Delay': 'Retardo reverb', 'Xover': 'Cruce', 'Dry': 'Señal seca', 'Mono': 'Mono',
  'X-Feed': 'Cruce L/R', 'Base': 'Base', 'Semi': 'Semitonos', 'Cent': 'Cents', 'Pan': 'Panorama', 'Balance': 'Balance',
  'Lo Freq': 'Frec. graves', 'Hi Freq': 'Frec. agudos', 'Mid Freq': 'Frec. medios', 'Lo Gain': 'Graves', 'Hi Gain': 'Agudos',
  'Mid Gain': 'Medios', 'Bass Gain': 'Graves', 'Bass Freq': 'Frec. graves', 'Mid Q': 'Q medios', 'Solo': 'Solo', 'On': 'On',
  'Low': 'Graves', 'High': 'Agudos', 'Drive': 'Drive', 'Even': 'Armónicos pares', 'Odd': 'Armónicos impares',
  'Lvl': 'Nivel', 'Rtype': 'Tipo reverb', 'Serial': 'En serie', 'Range': 'Rango', 'Env Mod': 'Mod. envolvente',
  'Four Pole Enabled': '4 polos', 'Side Chain': 'Side chain', 'Auto Gain': 'Ganancia auto', 'STLink': 'Enlace estéreo',
  'ERLevel': 'Nivel primeras refl.', 'ERLeft': 'Primeras refl. L', 'ERRight': 'Primeras refl. R', 'Auto Rel': 'Liberación auto',
  'Squeeze': 'Squeeze', 'Env Depth': 'Prof. envolvente', 'Env Spd': 'Vel. envolvente', 'Mono Pan': 'Panorama mono', 'Peak': 'Pico', 'Wave': 'Onda', 'Reso': 'Resonancia', 'Stages': 'Etapas', 'Tune': 'Afinación',
  # Los que quedaban en inglés (De-esser, Xtec, rotary, amplis, Combinator…).
  'Male': 'Voz', 'Low (M)': 'Graves (M)', 'High (M)': 'Agudos (M)', 'Low S': 'Graves (S)', 'High S': 'Agudos (S)',
  'Lo Boost': 'Realce graves', 'Lo Atten': 'Atenuación graves', 'Hi Width': 'Ancho agudos', 'Hi Boost': 'Realce agudos',
  'Hi Atten': 'Atenuación agudos', 'Atten Fr': 'Frec. atenuación', 'Transf': 'Transformador', 'Mid Cut': 'Corte medios',
  'Lo Speed': 'Vel. lenta', 'Hi Speed': 'Vel. rápida', 'Accel': 'Aceleración', 'Distance': 'Distancia', 'Stop SW': 'Rotor',
  'Speed SW': 'Velocidad rotor', 'Rise': 'Subida', 'Hi Sv Freq': 'Frec. estante agudos', 'Hi Sv Gain': 'Ganancia estante agudos',
  'Pattern': 'Patrón', 'Gain T': 'Ganancia T', 'Pan T': 'Panorama T', 'Sw': 'Modo', 'M/St': 'Mono/Estéreo',
  'Pre Amp': 'Preamplificador', 'Cabinet': 'Caja', 'Peak Red': 'Reducción de picos', 'Lo Contour': 'Contorno graves',
  'Process': 'Proceso', 'Harmonics': 'Armónicos', 'Shv Gain': 'Ganancia estante', 'Shv Freq': 'Frec. estante', 'Shv Q': 'Q estante',
  'Stereo Pan': 'Panorama estéreo', 'St Spread': 'Apertura estéreo', 'LMFSpread': 'Apertura graves-medios',
  'Cntr Dist': 'Distorsión centro', 'In ST/MS': 'Entrada ST/MS', 'Out ST/MS': 'Salida ST/MS', 'Mod Spin': 'Giro modulación',
  'ERLevel L': 'Nivel refl. L', 'ERLevel R': 'Nivel refl. R', 'Solo Bd': 'Solo banda', 'SBCOn': 'SBC On', 'XOSpc': 'Separación de cruces',
  'Slope': 'Pendiente', 'Meter Sel': 'Medidor', 'Thr Trim': 'Ajuste umbral', 'Gain Trim': 'Ajuste ganancia', 'Bd Lock': 'Bloqueo banda',
  'Oct1A': 'Octava −1 A', 'Oct2A': 'Octava −2 A', 'Oct1B': 'Octava −1 B', 'Oct2B': 'Octava −2 B', 'Lo Atten A': 'Atenuación graves A',
}

def humano(n):
  n = n.strip()
  suf = ''
  m = re.match(r'^(.*?)(\s*)([ABC]|\d)$', n)
  if m and (m.group(2) or re.search(r'[a-z]$', m.group(1))) and len(m.group(1)) > 1:
    n, suf = m.group(1).strip(), ' ' + m.group(3)
  s = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', n)
  s = re.sub(r'\bE R\b', 'ER', s).replace('Echo Fb', 'Echo Fb').replace('Lo Cut', 'Lo Cut')
  s = re.sub(r'\s+', ' ', s)
  m = re.match(r'^Band(\d)(Thr Trim|Gain Trim|Bd Lock)$', s)
  if m: return 'Banda %s: %s' % (m.group(1), {'Thr Trim': 'ajuste umbral', 'Gain Trim': 'ajuste ganancia', 'Bd Lock': 'bloqueo'}[m.group(2)]) + suf
  return PAL.get(s, s) + suf

GEQ = ["20", "25", "31.5", "40", "50", "63", "80", "100", "125", "160", "200", "250", "315", "400", "500", "630", "800",
       "1k", "1k25", "1k6", "2k", "2k5", "3k15", "4k", "5k", "6k3", "8k", "10k", "12k5", "16k", "20k"]

def num(x):
  return int(x) if float(x).is_integer() else float(x)

out = []
for i, e in enumerate(fx):
  ty = GENERICOS.get(i) or T[i]
  if i in GENERICOS:
    out.append({'id': tipos[str(i)]['abbr'], 'n': NOMBRES[i], 'g': 1, 'p': [['Parámetro %d' % (k + 1), 0, 1, 0, '', c, None] for k, c in enumerate(ty)]})
    continue
  ps = e['parameters']
  assert len(ps) == len(ty), (i, len(ps), len(ty))
  lista = []
  geq = i in (27, 28, 29, 30)
  for k, p in enumerate(ps):
    nombre = p['parameterName']
    if geq:
      banda = k % 32
      lado = (' ' + 'AB'[k // 32]) if i in (27, 29) else ''
      nombre = ('Nivel' if banda == 31 else GEQ[banda] + ' Hz') + lado
    else:
      nombre = humano(nombre)
    o = opciones(i, p['parameterName'], p['minimum'], p['maximum']) if ty[k] == 'i' else None
    lista.append([nombre, num(p['minimum']), num(p['maximum']), p['steps'], p['unit'], ty[k], o])
  out.append({'id': tipos[str(i)]['abbr'], 'n': NOMBRES[i], 'p': lista})

FAM = [["Reverberación", 0, 9], ["Retardo", 10, 12], ["Modulación", 13, 20], ["Combinados", 21, 26],
       ["Ecualizadores y de-esser", 27, 36], ["Dinámica", 37, 47], ["Color y otros", 48, 60]]

cab = '''// Efectos de la XR18: los 61 tipos de /fx/N/type (en orden) y los parámetros /fx/N/par/01..64 de cada uno.
// ARCHIVO GENERADO: no editar a mano.
//
// Fuentes:
//  · Orden de los tipos, tipo OSC (i/f) de cada parámetro y nombres de las opciones: X32-Behringer de
//    Patrick-Gilles Maillot (XAirSetScene.h y XAir_fxparse1.c), https://github.com/pmaillot/X32-Behringer
//  · Nombres, rangos, escala y unidades: Patchbay de Jannes Ströhlein (fxparams.json),
//    https://github.com/JannesStroehlein/Patchbay. Licencia MIT:
//      Copyright (c) 2024 Jannes Ströhlein. Permission is hereby granted, free of charge, to any person obtaining a
//      copy of this software and associated documentation files, to deal in the Software without restriction,
//      subject to the following condition: the above copyright notice and this permission notice shall be included
//      in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY.
//  Sin comprobar todavía con la consola: herramientas/probar-consola.js lo compara con la XR18.
//
// Cada parámetro: [nombre, mín, máx, pasos (negativo = escala logarítmica), unidad, tipo OSC 'f'|'i', opciones].
// Los 'f' van normalizados 0..1 en la consola; los 'i' son enteros (índice de la opción, o mín..máx).
// g: 1 = datos sin confirmar en las fuentes: controles genéricos.
'''

js = cab + '''(function (raiz, crear) {
  if (typeof module === 'object' && module.exports) module.exports = crear();
  else raiz.XREfectos = crear();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TIPOS = ''' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ''';
  const OPC = ''' + json.dumps(OPC, ensure_ascii=False, separators=(',', ':')) + ''';
  const FAMILIAS = ''' + json.dumps(FAM, ensure_ascii=False) + ''';
  const PARAMS = 64;
  const GEQ_BANDAS = ''' + json.dumps(GEQ) + ''';
  const ES_GEQ = (t) => t >= 27 && t <= 30;

  // Tipo OSC del parámetro n (1..64) del efecto t; null si no se sabe.
  function tipoOsc(t, n) {
    const p = TIPOS[t] && TIPOS[t].p[n - 1];
    return p ? p[5] : null;
  }
  // Valor real a partir del valor OSC (0..1 si es 'f'; entero si es 'i').
  function valor(p, x) {
    if (p[5] === 'i') return Math.round(x);
    const [, mn, mx, pasos] = p;
    if (mx === mn) return x;
    let v = pasos < 0 && mn > 0 ? mn * Math.pow(mx / mn, x) : mn + (mx - mn) * x;
    const n = Math.abs(pasos);
    if (n > 1 && pasos > 0) v = mn + Math.round(((v - mn) / (mx - mn)) * (n - 1)) * ((mx - mn) / (n - 1));
    return v;
  }
  // Valor OSC a partir del valor real.
  function osc(p, v) {
    if (p[5] === 'i') return Math.round(v);
    const [, mn, mx, pasos] = p;
    if (mx === mn) return 0;
    const x = pasos < 0 && mn > 0 ? Math.log(v / mn) / Math.log(mx / mn) : (v - mn) / (mx - mn);
    return Math.max(0, Math.min(1, x));
  }
  function decimales(p, v) {
    const [, mn, mx, pasos] = p;
    if (pasos > 1) { const paso = (mx - mn) / (pasos - 1); return paso < 0.1 ? 2 : paso < 1 ? 1 : 0; }
    const a = Math.abs(v);
    return a < 10 ? 2 : a < 100 ? 1 : 0;
  }
  // Texto para mostrar (con unidad).
  function texto(p, x) {
    if (x === undefined || x === null) return '—';
    if (p[6]) { const o = OPC[p[6]]; const i = Math.round(x); return o && o[i] !== undefined ? o[i] : String(i); }
    if (p[5] === 'i') return String(Math.round(x));
    if (p[1] === 0 && p[2] === 1 && p[3] === 0) return Math.round(x * 100) + ' %'; // genérico
    const v = valor(p, x), u = p[4];
    if (u === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : v < 10 ? v.toFixed(2) + ' Hz' : Math.round(v) + ' Hz';
    const t = v.toFixed(decimales(p, v));
    return (u === 'dB' && v > 0 ? '+' : '') + t + (u ? ' ' + u : '');
  }
  const nombre = (t) => (TIPOS[t] ? TIPOS[t].n : 'FX ' + t);
  const familia = (t) => { const f = FAMILIAS.find(([, a, b]) => t >= a && t <= b); return f ? f[0] : ''; };
  return { TIPOS, OPC, FAMILIAS, PARAMS, GEQ_BANDAS, ES_GEQ, tipoOsc, valor, osc, texto, nombre, familia };
});
'''
open(OUT, 'w').write(js)
print('ok', len(out), sum(len(t['p']) for t in out), 'parámetros')
