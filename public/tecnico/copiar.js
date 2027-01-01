// Copiar ajustes de un canal a otros.
import { ui } from './estado.js';
import { rowOf } from './controles.js';

const { S, el, $, pad2 } = XR;

// Copiar ajustes de un canal a otros (p. ej. VOX 1 → VOX 2-4). Cada canal de destino guarda su «Deshacer».
const COPIA = [
  ['hpf', 'Paso alto', /\/preamp\/hp[a-z]*$/],
  ['gate', 'Gate', /\/gate\/[a-z]+$/],
  ['eq', 'EQ', /\/eq\/(on|[1-4]\/[a-z]+)$/],
  ['dyn', 'Compresor', /\/dyn\/([a-z]+|filter\/(on|type|f))$/],
];
const copiaQue = new Set(['hpf', 'eq', 'dyn']);
let copiaHecha = null; // { de, a: [canales], que } la última copia, para deshacerla desde el diálogo
// «VOX 1», «Vox2», «Over L», «Teclado R» → «vox», «over», «teclado»: los de la misma familia se proponen marcados.
const raiz = (n) => String(n || '').toLowerCase().replace(/(\s+[lr]|[\s._-]*\d+)+$/, '').trim();
export const openCopiar = (ch, marcados) => XR.ambito('nombre', () => pintarCopiar(ch, marcados));
function pintarCopiar(ch, marcados) {
  const dlg = $('nameDlg');
  ui.reabrirNombre = () => openCopiar(ch, marcados);
  dlg.innerHTML = '';
  const src = '/ch/' + pad2(ch);
  const chs = S.strips.filter((x) => x.kind === 'ch');
  const nombreDe = (n) => XR.stripName(chs.find((x) => x.id === 'ch' + pad2(n)) || { label: 'Canal ' + n });
  const yo = raiz(nombreDe(ch));
  if (!marcados) marcados = new Set(yo.length >= 2 ? chs.map((x) => Number(x.id.slice(2))).filter((n) => n !== ch && raiz(nombreDe(n)) === yo) : []);
  const f = el('form', 'grpform');
  f.method = 'dialog';
  const que = el('div', 'row wrap');
  for (const [k, t] of COPIA) {
    const b = el('button', 'tg' + (copiaQue.has(k) ? ' on' : ''), t);
    b.type = 'button';
    b.onclick = () => { copiaQue.has(k) ? copiaQue.delete(k) : copiaQue.add(k); b.classList.toggle('on', copiaQue.has(k)); pinta(); };
    que.append(b);
  }
  const grid = el('div', 'miembros');
  for (const x of chs) {
    const n = Number(x.id.slice(2));
    const b = el('button', 'mb' + (marcados.has(n) ? ' on' : '') + (n === ch ? ' src' : ''));
    b.type = 'button';
    b.style.setProperty('--c', XR.colorOf(XR.stripColor(x)).c);
    b.append(el('small', '', n === ch ? 'Origen' : 'Canal ' + n), el('span', '', XR.stripName(x)));
    b.disabled = n === ch;
    b.onclick = () => { marcados.has(n) ? marcados.delete(n) : marcados.add(n); b.classList.toggle('on', marcados.has(n)); pinta(); };
    grid.append(b);
  }
  const go = el('button', 'primary', 'Copiar');
  const undo = el('button', '', 'Deshacer la copia');
  const ok = el('button', '', 'Cerrar');
  go.type = undo.type = 'button';
  const res = el('p', 'note');
  const cambiosPara = (n) => {
    const dst = '/ch/' + pad2(n), regs = COPIA.filter(([k]) => copiaQue.has(k)).map((c) => c[2]);
    return Object.keys(S.state).filter((a) => a.startsWith(src + '/') && regs.some((r) => r.test(a.slice(src.length))))
      .map((a) => ({ addr: dst + a.slice(src.length), value: S.state[a] }));
  };
  const pinta = () => {
    go.disabled = !marcados.size || !copiaQue.size;
    go.textContent = marcados.size ? `Copiar a ${marcados.size} ${marcados.size === 1 ? 'canal' : 'canales'}` : 'Copiar';
    undo.hidden = !(copiaHecha && copiaHecha.de === ch);
  };
  const lista = (ns) => ns.map(nombreDe).join(', ');
  go.onclick = async () => {
    const a = [...marcados].sort((x, y) => x - y), qu = COPIA.filter(([k]) => copiaQue.has(k)).map((c) => (c[1] === 'EQ' ? c[1] : c[1].toLowerCase()));
    go.disabled = true;
    const r = await Promise.all(a.map((n) => XR.post('api/aplicar', { canal: n, cambios: cambiosPara(n) })));
    const bien = a.filter((_, i) => r[i]?.ok);
    copiaHecha = bien.length ? { de: ch, a: bien } : null;
    const y = qu.length > 1 ? qu.slice(0, -1).join(', ') + ' y ' + qu.at(-1) : qu[0];
    res.textContent = bien.length ? `Copiado ${y} de ${nombreDe(ch)} a ${lista(bien)}. Va a la EQ que suena en cada canal (EQ 1 o EQ 2). Cada canal se puede deshacer aquí o en su asistente.` : 'No se pudo copiar.';
    if (bien.length < a.length) res.textContent += ` Falló en ${lista(a.filter((n) => !bien.includes(n)))}.`;
    pinta();
  };
  undo.onclick = async () => {
    if (!copiaHecha) return;
    await Promise.all(copiaHecha.a.map((n) => XR.post('api/deshacer', { canal: n })));
    res.textContent = `Deshecho en ${lista(copiaHecha.a)}.`;
    copiaHecha = null;
    pinta();
  };
  f.append(el('h2', '', 'Copiar ajustes de ' + nombreDe(ch)), el('h4', 'sub', 'Qué copiar'), que,
    el('h4', 'sub', 'A qué canales'), grid,
    el('p', 'note', 'No se copian la ganancia ni el phantom (dependen de cada micrófono). Los canales con el mismo nombre (VOX 1, VOX 2…) llegan marcados.'),
    res, rowOf(undo, go, ok));
  f.lastChild.classList.add('end');
  dlg.append(f);
  pinta();
  if (!dlg.open) dlg.showModal();
}
