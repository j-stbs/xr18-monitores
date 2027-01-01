// Editor de grupos de canales y nombres de los grupos de mute.
import { rowOf } from './controles.js';

const { S, el, $ } = XR;

$('btnGroups').onclick = () => {
  const dlg = $('grpDlg');
  let grupos = S.grupos.map((g) => ({ nombre: g.nombre, ids: [...g.ids] }));
  const mutes = [...S.muteNombres];
  const draw = () => {
    dlg.innerHTML = '';
    const f = el('form');
    f.onsubmit = (e) => e.preventDefault();
    const names = el('div', 'gnames');
    grupos.forEach((g, i) => {
      const r = el('div', 'r');
      const inp = el('input');
      inp.type = 'text'; inp.value = g.nombre; inp.maxLength = 24;
      inp.oninput = () => (g.nombre = inp.value);
      const del = el('button', '', 'Quitar');
      del.type = 'button';
      del.onclick = () => { grupos.splice(i, 1); draw(); };
      r.append(inp, del);
      names.append(r);
    });
    const add = el('button', '', '+ Añadir grupo');
    add.type = 'button';
    add.onclick = () => { grupos.push({ nombre: 'Grupo ' + (grupos.length + 1), ids: [] }); draw(); };
    const list = el('div', 'glist');
    for (const s of S.strips) {
      const r = el('label', 'r');
      const sel = el('select');
      sel.append(new Option('— Otros —', '-1'));
      grupos.forEach((g, i) => sel.append(new Option(g.nombre, String(i))));
      sel.value = String(grupos.findIndex((g) => g.ids.includes(s.id)));
      sel.onchange = () => {
        grupos.forEach((g) => (g.ids = g.ids.filter((x) => x !== s.id)));
        const gi = Number(sel.value);
        if (gi >= 0) grupos[gi].ids.push(s.id);
      };
      r.append(el('span', '', XR.stripName(s)), sel);
      list.append(r);
    }
    const save = el('button', 'primary', 'Guardar');
    save.onclick = async () => {
      const order = S.strips.map((s) => s.id);
      grupos.forEach((g) => g.ids.sort((a, b) => order.indexOf(a) - order.indexOf(b)));
      await XR.post('api/grupos', { grupos });
      await XR.post('api/mutenombres', { nombres: mutes });
      dlg.close();
    };
    const cancel = el('button', '', 'Cancelar');
    cancel.type = 'button';
    cancel.onclick = () => dlg.close();
    const mg = el('div', 'gnames');
    mutes.forEach((n, i) => {
      const r = el('div', 'r');
      const inp = el('input');
      inp.type = 'text'; inp.value = n; inp.maxLength = 16; inp.placeholder = `Grupo de mute ${i + 1}`;
      inp.oninput = () => (mutes[i] = inp.value);
      r.append(el('span', 'mgn', String(i + 1)), inp);
      mg.append(r);
    });
    f.append(el('h2', '', 'Grupos de canales'), el('p', 'note', 'Los grupos se ven en el modo técnico y en las pantallas de los músicos. Cada grupo se puede plegar tocando su nombre.'),
      names, rowOf(add), list,
      el('h2', '', 'Nombres de los grupos de mute'), el('p', 'note', 'Los 4 grupos de mute de la consola (botones "Mute" arriba). Qué canales van en cada uno se elige en el editor de canal → Asignar.'), mg,
      rowOf(cancel, save));
    f.lastChild.classList.add('end');
    dlg.append(f);
  };
  draw();
  dlg.showModal();
};
