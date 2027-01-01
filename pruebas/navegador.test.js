'use strict';
const test = require('node:test'), assert = require('node:assert');
const { levantar, espera, hasta } = require('./entorno');
const { abrir, disponible } = require('./chrome');

// Red mala: cada cambio tarda un tiempo distinto en salir, y con __corte no sale ninguno.
const RED = `(()=>{const f=window.fetch;window.__lento=0;window.__corte=false;window.fetch=async(u,o)=>{if(String(u)==='api/set'){if(window.__lento)await new Promise(r=>setTimeout(r,Math.random()*window.__lento));if(window.__corte)throw new TypeError('red');}return f(u,o)}})();`;
const nivel = (c) => `/ch/${String(c).padStart(2, '0')}/mix/03/level`;

test('navegador', { skip: disponible ? false : 'hace falta Chrome y Node.js 22 o posterior' }, async (t) => {
  const e = await levantar(), N = await abrir(e.url, { antes: RED });
  t.after(async () => { await N.cerrar(); await e.cerrar(); });
  const { ev, clic } = N, val = (a) => ev(`XR.S.state['${a}']`), cerca = (a, b, m = 0.003) => Math.abs(a - b) < m;
  await N.ir('tecnico');

  await t.test('con la red lenta, cada fader acaba donde se dejó', async () => {
    await ev('window.__lento=250');
    for (let c = 1; c <= 12; c++) await ev(`(async()=>{for(let k=0;k<=12;k++){XR.send('${nivel(c)}',.1+k*.04);await new Promise(r=>setTimeout(r,42))}})()`);
    await espera(1500); await ev('window.__lento=0');
    const s = await e.estado();
    for (let c = 1; c <= 12; c++) { assert.ok(cerca(s[nivel(c)], 0.58), `canal ${c}: ${s[nivel(c)]}`); assert.ok(cerca(await val(nivel(c)), 0.58)); }
  });
  await t.test('un corte corto se recupera solo; uno largo devuelve la pantalla a lo real', async () => {
    const a = nivel(1), b = nivel(2);
    await ev(`window.__corte=true;XR.send('${a}',.8)`); await espera(1500); await ev('window.__corte=false');
    assert.ok(await hasta(async () => cerca((await e.estado())[a], 0.8), 3000), 'no se reintentó');
    await ev(`window.__corte=true;XR.send('${b}',.9)`); await espera(7600); await ev('window.__corte=false'); await espera(700);
    assert.ok(cerca((await e.estado())[b], 0.58), 'se aplicó tarde'); assert.ok(cerca(await val(b), 0.58), 'la pantalla quedó distinta de la consola');
  });

  const barra = (txt) => `[...document.querySelectorAll('.tabbody .prm')].filter(p=>p.offsetParent&&p.firstChild.textContent.includes(${JSON.stringify(txt)}))[0].querySelector('.hs')`;
  const pregunta = async (que) => { // la ventanita se ve y se puede pulsar, también dentro de una ficha
    const p = await ev("(()=>{const b=document.querySelector('.unidad .si');if(!b)return null;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,ok:b.contains(document.elementFromPoint(x,y))}})()");
    assert.ok(p, `${que}: no pregunta`); assert.ok(p.ok, `${que}: la pregunta queda tapada`);
    await N.raton('mousePressed', p.x, p.y); await N.raton('mouseReleased', p.x, p.y); await espera(150);
  };
  const cero = async (que, donde, addr, f0, { pide = false, desde = 0.62, dedo = false } = {}) => {
    await ev(`XR.send('${addr}',${desde})`); await espera(60);
    await N.doble(await N.caja(donde), dedo);
    if (pide) { assert.ok(cerca(await val(addr), desde, 0.02), `${que}: cambió sin preguntar`); await pregunta(que); }
    assert.ok(cerca(await val(addr), f0), `${que}: quedó en ${await val(addr)}, no en ${f0}`);
  };
  await t.test('doble toque: 0 dB en toda la app', async () => {
    const tira = "[...document.querySelectorAll('.strip')].filter(x=>x.offsetParent)[0].querySelector('.track')";
    await cero('fader de la mesa', tira, '/ch/01/mix/fader', 0.75, { pide: true });
    await cero('fader de la mesa con el dedo', tira, '/ch/01/mix/fader', 0.75, { pide: true, dedo: true });
    await clic('.strip .scribble', ''); await ev("document.getElementById('chDlg').close()");
    await ev("[...document.querySelectorAll('.strip .scribble')].filter(b=>b.offsetParent)[0].click()"); await espera(200);
    await cero('fader lateral de la ficha', "document.querySelector('#chDlg .chside .track')", '/ch/01/mix/fader', 0.75, { pide: true });
    await cero('Canal: fader', barra('Fader'), '/ch/01/mix/fader', 0.75, { pide: true });
    await cero('Canal: panorama', barra('Panorama'), '/ch/01/mix/pan', 0.5);
    await cero('Canal: envío a la mezcla 3', barra('3 · '), nivel(1), 0.75, { pide: true });
    await cero('Canal: ajuste USB', barra('Ajuste USB'), '/ch/01/preamp/rtntrim', 0.5);
    await cero('Canal: ganancia', barra('Ganancia'), '/headamp/01/gain', 12 / 72, { pide: true, desde: 0.5 });
    await clic('#chDlg .tabs button', 'EQ');
    const alto = (n) => ev(`(()=>{const r=document.querySelector('#chDlg .reschips'),c=[];for(let i=0;i<${n};i++)for(const k of['reschip','tg']){const b=document.createElement('button');b.className=k;b.textContent='1.25 kHz +9 dB Cortar';r.append(b);c.push(b)}const s=r.offsetHeight+' '+(r.scrollHeight<=r.clientHeight);c.forEach(b=>b.remove());return s})()`);
    assert.strictEqual(await alto(6), await alto(0), 'las resonancias mueven los controles de la EQ');
    await cero('EQ: ganancia', barra('Ganancia'), '/ch/01/eq/1/g', 0.5);
    await ev("XR.send('/ch/01/eq/2/type',2);XR.send('/ch/01/eq/2/f',.5);XR.send('/ch/01/eq/2/g',.7)"); await espera(400);
    const pt = await ev("(()=>{const c=document.querySelector('#chDlg canvas.eq');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect(),p=c._pts.find(p=>p.n===2);return {x:r.x+p.x,y:r.y+p.y}})()");
    await N.doble(pt); assert.ok(cerca(await val('/ch/01/eq/2/g'), 0.5), 'punto de la curva de EQ'); assert.ok(cerca(await val('/ch/01/eq/2/f'), 0.5), 'el doble toque movió la frecuencia');
    await clic('#chDlg .tabs button', 'Compresor'); await cero('Compresor: compensación', barra('Ganancia'), '/ch/01/dyn/mgain', 0, { desde: 0.4 });
    await cero('Compresor: umbral', barra('Umbral'), '/ch/01/dyn/thr', 1, { pide: true });
    await ev("document.getElementById('chDlg').close()");
    // Efecto con una perilla en dB (Graphic EQ u otro): se busca en el tipo que tenga el FX 1; si no hay, se cambia.
    const k = await ev("(async()=>{const T=XREfectos.TIPOS;const i=T.findIndex(x=>x.p.some(p=>p[4]==='dB'&&p[1]<0&&p[2]>0&&p[5]==='f')&&x.p.length<12);XR.send('/fx/1/type',i);await new Promise(r=>setTimeout(r,2500));return T[i].p.findIndex(p=>p[4]==='dB'&&p[1]<0&&p[2]>0)})()");
    await ev("document.getElementById('btnTools').click()"); await clic('#toolsMenu button', 'Efectos'); await espera(400);
    await ev(`XR.send('/fx/1/par/${String(k + 1).padStart(2, '0')}',.3)`); await espera(100);
    await N.doble(await N.caja("[...document.querySelectorAll('#chDlg .knd')].find(d=>/0 dB/.test(d.title))"));
    const f0 = await ev(`(()=>{const T=XREfectos.TIPOS[XR.S.state['/fx/1/type']];return [XREfectos.osc(T.p[${k}],0),XR.S.state['/fx/1/par/${String(k + 1).padStart(2, '0')}'],!!document.querySelector('.unidad')]})()`);
    if (f0[2]) await pregunta('perilla'); else assert.ok(cerca(f0[0], f0[1], 0.02), `perilla del efecto: ${f0}`);
    await ev("document.getElementById('chDlg').close()");
  });

  await t.test('abrir y cerrar fichas no acumula memoria', async () => {
    await espera(500); const antes = await ev('XR.vigilados()');
    await ev("(async()=>{const n=[...document.querySelectorAll('.strip .scribble')].filter(b=>b.offsetParent),d=document.getElementById('chDlg');for(let i=0;i<40;i++){n[i%5].click();const t=[...d.querySelectorAll('.tabs button')];t[i%t.length].click();await new Promise(r=>setTimeout(r,15));d.close()}})()"); await espera(300);
    const despues = await ev('XR.vigilados()'); assert.ok(despues <= antes + 5, `de ${antes} a ${despues}`);
  });
  await t.test('canal a valores de fábrica desde su ficha, y deshacer', async () => {
    const a = '/ch/02/eq/1/g', antes = await val(a), nombre = await val('/ch/02/config/name');
    await ev("[...document.querySelectorAll('.strip .scribble')].filter(b=>b.offsetParent)[1].click()"); await espera(200);
    await clic('#chDlg .cpbtn', 'De fábrica'); await clic('#nameDlg .tg', 'Fader');
    await clic('#nameDlg button', 'Restaurar lo marcado');
    const dice = (t) => hasta(() => ev(`document.querySelector('#nameDlg [role=status]').textContent.includes('${t}')`), 8000);
    assert.ok(await dice('Hecho'), await ev("document.querySelector('#nameDlg [role=status]').textContent"));
    assert.ok(cerca(await val(a), 0.5)); assert.strictEqual(await val('/ch/02/config/name'), ''); assert.ok(await val('/ch/02/mix/fader') > 0.1, 'bajó el fader sin estar marcado');
    await clic('#nameDlg button', 'Deshacer'); assert.ok(await dice('Deshecho')); assert.ok(cerca(await val(a), antes)); assert.strictEqual(await val('/ch/02/config/name'), nombre);
    await ev("document.getElementById('nameDlg').close();document.getElementById('chDlg').close()");
  });
  await t.test('pantalla completa sin permiso: avisa; y el PIN no es un campo de contraseña', async () => {
    await ev("document.documentElement.requestFullscreen=()=>Promise.reject(new Error('no'));document.getElementById('btnFs').click()"); await espera(200);
    assert.match(await ev("document.querySelector('dialog.pregunta')?.textContent||''"), /pantalla completa/); await ev("document.querySelector('dialog.pregunta').close()");
    await ev("document.getElementById('btnOut').click()"); await espera(150);
    const p = await ev("(()=>{const i=document.querySelector('.pinbox input');return [i.type,i.autocomplete,getComputedStyle(i).webkitTextSecurity]})()"); assert.deepStrictEqual(p, ['text', 'off', 'disc']);
    await ev("(()=>{const i=document.querySelector('.pinbox input');i.value='246813';i.form.requestSubmit()})()");
    assert.ok(await hasta(() => ev("!!document.querySelector('.strip .scribble')"), 4000), 'no entra con el PIN');
  });
  await t.test('en inglés no queda español a la vista', async () => {
    await ev("localStorage.setItem('idioma','en')"); await N.cmd('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('idioma','en')" }); await N.ir('tecnico');
    await ev("[...document.querySelectorAll('.strip .scribble')].filter(b=>b.offsetParent)[0].click()"); await espera(300);
    for (const n of [0, 1, 2, 3, 4, 6]) {
      await ev(`document.querySelectorAll('#chDlg .tabs button')[${n}].click()`); await espera(250);
      const es = await ev("document.querySelector('#chDlg .tabbody').innerText.match(/(ganancia|umbral|envíos|salida|entrada|doble toque|arrastra|mezclas)/gi)"); assert.strictEqual(es, null, `pestaña ${n}: ${es}`);
    }
  });
  await t.test('músico en el móvil: doble toque en su mezcla', async () => {
    await N.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await N.cmd('Page.addScriptToEvaluateOnNewDocument', { source: "localStorage.setItem('idioma','es');sessionStorage.removeItem('xr-pin')" });
    await N.ir('?mix=3', "typeof XR!=='undefined'&&!!document.querySelector('.track,.htrack')||(document.querySelectorAll('.pick button')[1]?.click(),false)");
    const donde = "[...document.querySelectorAll('.strip .track,.hrow .htrack')].find(x=>x.offsetParent)";
    await N.doble(await N.caja(donde), true);
    if (await ev("!!document.querySelector('.unidad')")) await pregunta('fader del músico'); // si ya estaba a 0 dB no pregunta
    const db = await ev(`${donde}.closest('.strip,.hrow').querySelector('.db').textContent`); assert.match(db, /^[+−-]?0(\.0)?$/);
  });
  assert.deepStrictEqual(N.errores, []);
});
