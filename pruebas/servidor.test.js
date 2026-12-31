'use strict';
const test = require('node:test'), assert = require('node:assert'), zlib = require('zlib'), http = require('http');
const { levantar, espera, hasta } = require('./entorno');

test('servidor con el simulador', async (t) => {
  const e = await levantar();
  t.after(() => e.cerrar());
  const cerca = (a, b) => Math.abs(a - b) < 0.002;
  const pon = (addr, value, mas, cab) => e.post('api/set', { addr, value, ...mas }, cab);

  await t.test('el técnico cambia un fader y sin PIN no se puede', async () => {
    assert.strictEqual((await pon('/ch/01/mix/fader', 0.5)).status, 204);
    assert.ok(cerca((await e.estado())['/ch/01/mix/fader'], 0.5));
    assert.strictEqual((await pon('/ch/01/mix/fader', 0.9, {}, {})).status, 403);
    assert.ok(cerca((await e.estado())['/ch/01/mix/fader'], 0.5));
  });
  await t.test('un cambio atrasado no pisa a otro más nuevo', async () => {
    const p = await e.pantalla('cid=orden1&d=' + 'o'.repeat(24)), cab = { 'X-Pin': '246813', 'X-Cid': 'orden1' };
    await pon('/ch/02/mix/fader', 0.7, { n: 20 }, cab);
    await pon('/ch/02/mix/fader', 0.3, { n: 19 }, cab);
    assert.ok(cerca((await e.estado())['/ch/02/mix/fader'], 0.7));
    await pon('/ch/02/mix/fader', 0.4, { n: 21 }, cab);
    assert.ok(cerca((await e.estado())['/ch/02/mix/fader'], 0.4));
    p.cerrar();
  });
  await t.test('salida al Main, ganancia del compresor y enlace estéreo', async () => {
    for (const [a, v] of [['/ch/03/mix/lr', 0], ['/ch/03/dyn/mgain', 0.25], ['/ch/03/preamp/rtntrim', 0.75]]) { assert.strictEqual((await pon(a, v)).status, 204, a); assert.ok(cerca((await e.estado())[a], v), a); }
    await pon('/config/chlink/5-6', 1); await espera(200); await pon('/ch/05/mix/fader', 0.33);
    assert.ok(await hasta(async () => cerca((await e.estado())['/ch/06/mix/fader'], 0.33), 4000), 'el canal enlazado no lo siguió');
    await pon('/config/chlink/5-6', 0);
  });
  await t.test('direcciones y cuerpos inválidos no lo tumban', async () => {
    assert.strictEqual((await pon('/inventada', 1)).status, 403);
    for (const c of [null, [], 5, { addr: {} }, { addr: '/ch/01/mix/fader', value: null }]) assert.ok((await e.post('api/set', c)).status >= 400);
    for (const r of ['api/acoples', 'api/escenas', 'api/vista', 'api/grupos', 'api/mensaje', 'api/reduccion', 'api/actualizacion', 'api/mezcla']) await e.post(r, null).then((x) => x.arrayBuffer());
    assert.strictEqual(e.srv.exitCode, null); assert.ok((await fetch(e.url + 'api/servidor')).ok);
  });
  await t.test('archivos comprimidos, y 304 si no han cambiado', async () => {
    const pide = (ruta, headers) => new Promise((ok) => http.get(e.url + ruta, { headers }, (r) => { const b = []; r.on('data', (d) => b.push(d)).on('end', () => ok({ s: r.statusCode, h: r.headers, b: Buffer.concat(b) })); }));
    const a = await pide('tecnico.js', {}), z = await pide('tecnico.js', { 'Accept-Encoding': 'gzip, deflate' });
    assert.strictEqual(z.h['content-encoding'], 'gzip'); assert.ok(z.b.length < a.b.length / 2); assert.ok(zlib.gunzipSync(z.b).equals(a.b));
    const n = await pide('tecnico.js', { 'If-None-Match': a.h.etag }); assert.strictEqual(n.s, 304); assert.strictEqual(n.b.length, 0);
    assert.strictEqual((await pide('no-existe.js', {})).s, 404); assert.strictEqual((await pide('..%2fserver.js', {})).s >= 400, true);
  });
});
