'use strict';
// Idioma de la interfaz. El código está en español; en inglés, un diccionario (idioma-en.js) traduce los textos según
// aparecen en la página. Los nombres que pone la gente (canales, mezclas, grupos, escenas) no se tocan nunca.
(() => {
  let id = '';
  try { id = localStorage.getItem('idioma') || ''; } catch {}
  if (!['es', 'en'].includes(id)) id = /^(es|ca|gl|eu|pt|it)\b/i.test(navigator.language || 'es') ? 'es' : 'en';
  const I = (window.XRIdioma = { id, t: (s) => s });
  I.poner = (n) => { try { localStorage.setItem('idioma', n); } catch {} location.reload(); };
  document.documentElement.lang = id;
  if (id !== 'en') return;

  const exactos = new Map(), moldes = [], hechos = new Map();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // pares: { 'texto {}': 'text {}' }. «{}» deja el valor como está; «{*}» en el inglés también lo traduce.
  I.cargar = (pares) => {
    for (const [es, en] of Object.entries(pares)) {
      if (!es.includes('{}')) { exactos.set(es, en); continue; }
      moldes.push({ re: new RegExp('^' + es.split('{}').map(esc).join('((?:(?![.!?…] )[\\s\\S])*?)') + '$'), en, n: es.replace(/\{\}/g, '').length });
    }
    moldes.sort((a, b) => b.n - a.n);
    hechos.clear();
    arbol(document.documentElement); // lo que ya estaba en la página
  };
  const nombres = () => { // los textos que ha escrito alguien
    const S = window.XR?.S, n = new Set();
    if (S) { for (const [k, v] of Object.entries(S.state)) if (k.endsWith('/config/name') && v) n.add(v); for (const g of S.grupos || []) if (!exactos.has(g.nombre) || !/^(Canales|Retornos y FX)$/.test(g.nombre)) n.add(g.nombre); }
    return n;
  };
  let propios = new Set(), tProp = 0;
  function buscar(t, hondo = 0) {
    if (exactos.has(t)) return exactos.get(t);
    if (hondo > 4) return null;
    for (const m of moldes) {
      const r = m.re.exec(t);
      if (!r) continue;
      let i = 0;
      return m.en.replace(/\{(\*?)\}/g, (_, tr) => { const v = r[++i] ?? ''; return tr ? traducir(v, hondo + 1) : v; });
    }
    for (const sep of [' · ', /(?<=[.!?…»])\s+/, ', ']) { // frases y listas unidas
      const p = t.split(sep);
      if (p.length < 2) continue;
      let algo = false;
      const q = p.map((x) => { const y = propios.has(x) ? null : buscar(x.trim(), hondo + 1); if (y != null) algo = true; return y ?? x; });
      if (algo) return q.join(typeof sep === 'string' ? sep : ' ');
    }
    return null;
  }
  function traducir(s, hondo = 0) {
    if (!s || !/[a-záéíóúñ]{2}/i.test(s)) return s;
    const ini = /^\s*/.exec(s)[0], fin = /\s*$/.exec(s)[0], t = s.trim().replace(/\s+/g, ' ');
    if (Date.now() - tProp > 1000) { tProp = Date.now(); propios = nombres(); }
    if (propios.has(t)) return s;
    let r = hechos.get(t);
    if (r === undefined) { r = buscar(t, hondo); if (hechos.size > 4000) hechos.clear(); hechos.set(t, r); }
    return r == null ? s : ini + r + fin;
  }
  I.t = traducir;

  const ATR = ['title', 'aria-label', 'placeholder', 'alt'];
  const libre = (n) => !(n.nodeType === 1 ? n : n.parentElement)?.closest?.('[translate="no"], script, style, textarea');
  const texto = (n) => { if (!libre(n)) return; const a = n.data, b = traducir(a); if (b !== a) n.data = b; };
  const atributo = (e, k) => { const a = e.getAttribute(k); if (!a) return; const b = traducir(a); if (b !== a) e.setAttribute(k, b); };
  function arbol(n) {
    if (n.nodeType === 3) return texto(n);
    if (n.nodeType !== 1) return;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let x = n; x; x = w.nextNode()) if (x.nodeType === 3) texto(x); else for (const k of ATR) if (x.hasAttribute(k)) atributo(x, k);
  }
  new MutationObserver((l) => {
    for (const m of l) {
      if (m.type === 'characterData') texto(m.target);
      else if (m.type === 'attributes') atributo(m.target, m.attributeName);
      else m.addedNodes.forEach(arbol);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATR });
  // Lo que no pasa por la página: preguntas del navegador y textos dibujados.
  for (const k of ['alert', 'confirm', 'prompt']) { const f = window[k].bind(window); window[k] = (t, ...r) => f(String(t).split('\n').map((x) => traducir(x)).join('\n'), ...r); }
  const dibuja = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, ...r) { return dibuja.call(this, typeof t === 'string' ? traducir(t) : t, ...r); };
  document.write('<script src="idioma-en.js"><\/script>');
})();
