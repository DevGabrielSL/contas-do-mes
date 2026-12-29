'use strict';
// Projeção: orçamento residual, cenários, ano inteiro e meta de reserva. Funções puras.
(function (root) {
  const C = root.ContasCore ?? require('./finance-core.js');
  const K = root.ContasCategories ?? require('./categories.js');

  const SCENARIOS = {
    conservador: { name: 'Conservador', accept: ['confirmada'], hint: 'Renda fixa, só o que é certo entrar, e as contas pelo valor de hoje.' },
    otimizado: { name: 'Otimizado', accept: ['confirmada'], goals: true, hint: 'Conservador com as metas de economia atingidas. Elas ainda não são realidade.' },
    base: { name: 'Base', accept: ['confirmada', 'planejada'], hint: 'Conservador + receitas variáveis planejadas.' },
    otimista: { name: 'Otimista', accept: ['confirmada', 'planejada', 'incerta'], hint: 'Base + receitas ainda incertas.' },
  };

  // ---------- orçamentos ----------
  const covers = (x, mk) => (x.from ?? '0000-00') <= mk && (!x.to || x.to >= mk);
  const budgetLimit = (b, mk) => b.months?.[mk] ?? C.valueAt(b.limits, mk)?.cents ?? null;
  const activeBudgets = (data, mk) => C.alive(data.budgets).filter((b) => covers(b, mk) && budgetLimit(b, mk) != null);
  // Sem evento = gastos do mês normal; com evento = só os gastos daquele evento.
  // Assim a mesma compra nunca está em dois orçamentos disjuntos.
  // Um orçamento pode cobrir várias categorias com um limite só (catIds); sem isso, vale catId.
  const scopeOf = (b) => (b.catIds?.length ? b.catIds : [b.catId ?? null]);
  const inScope = (data, b, line) => (b.eventId ?? null) === (line.eventId ?? null) && scopeOf(b).some((c) => K.contains(data, c, line.catId));
  function overlaps(data, a, b) {
    if ((a.eventId ?? null) !== (b.eventId ?? null)) return false;
    return scopeOf(a).some((x) => scopeOf(b).some((y) => K.contains(data, x, y) || K.contains(data, y, x) || x == null || y == null));
  }
  // orçamentos que entram na projeção não podem cobrir o mesmo gasto
  function budgetConflict(data, budget) {
    if (!budget.project) return null;
    return C.alive(data.budgets).find((o) => o.id !== budget.id && o.project && overlaps(data, budget, o)
      && (budget.from ?? '0') <= (o.to || '9999-12') && (o.from ?? '0') <= (budget.to || '9999-12')) ?? null;
  }
  function budgetStatus(data, budget, mk, lines = C.monthLines(data, mk)) {
    const own = lines.filter((l) => inScope(data, budget, l));
    const paid = C.sum(own.filter((l) => l.paid), (l) => l.cents);
    const open = C.sum(own.filter((l) => !l.paid), (l) => l.cents);
    const limit = budgetLimit(budget, mk);
    const used = paid + open;
    return { budget, limit, paid, open, used, left: limit - used, pct: limit ? used / limit : used > 0 ? 1 : 0,
      unknown: own.filter((l) => l.cents == null).length, lines: own };
  }

  // ---------- hipóteses (simulações; nunca alteram os lançamentos) ----------
  // Meta de economia (goal) só vale no cenário Otimizado. Ela é gravada com "off" para que
  // versões antigas do app, que não a conhecem, a ignorem; aqui, quem a desliga é "skip".
  const hypOn = (h) => (h.goal ? !h.skip : !h.off);
  const hypsFor = (data, mk, scenario, on) => (on
    ? C.alive(data.hypotheses).filter((h) => hypOn(h) && covers(h, mk)
      && (h.goal ? !!SCENARIOS[scenario].goals : !h.scenario || h.scenario === scenario)) : []);

  function projectMonth(data, mk, { scenario = 'base', asOf = new Date(), hypotheses = true } = {}) {
    const now = C.monthKey(asOf);
    const closed = C.isClosed(data, mk);
    const phase = mk < now || closed ? 'passado' : mk === now ? 'atual' : 'futuro';
    const hyps = phase === 'passado' ? [] : hypsFor(data, mk, scenario, hypotheses);
    const ended = new Set(hyps.filter((h) => h.type === 'termino').map((h) => h.billId));
    // "valor": a conta ficaria mais barata. Não mexe no que já foi pago nem no valor lançado para o mês.
    const cheaper = new Map(hyps.filter((h) => h.type === 'valor').map((h) => [h.billId, h.cents]));
    const lines = C.monthLines(data, mk).filter((l) => l.paid || !ended.has(l.billId)).map((l) => {
      const to = cheaper.get(l.billId);
      if (to == null || l.paid || l.kind !== 'conta' || l.cents == null || l.cents <= to || 'cents' in C.occ(data, mk, l.billId)) return l;
      return { ...l, cents: to, planned: to, simulated: true };
    });
    const paid = C.sum(lines.filter((l) => l.paid), (l) => l.cents);
    const open = C.sum(lines.filter((l) => !l.paid), (l) => l.cents);
    const issues = [];

    // complemento: o que falta gastar de cada orçamento, já descontado o que está lançado
    const complements = [];
    const used = [];
    if (phase !== 'passado') {
      for (const b of activeBudgets(data, mk).filter((x) => x.project).sort((x, y) => (x.id < y.id ? -1 : 1))) {
        if (used.some((u) => overlaps(data, u, b))) { // proteção: dois aparelhos podem ter criado escopos iguais
          issues.push({ code: 'orcamento-sobreposto', text: `Orçamento “${b.name}” ignorado: cobre os mesmos gastos de outro.` });
          continue;
        }
        used.push(b);
        const st = budgetStatus(data, b, mk, lines);
        const special = b.months?.[mk] != null;
        const h = hyps.filter((x) => x.type === 'orcamento' && x.budgetId === b.id).at(-1);
        const expected = h ? h.cents : special ? b.months[mk] : b.expectedCents ?? st.limit;
        complements.push({ budget: b, expected, represented: st.used, cents: Math.max(0, expected - st.used), unknown: st.unknown, simulated: !!h });
      }
    }
    const extras = hyps.filter((h) => h.type === 'despesa');
    const complement = C.sum(complements, (c) => c.cents);
    const extra = C.sum(extras, (h) => h.cents);

    // receitas
    const incomes = C.monthIncome(data, mk);
    const accept = SCENARIOS[scenario].accept;
    const received = C.sum(incomes.filter((i) => i.received), (i) => i.cents);
    const eligible = incomes.filter((i) => !i.received && phase !== 'passado' && accept.includes(i.certainty));
    const left = incomes.filter((i) => !i.received && !eligible.includes(i));
    const extraIncome = C.sum(hyps.filter((h) => h.type === 'receita'), (h) => h.cents);
    const pending = C.sum(eligible, (i) => i.cents) + extraIncome;

    // qualidade da informação
    const unknown = lines.filter((l) => l.cents == null);
    const uncovered = unknown.filter((l) => !used.some((b) => inScope(data, b, l)));
    const unclassified = lines.filter((l) => l.catId === C.NONE);
    if (uncovered.length) issues.push({ code: 'sem-valor', text: `${uncovered.length} despesa(s) sem valor.` });
    if (unknown.length > uncovered.length) issues.push({ code: 'coberta', soft: true, text: `${unknown.length - uncovered.length} despesa(s) sem valor, cobertas pela estimativa de um orçamento.` });
    if (!incomes.some((i) => i.nature === 'fixa') && phase !== 'passado') issues.push({ code: 'sem-renda', text: 'Nenhuma renda fixa cadastrada.' });
    const noValue = incomes.filter((i) => i.cents == null).length;
    if (noValue) issues.push({ code: 'renda-sem-valor', text: `${noValue} receita(s) sem valor.` });
    if (phase === 'passado' && left.length) issues.push({ code: 'renda-pendente', text: `${left.length} receita(s) não marcada(s) como recebida(s).` });
    const lateIncome = eligible.filter((i) => i.due && C.isOverdue({ due: i.due }, mk, asOf)).length;
    if (lateIncome) issues.push({ code: 'renda-atrasada', text: `${lateIncome} receita(s) prevista(s) ainda não recebida(s).` });
    if (phase !== 'passado' && !complements.some((c) => !c.budget.eventId)) issues.push({ code: 'sem-orcamento', text: 'Sem estimativa para gastos do dia a dia, como alimentação.' });
    if (phase === 'passado' && !lines.length) issues.push({ code: 'sem-registro', text: 'Mês sem registros: não significa gasto zero.' });
    else if (phase === 'passado' && !closed) issues.push({ code: 'nao-fechado', soft: true, text: 'Mês ainda não conferido e fechado.' });
    if (phase !== 'passado') {
      for (const ev of eventsIn(data, mk)) {
        const has = lines.some((l) => l.eventId === ev.id) || used.some((b) => b.eventId === ev.id) || extras.some((h) => h.eventId === ev.id);
        if (!has) issues.push({ code: 'evento', text: `Evento “${ev.name}” sem nenhum gasto estimado.` });
      }
    }

    const expense = paid + open + complement + extra;
    const income = received + pending;
    return {
      mk, phase, closed, lines, incomes, complements, extras,
      paid, open, complement, extra, expense,
      received, pending, income, notCounted: C.sum(left, (i) => i.cents), notCountedList: left,
      balance: income - expense, realBalance: received - paid,
      unknown: unknown.length, uncovered: uncovered.length,
      unclassified: unclassified.length, unclassifiedCents: C.sum(unclassified, (l) => l.cents),
      issues, partial: issues.some((i) => !i.soft),
    };
  }
  const eventsIn = (data, mk) => C.alive(data.events).filter((e) => e.start.slice(0, 7) <= mk && e.end.slice(0, 7) >= mk);

  function projectYear(data, year, opts = {}) {
    let acc = 0;
    const months = C.yearMonths(year).map((mk) => {
      const m = projectMonth(data, mk, opts);
      acc += m.balance;
      return { ...m, accumulated: acc };
    });
    const t = (k) => C.sum(months, (m) => m[k]);
    return {
      year, months, partial: months.some((m) => m.partial), negative: months.filter((m) => m.balance < 0).map((m) => m.mk),
      totals: { income: t('income'), expense: t('expense'), balance: t('balance'), received: t('received'), paid: t('paid') },
    };
  }

  // compromissos que acabam no ano (fim cadastrado) e quanto liberam por mês
  function endings(data, year) {
    const out = [];
    for (const b of C.alive(data.bills)) {
      if (C.isIncome(b) || b.start === b.end) continue;
      const add = (x, name) => { if (x.end?.startsWith(String(year)) && x.start !== x.end) out.push({ name, end: x.end, inst: !!x.inst, cents: x === b ? C.plannedCents(data, b, x.end) : C.defaultCents(x, x.end) }); };
      add(b, b.name);
      for (const i of C.alive(b.items)) if (!b.end || !i.end || i.end < b.end) add(i, `${b.name}: ${i.name}`);
    }
    return out.sort((a, b) => (a.end < b.end ? -1 : a.end > b.end ? 1 : a.name < b.name ? -1 : 1));
  }

  // Mediana de meses fechados. Precisa de 3 ou mais e ignora gastos de eventos.
  function suggestAmount(data, catId, before) {
    const months = C.alive(data.closures).filter((c) => c.closed && c.id < before).map((c) => c.id).sort().slice(-6);
    if (months.length < 3) return null;
    const vals = [];
    for (const mk of months) {
      const own = C.monthLines(data, mk).filter((l) => !l.eventId && K.contains(data, catId, l.catId));
      if (own.some((l) => l.cents == null)) return null;
      vals.push(C.sum(own, (l) => l.cents));
    }
    const s = [...vals].sort((a, b) => a - b), h = s.length >> 1;
    return { cents: s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2), months, values: vals };
  }

  // ---------- reserva ----------
  // Aporte não é despesa e retirada não é renda: só mudam o saldo da reserva.
  function reserve(data, asOf = new Date()) {
    const g = C.alive(data.goals).find((x) => x.id === 'reserva');
    const today = C.dateKey(asOf);
    const done = C.alive(data.transfers).filter((t) => t.date <= today);
    const current = (g?.startCents ?? 0) + C.sum(done, (t) => (t.type === 'retirada' ? -t.cents : t.cents));
    if (!g) return { goal: null, current };
    const left = Math.max(0, g.targetCents - current);
    const now = C.monthKey(asOf);
    const first = g.from && g.from > now ? g.from : now;
    const months = g.deadline ? C.monthDiff(first, g.deadline) + 1 : null;
    const state = !left ? 'concluida' : months == null ? 'sem-prazo' : months <= 0 ? 'vencida' : 'andamento';
    return { goal: g, current, left, first, months, state,
      // arredonda para cima: o último aporte fica igual ou menor
      monthly: state === 'andamento' ? Math.ceil(left / months) : null };
  }
  function reservePath(data, year, projection, asOf = new Date()) {
    const r = reserve(data, asOf);
    if (!r.goal) return null;
    let acc = r.current;
    return projection.months.map((m) => {
      if (m.phase === 'passado' || m.mk < r.first) return { mk: m.mk, planned: 0, acc: null, capacity: 0 };
      const capacity = Math.max(0, m.balance - (r.goal.marginCents ?? 0));
      const wish = r.goal.plannedCents ?? r.monthly ?? 0;
      const planned = Math.min(Math.max(0, r.goal.targetCents - acc), capacity, wish);
      acc += planned;
      return { mk: m.mk, planned, acc, capacity, short: planned < Math.min(wish, r.goal.targetCents - acc + planned) };
    });
  }

  const api = { SCENARIOS, covers, budgetLimit, activeBudgets, scopeOf, hypOn, inScope, overlaps, budgetConflict, budgetStatus, projectMonth, projectYear, eventsIn, endings, suggestAmount, reserve, reservePath };
  root.ContasProjection = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
