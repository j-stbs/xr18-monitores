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
  await t.test('faders de los buses: técnico y músico', async () => {
    const m = { 'X-Disp': 'm'.repeat(24) };
    for (let b = 1; b <= 6; b++) { const a = `/bus/${b}/mix/fader`; assert.strictEqual((await pon(a, 0.3 + b / 20)).status, 204, a); }
    assert.strictEqual((await e.post('api/mezcla', { accion: 'elegir', mix: 3 }, m)).status, 200);
    assert.strictEqual((await pon('/bus/3/mix/fader', 0.6, {}, m)).status, 204); assert.strictEqual((await pon('/bus/4/mix/fader', 0.6, {}, m)).status, 403);
    const consola = () => [1, 2, 3, 4, 5, 6].map((b) => Number([...e.sim.texto.matchAll(new RegExp(`SET /bus/${b}/mix/fader (\\S+)`, 'g'))].at(-1)?.[1]));
    const quiero = [0.35, 0.4, 0.6, 0.5, 0.55, 0.6];
    assert.ok(await hasta(() => consola().every((v, i) => cerca(v, quiero[i])), 3000), `la consola recibió ${consola()}`);
  });
  await t.test('ring-out: sube con el analizador y se para, bajando el fader, si deja de llegar', { skip: process.platform === 'win32' }, async () => {
    const ro = async () => { const p = await e.pantalla(); p.cerrar(); return p.init.acoples.ringout; };
    await pon('/bus/4/mix/fader', 0.5); await espera(200);
    assert.strictEqual((await e.post('api/acoples', { accion: 'ringout', salida: 'b4', auto: true })).status, 204);
    try {
      assert.ok(await hasta(async () => (await ro()).actual > -8.5, 8000), 'no sube con el analizador en marcha');
      e.sim.kill('SIGSTOP'); const antes = (await ro()).actual;
      let max = antes; const r = await hasta(async () => { const x = await ro(); max = Math.max(max, x.actual); return x.fase === 'fin' && x; }, 4000);
      assert.ok(r, 'siguió en marcha sin analizador'); assert.strictEqual(r.motivo, 'sin-datos'); assert.ok(max <= antes + 1.1, `subió a ciegas de ${antes} a ${max}`);
      await espera(1500);
    } finally { e.sim.kill('SIGCONT'); }
    const ultimo = () => Number([...e.sim.texto.matchAll(/SET \/bus\/4\/mix\/fader (\S+)/g)].at(-1)?.[1]);
    await espera(1500); assert.ok(cerca(ultimo(), 0.5), `la consola quedó en ${ultimo()}`);
    await e.post('api/acoples', { accion: 'ringout-cerrar' });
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
