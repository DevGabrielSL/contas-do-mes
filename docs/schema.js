'use strict';
// Formato dos dados (v2), validação e migração da v1. Nada aqui grava ou envia.
(function (root) {
  const C = root.ContasCore ?? require('./finance-core.js');
  const K = root.ContasCategories ?? require('./categories.js');
  const M = root.ContasMerge ?? require('./merge.js');
  const LISTS = ['bills', 'categories', 'budgets', 'events', 'hypotheses', 'goals', 'transfers', 'closures'];
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const badKey = (k) => k === '__proto__' || k === 'constructor' || k === 'prototype';

  function empty() {
    const d = { version: 2 };
    for (const l of LISTS) d[l] = [];
    d.categories = K.defaults().map((c) => ({ ...c, t: { _: 0 } }));
    d.months = {};
    d.settings = { t: { _: 0 } };
    return d;
  }

  // ---------- v2 ----------
  function validate(d) {
    const errors = [], warnings = [];
    const err = (m) => { if (errors.length < 20) errors.push(m); };
    if (!isObj(d)) return { errors: ['não é um arquivo de dados'], warnings };
    if (typeof d.version === 'number' && d.version > 2) return { errors: ['feito por uma versão mais nova do aplicativo; atualize este aparelho'], warnings, future: true };
    if (d.version !== 2) return { errors: ['versão de dados não reconhecida'], warnings };
    const cents = (v, where) => { if (v !== null && v !== undefined && !Number.isSafeInteger(v)) err(`${where}: valor inválido`); else if (v < 0) warnings.push(`${where}: valor negativo`); };
    const history = (h, where, val) => {
      if (h === undefined) return;
      if (!Array.isArray(h)) return err(`${where}: histórico inválido`);
      for (const x of h) { if (!isObj(x) || !C.isMonth(x.from)) err(`${where}: mês inválido no histórico`); else val(x); }
    };
    const span = (x, where) => {
      if (!C.isMonth(x.start)) err(`${where}: início inválido`);
      if (x.end != null && !C.isMonth(x.end)) err(`${where}: fim inválido`);
      if (x.end && x.start > x.end) warnings.push(`${where}: termina antes de começar`);
    };
    for (const l of LISTS) {
      if (!Array.isArray(d[l])) { err(`lista “${l}” ausente`); continue; }
      const ids = new Set();
      for (const x of d[l]) {
        if (!isObj(x) || typeof x.id !== 'string' || !x.id || badKey(x.id)) { err(`${l}: registro sem identificação`); continue; }
        if (ids.has(x.id)) err(`${l}: identificação repetida (${x.id})`);
        ids.add(x.id);
      }
    }
    if (!isObj(d.months)) err('marcações mensais ausentes');
    if (errors.length) return { errors, warnings };

    const cats = new Set(d.categories.map((c) => c.id)), bills = new Set(d.bills.map((b) => b.id));
    const catRef = (id, where) => { if (id != null && !cats.has(id)) warnings.push(`${where}: categoria inexistente`); };
    for (const b of d.bills) {
      const check = (x, where) => {
        if (typeof x.name !== 'string') err(`${where}: sem nome`);
        span(x, where);
        history(x.amounts, where, (a) => cents(a.cents, where));
        history(x.cats, where, (c) => catRef(c.catId, where));
      };
      check(b, `conta ${b.id}`);
      if (!C.GROUPS.includes(b.group)) err(`conta ${b.id}: grupo inválido`);
      if (b.due != null && !(Number.isInteger(b.due) && b.due >= 1 && b.due <= 31)) err(`conta ${b.id}: vencimento inválido`);
      if (b.inst) {
        if (!Number.isInteger(b.inst.total) || b.inst.total < 1 || !C.isMonth(b.inst.first)) err(`conta ${b.id}: parcelas inválidas`);
        else if (!b.end || b.end > C.shiftMonth(b.inst.first, b.inst.total - 1)) warnings.push(`conta ${b.id}: fim não combina com as parcelas`);
      }
      if (b.items !== undefined && !Array.isArray(b.items)) err(`conta ${b.id}: itens inválidos`);
      else for (const i of b.items || []) { if (!isObj(i) || typeof i.id !== 'string') err(`conta ${b.id}: item sem identificação`); else check(i, `item ${b.id}/${i.id}`); }
    }
    for (const [mk, m] of Object.entries(d.months)) {
      if (!C.isMonth(mk) || !isObj(m)) { err(`mês inválido: ${mk}`); continue; }
      for (const [id, e] of Object.entries(m)) {
        if (!isObj(e) || badKey(id)) { err(`${mk}/${id}: marcação inválida`); continue; }
        if (!bills.has(id)) warnings.push(`${mk}/${id}: conta inexistente`);
        cents(e.cents, `${mk}/${id}`); cents(e.paidCents, `${mk}/${id}`);
        if (e.paidAt != null && !C.isDate(e.paidAt)) err(`${mk}/${id}: data de pagamento inválida`);
        for (const o of Object.values(e.items || {})) { cents(o.cents, `${mk}/${id}`); cents(o.paidCents, `${mk}/${id}`); }
      }
    }
    for (const b of d.budgets) { catRef(b.catId, `orçamento ${b.id}`); history(b.limits, `orçamento ${b.id}`, (l) => cents(l.cents, `orçamento ${b.id}`)); cents(b.expectedCents, `orçamento ${b.id}`); }
    for (const e of d.events) if (!C.isDate(e.start) || !C.isDate(e.end)) err(`evento ${e.id}: datas inválidas`);
    for (const t of d.transfers) if (!C.isDate(t.date) || !Number.isSafeInteger(t.cents) || t.cents < 0) err(`movimento da reserva ${t.id} inválido`);
    for (const h of d.hypotheses) cents(h.cents, `simulação ${h.id}`);
    for (const g of d.goals) if (!g.deleted) { if (!Number.isSafeInteger(g.targetCents)) err('meta de reserva inválida'); }
    return { errors, warnings };
  }

  // ---------- v1 ----------
  function validateV1(d) {
    const errors = [], warnings = [];
    if (!isObj(d) || !Array.isArray(d.bills) || !isObj(d.months)) return { errors: ['não é um arquivo do Contas do Mês'], warnings };
    if (d.version !== undefined && d.version !== 1) return { errors: [`versão ${d.version} não é a 1`], warnings };
    const ids = new Set();
    const num = (v, w) => { if (v != null && !Number.isFinite(v)) errors.push(`${w}: valor inválido`); else if (v < 0) warnings.push(`${w}: valor negativo`); };
    for (const b of d.bills) {
      if (!isObj(b) || typeof b.id !== 'string' || badKey(b.id)) { errors.push('conta sem identificação'); continue; }
      if (ids.has(b.id)) errors.push(`conta repetida: ${b.id}`);
      ids.add(b.id);
      const itemIds = new Set();
      for (const x of [b, ...(b.items || [])]) {
        const w = x === b ? `conta ${b.id}` : `item ${b.id}/${x.id}`;
        if (x !== b) { if (typeof x.id !== 'string' || itemIds.has(x.id)) errors.push(`${w}: identificação inválida ou repetida`); itemIds.add(x.id); }
        if (!C.isMonth(x.start) || (x.end != null && !C.isMonth(x.end))) errors.push(`${w}: vigência inválida`);
        if (!Array.isArray(x.amounts)) errors.push(`${w}: sem histórico de valores`);
        else for (const a of x.amounts) { if (!C.isMonth(a.from)) errors.push(`${w}: mês inválido`); num(a.value, w); }
      }
      if (!C.GROUPS.includes(b.cat)) errors.push(`conta ${b.id}: grupo desconhecido`);
      if (b.inst && b.end && C.isMonth(b.inst.first) && b.end !== C.shiftMonth(b.inst.first, b.inst.total - 1)) warnings.push(`conta ${b.id}: fim não combina com as parcelas`);
    }
    for (const [mk, m] of Object.entries(d.months)) {
      if (!C.isMonth(mk) || !isObj(m)) { errors.push(`mês inválido: ${mk}`); continue; }
      for (const [id, e] of Object.entries(m)) { num(e.amount, `${mk}/${id}`); num(e.paidValue, `${mk}/${id}`); if (!ids.has(id)) warnings.push(`${mk}/${id}: conta inexistente`); }
    }
    return { errors, warnings };
  }

  // Junção da v1, para partir da versão mais nova entre aparelho e nuvem.
  function mergeV1(local, remote) {
    if (!local || !remote) return local || remote;
    const st = (x) => x?.updatedAt || 0;
    const bills = new Map(local.bills.map((b) => [b.id, b]));
    for (const b of remote.bills) if (!bills.has(b.id) || st(b) >= st(bills.get(b.id))) bills.set(b.id, b);
    const months = {};
    for (const mk of new Set([...Object.keys(local.months), ...Object.keys(remote.months)])) {
      months[mk] = { ...local.months[mk] };
      for (const [id, e] of Object.entries(remote.months[mk] || {})) if (!(id in months[mk]) || st(e) >= st(months[mk][id])) months[mk][id] = e;
    }
    return { version: 1, bills: [...bills.values()], months };
  }

  // Determinística: o mesmo arquivo gera o mesmo resultado em qualquer aparelho.
  function migrate(v1) {
    const check = validateV1(v1);
    if (check.errors.length) throw new Error('dados antigos com problema: ' + check.errors.slice(0, 3).join('; '));
    const known = new Set(['id', 'name', 'cat', 'start', 'end', 'amounts', 'items', 'order', 'due', 'inst', 'deleted', 'updatedAt']);
    const rest = (x, skip) => Object.fromEntries(Object.entries(x).filter(([k, v]) => !skip.has(k) && v !== undefined));
    const amounts = (h) => h.map((a) => ({ from: a.from, cents: C.toCents(a.value) }));
    // data civil no fuso do aparelho não serve (mudaria entre aparelhos): usa o de Brasília
    const civil = (iso) => {
      const d = new Date(iso);
      return Number.isNaN(+d) ? undefined : new Date(+d - 3 * 3600e3).toISOString().slice(0, 10);
    };
    // só os campos que a v1 conhecia levam a data da v1: assim, juntar um backup
    // antigo depois nunca apaga categorias e outras informações novas
    const stamps = (u, keys) => Object.fromEntries([['_', 0], ...(u ? keys.map((k) => [k, u]) : [])]);
    const X = ['name', 'start', 'end', 'amounts', 'deleted'];
    const d = empty();
    d.bills = v1.bills.map((b, i) => {
      const t = stamps(b.updatedAt, [...X, 'group', 'due', 'inst', ...(b.order == null ? [] : ['order'])]);
      const n = { ...rest(b, known), id: b.id, name: String(b.name ?? b.id), group: b.cat, start: b.start, end: b.end ?? null, order: b.order ?? i, amounts: amounts(b.amounts), t };
      if (b.due != null) n.due = b.due;
      if (b.inst) n.inst = { ...b.inst };
      if (b.deleted) n.deleted = true;
      if (b.cat === C.INCOME) n.nature = b.start === b.end ? 'variavel' : 'fixa';
      if (n.nature === 'variavel') n.certainty = 'planejada';
      if (b.items) {
        n.items = b.items.map((it, j) => ({ ...rest(it, known), id: it.id, name: String(it.name ?? ''), start: it.start, end: it.end ?? null, order: j, amounts: amounts(it.amounts), ...(it.deleted ? { deleted: true } : {}), t: stamps(b.updatedAt, X) }))
          .sort((a, c) => (a.id < c.id ? -1 : 1));
      }
      return n;
    }).sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const mk of Object.keys(v1.months).sort()) {
      d.months[mk] = {};
      for (const [id, e] of Object.entries(v1.months[mk])) {
        const n = rest(e, new Set(['amount', 'paidValue', 'paidAt', 'updatedAt']));
        if ('amount' in e) n.cents = C.toCents(e.amount);
        if (e.paidValue != null) n.paidCents = C.toCents(e.paidValue);
        const at = e.paidAt && civil(e.paidAt);
        if (at) n.paidAt = at;
        n.t = stamps(e.updatedAt, ['paid', 'paidAt', 'paidCents', 'cents', 'note']);
        d.months[mk][id] = n;
      }
    }
    const v2 = validate(d);
    if (v2.errors.length) throw new Error('a conversão não passou na conferência: ' + v2.errors[0]);
    return { data: d, warnings: [...new Set([...check.warnings, ...v2.warnings])] };
  }

  // Regras de cálculo da v1, copiadas do app 1.4.0, para comparar antes e depois.
  function legacyMonth(v1, mk) {
    const ok = (x) => x.start <= mk && (!x.end || x.end >= mk);
    const def = (x) => { let v = null; for (const a of x.amounts) if (a.from <= mk) v = a.value; return v; };
    const r2 = (n) => Math.round(n * 100) / 100;
    const out = { count: 0, paid: 0, known: 0, total: 0, groups: {} };
    for (const b of v1.bills) {
      if (b.deleted || !ok(b)) continue;
      const e = v1.months[mk]?.[b.id] ?? {};
      const items = (b.items || []).filter(ok);
      const v = items.length ? r2(items.reduce((s, i) => s + (def(i) ?? 0), 0)) : 'amount' in e ? e.amount : def(b);
      const eff = e.paid && e.paidValue != null ? e.paidValue : v;
      out.count++;
      if (e.paid) out.paid++;
      if (eff != null) out.known++;
      out.groups[b.cat] = (out.groups[b.cat] || 0) + Math.round((eff ?? 0) * 100);
      if (b.cat !== C.INCOME) out.total += Math.round((eff ?? 0) * 100);
    }
    return out;
  }
  function currentMonth(d, mk) {
    const out = { count: 0, paid: 0, known: 0, total: 0, groups: {} };
    for (const b of C.activeBills(d, mk)) {
      const eff = C.effCents(d, b, mk);
      out.count++;
      if (C.occ(d, mk, b.id).paid) out.paid++;
      if (eff != null) out.known++;
      out.groups[b.group] = (out.groups[b.group] || 0) + (eff ?? 0);
      if (!C.isIncome(b)) out.total += eff ?? 0;
    }
    return out;
  }
  // Confere mês a mês: do primeiro registro até dois anos depois do último mês citado.
  function reconcile(v1, v2) {
    const all = [...v1.bills.flatMap((b) => [b.start, b.end]), ...Object.keys(v1.months)].filter(Boolean).sort();
    if (!all.length) return { rows: [], ok: true };
    const rows = [];
    const last = C.shiftMonth(all.at(-1), 24);
    for (let mk = all[0]; mk <= last && rows.length < 600; mk = C.shiftMonth(mk, 1)) {
      const before = legacyMonth(v1, mk), after = currentMonth(v2, mk);
      const lines = C.sum(C.monthLines(v2, mk), (l) => l.cents);
      rows.push({ mk, before, after, ok: M.canon(before) === M.canon(after) && lines === after.total });
    }
    return { rows, ok: rows.every((r) => r.ok) };
  }

  // Lê qualquer arquivo (backup ou sincronização) e devolve sempre v2 válido.
  function read(d) {
    if (isObj(d) && d.version === 2) {
      const v = validate(d);
      if (v.errors.length) throw new Error(v.errors[0]);
      return { data: d, warnings: v.warnings, from: 2 };
    }
    if (isObj(d) && d.version > 2) throw new Error(validate(d).errors[0]);
    return { ...migrate(d), from: 1 };
  }

  const api = { LISTS, empty, validate, validateV1, mergeV1, migrate, reconcile, read };
  root.ContasSchema = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
