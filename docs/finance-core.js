'use strict';
// Regras financeiras sem tela: datas, vigências, linhas analíticas e agregações.
// Todo valor é inteiro em centavos. null = desconhecido; 0 = zero de verdade.
(function (root) {
  const INCOME = 'Receitas';
  const GROUPS = [INCOME, 'Moradia e serviços', 'Compromissos fixos', 'Compras e manutenção', 'Assinaturas'];
  const NONE = 'nao-classificado';

  // ---------- datas (competência "AAAA-MM", data civil "AAAA-MM-DD") ----------
  const pad = (n) => String(n).padStart(2, '0');
  const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const dateKey = (d) => `${monthKey(d)}-${pad(d.getDate())}`;
  function shiftMonth(mk, delta) {
    const [y, m] = mk.split('-').map(Number);
    const n = y * 12 + m - 1 + delta;
    return `${String(Math.floor(n / 12)).padStart(4, '0')}-${pad((n % 12) + 1)}`;
  }
  function monthDiff(a, b) {
    const [ya, ma] = a.split('-').map(Number);
    const [yb, mb] = b.split('-').map(Number);
    return (yb - ya) * 12 + (mb - ma);
  }
  const daysIn = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  const yearMonths = (y) => Array.from({ length: 12 }, (_, i) => `${y}-${pad(i + 1)}`);
  const isMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && isMonth(s.slice(0, 7)) && Number(s.slice(8)) >= 1 && Number(s.slice(8)) <= daysIn(s.slice(0, 7));

  // ---------- dinheiro ----------
  const toCents = (reais) => (reais == null ? null : Math.round(reais * 100));
  // Texto pt-BR → centavos. Vazio = null (desconhecido); inválido ou negativo = NaN.
  function parseMoney(text) {
    let s = String(text ?? '').replace(/R\$|\s/g, '');
    if (!s) return null;
    if (s.includes(',')) {
      if (!/^(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(s)) return NaN;
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // 1.250 = mil duzentos e cinquenta
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
    const [int, dec = ''] = s.split('.');
    const c = Number(int) * 100 + Number(dec.padEnd(2, '0'));
    return c <= 1e11 ? c : NaN;
  }
  const sum = (arr, f = (x) => x) => arr.reduce((t, x) => t + (f(x) ?? 0), 0);

  // ---------- vigência ----------
  const alive = (arr) => (arr || []).filter((x) => !x.deleted);
  const inForce = (x, mk) => !x.deleted && x.start <= mk && (!x.end || x.end >= mk);
  // último registro de uma lista [{from, ...}] que já vale no mês
  function valueAt(history, mk) {
    let best = null;
    for (const h of history || []) if (h.from <= mk && (!best || h.from >= best.from)) best = h;
    return best;
  }
  // novo valor a partir de um mês: o histórico anterior fica como estava
  const setFrom = (history, mk, patch) => [...(history || []).filter((h) => h.from < mk), { from: mk, ...patch }];

  const byOrder = (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || (a.id < b.id ? -1 : 1);
  const activeBills = (data, mk) => data.bills.filter((b) => inForce(b, mk));
  const activeItems = (bill, mk) => (bill.items || []).filter((i) => inForce(i, mk)).sort(byOrder);
  const occ = (data, mk, id) => data.months[mk]?.[id] ?? {};
  const isIncome = (bill) => bill.group === INCOME;
  const isClosed = (data, mk) => !!(data.closures || []).find((c) => c.id === mk && !c.deleted)?.closed;

  const defaultCents = (x, mk) => valueAt(x.amounts, mk)?.cents ?? null;
  function itemCents(item, e, mk) {
    const o = e.items?.[item.id];
    return o && 'cents' in o ? o.cents : defaultCents(item, mk);
  }
  // valor previsto da conta no mês. Com itens, é a soma deles (nunca pai + filhos).
  function plannedCents(data, bill, mk) {
    const e = occ(data, mk, bill.id);
    const items = activeItems(bill, mk);
    if (items.length) {
      const known = items.map((i) => itemCents(i, e, mk)).filter((c) => c != null);
      return known.length ? sum(known) : null;
    }
    return 'cents' in e ? e.cents : defaultCents(bill, mk);
  }
  // valor que conta no mês: o pago de fato ou, se não informado, o previsto
  function effCents(data, bill, mk) {
    const e = occ(data, mk, bill.id);
    if (!e.paid) return plannedCents(data, bill, mk);
    if (e.paidCents != null) return e.paidCents;
    const items = activeItems(bill, mk);
    if (!items.length) return plannedCents(data, bill, mk);
    const known = items.map((i) => e.items?.[i.id]?.paidCents ?? itemCents(i, e, mk)).filter((c) => c != null);
    return known.length ? sum(known) : null;
  }

  // parcela do mês (1, 2, 3…); vale para a conta inteira ou para um item dela
  function instIndex(bill, mk) {
    if (!bill.inst) return null;
    const k = monthDiff(bill.inst.first, mk) + 1;
    return k >= 1 && k <= bill.inst.total ? k : null;
  }

  // categoria no mês: a da ocorrência, a do item ou, se o item não tem, a da conta onde ele está
  function catOf(bill, item, e, mk) {
    const own = (x, o) => o?.catId ?? valueAt(x.cats, mk)?.catId;
    return (item && own(item, e.items?.[item.id])) ?? own(bill, e) ?? NONE;
  }

  // ---------- linhas analíticas ----------
  // Uma linha por despesa: a conta simples ou cada item da conta composta.
  // Se o total pago difere da soma dos itens, a diferença vira uma linha "ajuste".
  function monthLines(data, mk) {
    const lines = [];
    for (const b of activeBills(data, mk)) {
      if (isIncome(b)) continue;
      const e = occ(data, mk, b.id);
      const paid = !!e.paid;
      const items = activeItems(b, mk);
      const base = { mk, billId: b.id, group: b.group, paid, due: b.due ?? null, paidAt: e.paidAt ?? null };
      const line = (x, o, kind, planned, actual, origin) => {
        const cat = catOf(b, kind === 'item' ? x : null, e, mk);
        return {
          ...base, kind, id: kind === 'item' ? `${b.id}/${x.id}` : b.id, itemId: kind === 'item' ? x.id : null,
          name: x.name, parentName: kind === 'item' ? b.name : null,
          catId: cat, store: x.store ?? null, person: x.person ?? b.person ?? null, flex: x.flex ?? b.flex ?? null,
          eventId: x.eventId ?? b.eventId ?? null, date: x.date ?? (kind === 'item' ? null : e.paidAt ?? null),
          inst: x.inst || b.inst ? { k: instIndex(x.inst ? x : b, mk), total: (x.inst ?? b.inst).total } : null,
          nature: x.inst || b.inst ? 'parcela' : x.start === x.end || (kind === 'item' && b.start === b.end) ? 'avulsa' : 'recorrente',
          planned, actual, origin, cents: paid ? actual : planned,
        };
      };
      if (!items.length) {
        const planned = plannedCents(data, b, mk);
        const actual = paid ? e.paidCents ?? planned : null;
        lines.push(line(b, e, 'conta', planned, actual,
          !paid ? 'previsto' : e.paidCents != null ? 'informado' : 'herdado'));
        continue;
      }
      const own = items.map((it) => {
        const o = e.items?.[it.id] ?? {};
        const planned = itemCents(it, e, mk);
        return line(it, o, 'item', planned, paid ? o.paidCents ?? planned : null,
          !paid ? 'previsto' : o.paidCents != null ? 'informado' : 'herdado');
      });
      lines.push(...own);
      if (paid && e.paidCents != null) {
        const diff = e.paidCents - sum(own, (l) => l.actual);
        if (diff) {
          lines.push({
            ...base, kind: 'ajuste', id: `${b.id}/ajuste`, itemId: null, name: 'Diferença não alocada', parentName: b.name,
            catId: NONE, store: null, person: b.person ?? null, eventId: b.eventId ?? null, date: null, nature: 'ajuste',
            planned: 0, actual: diff, cents: diff, origin: 'ajuste',
          });
        }
      }
    }
    return lines;
  }

  // ---------- receitas ----------
  // Uma receita é uma conta do grupo "Receitas". A mesma ficha é previsão até ser
  // marcada como recebida, por isso previsto e recebido nunca somam duas vezes.
  // certainty (só variáveis): confirmada | planejada | incerta
  function monthIncome(data, mk) {
    return activeBills(data, mk).filter(isIncome).map((b) => {
      const e = occ(data, mk, b.id);
      const received = !!e.paid;
      return {
        mk, billId: b.id, name: b.name, person: b.person ?? null, received,
        nature: b.nature === 'variavel' ? 'variavel' : 'fixa',
        certainty: b.nature === 'variavel' ? b.certainty || 'incerta' : 'confirmada',
        planned: plannedCents(data, b, mk), cents: effCents(data, b, mk), due: b.due ?? null, date: e.paidAt ?? null,
      };
    });
  }

  // ---------- resumo do mês (tela Contas) ----------
  function monthStats(data, mk, today = new Date()) {
    const s = { income: 0, received: 0, total: 0, paid: 0, left: 0, nPaid: 0, nExp: 0, nMissing: 0, nLate: 0, hasIncome: false, groups: {} };
    for (const b of activeBills(data, mk)) {
      const e = occ(data, mk, b.id);
      const eff = effCents(data, b, mk);
      if (isIncome(b)) {
        s.hasIncome = true;
        s.income += eff ?? 0;
        if (e.paid) s.received += eff ?? 0;
        continue;
      }
      s.nExp++;
      const items = activeItems(b, mk);
      const unknown = items.length ? items.some((i) => itemCents(i, e, mk) == null && e.items?.[i.id]?.paidCents == null) : eff == null;
      if (unknown) s.nMissing++;
      if (e.paid) { s.paid += eff ?? 0; s.nPaid++; } else {
        s.left += eff ?? 0;
        if (isOverdue(b, mk, today)) s.nLate++;
      }
      s.groups[b.group] = (s.groups[b.group] || 0) + (eff ?? 0);
    }
    s.total = s.paid + s.left;
    s.balance = s.income - s.total;
    return s;
  }
  function isOverdue(bill, mk, today) {
    if (!bill.due) return false;
    return `${mk}-${pad(Math.min(bill.due, daysIn(mk)))}` < dateKey(today);
  }

  // ---------- agregação ----------
  // Soma linhas por uma chave. Desconhecidos são contados à parte, nunca viram zero.
  function groupLines(lines, keyOf) {
    const map = new Map();
    for (const l of lines) {
      const k = keyOf(l);
      if (k == null) continue;
      if (!map.has(k)) map.set(k, { key: k, cents: 0, n: 0, unknown: 0, lines: [] });
      const g = map.get(k);
      g.n++;
      g.lines.push(l);
      if (l.cents == null) g.unknown++; else g.cents += l.cents;
    }
    return [...map.values()].sort((a, b) => b.cents - a.cents || (a.key < b.key ? -1 : 1));
  }

  const instLast = (inst) => shiftMonth(inst.first, inst.total - 1);

  const api = {
    INCOME, GROUPS, NONE, pad, monthKey, dateKey, shiftMonth, monthDiff, daysIn, yearMonths, isMonth, isDate,
    toCents, parseMoney, sum, alive, inForce, valueAt, setFrom, byOrder, activeBills, activeItems, occ, isIncome, isClosed,
    defaultCents, itemCents, plannedCents, effCents, instIndex, instLast, catOf, monthLines, monthIncome, monthStats, isOverdue, groupLines,
  };
  root.ContasCore = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
