'use strict';
// Junta os dados de dois aparelhos, campo a campo.
// Cada registro guarda em "t" o carimbo de cada campo (t._ vale para os demais).
// Vale o carimbo maior; no empate, uma escolha fixa que dá o mesmo resultado nos dois lados.
// Exclusão é o campo "deleted": editar outro campo não ressuscita; só desfazer/restaurar.
(function (root) {
  // JSON com chaves em ordem, para comparar conteúdo sem depender da ordem.
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    }
    return JSON.stringify(v) ?? '';
  }
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const isColl = (v) => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string');
  const stampOf = (e, f) => e?.t?.[f] ?? e?.t?._ ?? 0;
  const fields = (...es) => [...new Set(es.flatMap((e) => [...Object.keys(e || {}), ...Object.keys(e?.t || {})]))]
    .filter((f) => f !== 'id' && f !== 't' && f !== '_').sort();
  const sortIds = (arr) => [...arr].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  function mergeEntity(a, b) {
    if (!a) return b;
    if (!b) return a;
    const out = {};
    if (a.id ?? b.id) out.id = a.id ?? b.id;
    const base = Math.min(a.t?._ ?? 0, b.t?._ ?? 0);
    const t = { _: base };
    for (const f of fields(a, b)) {
      if (f === 'items') { // subitens (lista) ou marcações por subitem (mapa): um a um
        const x = a.items, y = b.items;
        out.items = Array.isArray(x ?? y) ? mergeList(x || [], y || []) : mergeMap(x || {}, y || {});
        continue;
      }
      const sa = stampOf(a, f), sb = stampOf(b, f);
      const pick = sa !== sb ? (sa > sb ? a : b) : canon(a[f]) >= canon(b[f]) ? a : b;
      if (pick[f] !== undefined) out[f] = pick[f];
      const s = Math.max(sa, sb);
      if (s !== base) t[f] = s;
    }
    out.t = t;
    return out;
  }
  function mergeList(a, b) {
    const m = new Map(a.map((x) => [x.id, x]));
    for (const y of b) m.set(y.id, mergeEntity(m.get(y.id), y));
    return sortIds(m.values()); // ordem fixa; a ordem na tela é o campo "order"
  }
  function mergeMap(a, b) {
    const out = {};
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) out[k] = mergeEntity(a[k], b[k]);
    return out;
  }
  function mergeData(a, b) {
    if (!b) return a;
    if (!a) return b;
    if (a.version !== 2 || b.version !== 2) throw new Error('versões de dados incompatíveis');
    const out = { version: 2 };
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      if (k === 'version') continue;
      const x = a[k], y = b[k];
      if (k === 'months') {
        out.months = {};
        for (const mk of [...new Set([...Object.keys(x || {}), ...Object.keys(y || {})])].sort()) out.months[mk] = mergeMap(x?.[mk] || {}, y?.[mk] || {});
      } else if (k === 'settings') out.settings = mergeEntity(x || {}, y || {});
      else if (x === undefined || y === undefined) out[k] = x ?? y;
      else if (isColl(x) && isColl(y)) out[k] = mergeList(x, y);
      else out[k] = canon(x) >= canon(y) ? x : y; // campo que esta versão não conhece: preserva
    }
    return out;
  }

  // ---------- carimbos ----------
  function maxStamp(v) {
    let max = 0;
    (function walk(x) {
      if (Array.isArray(x)) x.forEach(walk);
      else if (isObj(x)) for (const [k, y] of Object.entries(x)) { if (k === 't' && isObj(y)) max = Math.max(max, ...Object.values(y)); else walk(y); }
    })(v);
    return max;
  }
  // Compara com a versão anterior e carimba só o que mudou. O que sumiu vira exclusão registrada.
  // O carimbo nunca é menor que os já vistos: um relógio atrasado não perde a edição.
  function stampChanges(before, after, now = Date.now()) {
    const s = Math.max(now, maxStamp(before) + 1, maxStamp(after) + 1);
    const entity = (o, n) => {
      if (!o) { n.t = { _: s }; if (n.items) items(undefined, n); return; }
      n.t = { ...(o.t || { _: 0 }) };
      for (const f of fields(o, n)) {
        if (f === 'items') { items(o, n); continue; }
        if (canon(o[f]) !== canon(n[f])) n.t[f] = s;
      }
    };
    const list = (o = [], n = []) => {
      const old = new Map(o.map((x) => [x.id, x])), seen = new Set();
      for (const x of n) { seen.add(x.id); entity(old.get(x.id), x); }
      for (const x of o) if (!seen.has(x.id)) n.push(x.deleted ? x : { ...x, deleted: true, t: { ...x.t, deleted: s } });
      return n;
    };
    const map = (o = {}, n = {}) => {
      for (const [k, x] of Object.entries(n)) entity(o[k], x);
      for (const [k, x] of Object.entries(o)) {
        if (k in n) continue;
        const gone = {}; // marcação desfeita: limpa os campos, mas guarda os carimbos
        entity(x, gone);
        n[k] = gone;
      }
      return n;
    };
    function items(o, n) {
      if (Array.isArray(n.items ?? o?.items)) n.items = list(o?.items, n.items);
      else n.items = map(o?.items, n.items);
    }
    for (const [k, v] of Object.entries(after)) if (isColl(v)) after[k] = list(before?.[k], v);
    after.months ??= {};
    for (const mk of new Set([...Object.keys(before?.months || {}), ...Object.keys(after.months)])) after.months[mk] = map(before?.months?.[mk], after.months[mk]);
    after.settings ??= {};
    entity(before?.settings ?? {}, after.settings);
    return after;
  }

  root.ContasMerge = { mergeData, stampChanges, maxStamp, canon };
  if (typeof module !== 'undefined') module.exports = root.ContasMerge;
})(typeof window !== 'undefined' ? window : globalThis);
