'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { RAIZ } = require('./entorno');
const lee = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const js = [...fs.readdirSync(RAIZ), ...fs.readdirSync(path.join(RAIZ, 'public')).map((f) => 'public/' + f)].filter((f) => f.endsWith('.js'));

test('todos los .js compilan', () => { for (const f of js) new vm.Script(lee(f).replace(/^#!.*/, ''), { filename: f }); });

test('ningún control ha quedado detrás de un comentario', () => { // pasó con la ganancia del compresor (1.1.0 y 1.2.0)
  const mal = lee('public/tecnico.js').split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\S.*\/\/ .*\b(param|toggle|choice|rowOf)\(.*\),?\s*$/.test(l));
  assert.deepStrictEqual(mal, []);
});

test('comparación de versiones', () => {
  const { cmpVer } = require('../actualizar');
  assert.ok(cmpVer('1.10.0', '1.9.9') > 0); assert.ok(cmpVer('1.2.0', '1.2.1') < 0); assert.strictEqual(cmpVer('v1.2.0', '1.2.0'), 0);
});

test('las traducciones conservan los huecos {} y {*}', () => {
  const caja = { window: {}, document: { documentElement: {} } }; caja.window.window = caja.window;
  const pares = [...lee('public/idioma-en.js').matchAll(/^\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"),?\s*$/gm)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]);
  assert.ok(pares.length > 800, `solo ${pares.length} traducciones leídas`);
  const n = (t) => (t.match(/\{\*?\}/g) || []).length;
  assert.deepStrictEqual(pares.filter(([a, b]) => n(b) > n(a)), []);
});

test('perfil del bombo: con pegada propone más que el suave', () => {
  const A = require('../analizador');
  const f = Array.from({ length: 100 }, (_, i) => 20 * Math.pow(1000, i / 99));
  const esp = f.map((x) => -30 - 12 * Math.abs(Math.log2(x / 65)) * 0.5 + (x > 250 && x < 500 ? 6 : 0));
  const niveles = Array.from({ length: 80 }, (_, i) => (i % 10 < 2 ? -10 : -45));
  const suma = (perfil) => { const r = A.asistente('/ch/01', perfil, esp, niveles, {}); assert.ok(!r.error, r.error); return r.cambios.filter((c) => /\/eq\/\d\/g$/.test(c.addr)).reduce((s, c) => s + Math.abs(c.value * 30 - 15), 0); };
  assert.ok(suma('bombo') > suma('bombo-suave') + 4);
});

test('0 dB en la ley del fader', () => {
  const m = lee('public/comun.js').match(/const UNIDAD = ([\d.]+)/);
  assert.strictEqual(Number(m[1]), 0.75);
});
