'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../docs/finance-core.js');
const K = require('../docs/categories.js');
const P = require('../docs/projection.js');
const { bill, item, data, income, budget, asOf } = require('./ajuda.js');
const eq = assert.equal;
const FOOD = 'alimentacao', MARKET = 'alimentacao.supermercado';
const cat = (id) => [{ from: '2030-01', catId: id }];
const total = (d, mk) => C.sum(C.monthLines(d, mk), (l) => l.cents);
const proj = (d, mk = '2030-02', o = {}) => P.projectMonth(d, mk, { asOf, ...o });

test('pai com itens não soma em dobro', () => {
  const d = data({ bills: [bill('p', 30000, { items: [item('a', 10000), item('b', 20000)] })] });
  eq(C.monthLines(d, '2030-01').length, 2);
  eq(total(d, '2030-01'), 30000);
});

test('pago diferente da soma dos itens vira ajuste identificado, para mais e para menos', () => {
  for (const [paid, diff] of [[32000, 2000], [28000, -2000]]) {
    const d = data({ bills: [bill('p', 0, { items: [item('a', 10000), item('b', 20000)] })], months: { '2030-01': { p: { paid: true, paidCents: paid } } } });
    const adj = C.monthLines(d, '2030-01').find((l) => l.kind === 'ajuste');
    eq(adj.cents, diff);
    eq(total(d, '2030-01'), paid);
    eq(C.monthStats(d, '2030-01').paid, paid);
    d.months['2030-01'].p.items = { a: { paidCents: 10000 + diff } }; // conciliado por item
    assert.ok(!C.monthLines(d, '2030-01').some((l) => l.kind === 'ajuste'));
    eq(total(d, '2030-01'), paid);
  }
});

test('zero é valor; vazio é desconhecido', () => {
  const d = data({ bills: [bill('z', 0), bill('n', null)] });
  const s = C.monthStats(d, '2030-01');
  eq(s.nMissing, 1);
  eq(C.monthLines(d, '2030-01').find((l) => l.billId === 'z').cents, 0);
  eq(proj(d).uncovered, 1);
  assert.ok(proj(d).partial);
});

test('item sem valor continua pendente mesmo com o pai pago', () => {
  const d = data({ bills: [bill('p', 0, { items: [item('a', 100), item('b', null)] })], months: { '2030-01': { p: { paid: true, paidCents: 500 } } } });
  const l = C.monthLines(d, '2030-01');
  eq(l.find((x) => x.itemId === 'b').cents, null);
  eq(C.sum(l, (x) => x.cents), 500);
  eq(C.monthStats(d, '2030-01').nMissing, 1);
});

test('mudança de valor, parcelas, avulsa e pai encerrado', () => {
  const d = data({ bills: [
    bill('r', 10000, { amounts: [{ from: '2030-01', cents: 10000 }, { from: '2030-03', cents: 12000 }] }),
  ] });
  assert.deepEqual(['2030-01', '2030-02', '2030-03', '2030-04'].map((m) => total(d, m)), [10000, 10000, 12000, 12000]);
  const p = data({ bills: [bill('x', 100, { inst: { first: '2030-01', total: 3 }, end: '2030-03' })] });
  assert.deepEqual(['2030-01', '2030-03', '2030-04'].map((m) => total(p, m)), [100, 100, 0]);
  eq(C.instIndex(p.bills[0], '2030-03'), 3);
  const a = data({ bills: [bill('g', 100, { start: '2030-02', end: '2030-02' })] });
  assert.deepEqual(['2030-01', '2030-02', '2030-03'].map((m) => total(a, m)), [0, 100, 0]);
  const f = data({ bills: [bill('p', 0, { end: '2030-01', items: [item('a', 500)] })] });
  eq(total(f, '2030-02'), 0);
});

test('item parcelado: 9/10 neste mês, 10/10 no próximo e depois sai', () => {
  const d = data({ bills: [bill('cartao', 0, { items: [item('x', 10000, { inst: { first: '2029-05', total: 10 }, end: '2030-02' }), item('fixo', 500)] })] });
  const at = (mk) => C.monthLines(d, mk).find((l) => l.itemId === 'x');
  assert.deepEqual([at('2030-01').inst, at('2030-02').inst, at('2030-03')], [{ k: 9, total: 10 }, { k: 10, total: 10 }, undefined]);
  eq(at('2030-01').nature, 'parcela');
  eq(C.monthLines(d, '2030-01').find((l) => l.itemId === 'fixo').inst, null);
  assert.deepEqual(['2030-02', '2030-03'].map((m) => total(d, m)), [10500, 500]);
  assert.deepEqual(P.endings(d, 2030).map((e) => [e.name, e.end, e.inst]), [['cartao: x', '2030-02', true]]);
});

test('orçamento residual: 1000 com 300 pagos e 150 a pagar', () => {
  const d = data({
    bills: [bill('a', 30000, { cats: cat(MARKET) }), bill('marcador', 0, { items: [item('b', 15000, { cats: cat(MARKET) })] })],
    months: { '2030-01': { a: { paid: true } } }, budgets: [budget('o', FOOD, 100000)],
  });
  const m = proj(d, '2030-01');
  eq(m.complement, 55000);
  eq(m.expense, 100000);
  d.months['2030-01'].a.paidCents = 95000; // 950 + 150 = 1100: passa do limite
  const n = proj(d, '2030-01');
  eq(n.complement, 0);
  eq(n.expense, 110000);
  eq(-P.budgetStatus(d, d.budgets[0], '2030-01').left, 10000);
});

test('reserva de 1000: compras dentro da conta não somam até passar do valor', () => {
  const mercado = bill('mercado', null, { cats: cat(MARKET), items: [] }); // itens herdam a categoria da conta
  const d = data({ bills: [income('s', 500000), bill('aluguel', 200000), mercado], budgets: [budget('o', FOOD, 100000)] });
  const seen = [];
  for (const cents of [0, 30000, 70000, 10000]) {
    if (cents) mercado.items.push(item('i' + mercado.items.length, cents, { start: '2030-02', end: '2030-02' }));
    seen.push(proj(d).expense);
  }
  assert.deepEqual(seen, [300000, 300000, 300000, 310000]);
  eq(proj(d, '2030-03').expense, 300000); // no mês seguinte a reserva volta inteira
  mercado.items[0].cats = cat('pet');
  eq(proj(d).expense, 200000 + 30000 + 100000); // categoria própria do item vale mais que a da conta
});

test('mercado e combustível valem só no mês; as reservas dos dois não se misturam', () => {
  eq(!!K.monthOnly(MARKET) && !!K.monthOnly('transporte.combustivel'), true);
  eq(K.monthOnly('transporte'), null);
  const FUEL = 'transporte.combustivel';
  const g = bill('gasolina', null, { cats: cat(FUEL), items: [] });
  const d = data({ bills: [income('s', 500000), g], budgets: [budget('o', FOOD, 100000), budget('c', FUEL, 40000)] });
  eq(proj(d).expense, 140000);
  g.items.push(item('a', 40000, { start: '2030-02', end: '2030-02' }));
  eq(proj(d).expense, 140000);
  g.items.push(item('b', 5000, { start: '2030-02', end: '2030-02' }));
  eq(proj(d).expense, 145000);
  eq(proj(d, '2030-03').expense, 140000);
});

test('um limite para várias categorias: soma uma vez, sem misturar com o resto', () => {
  const HIG = 'pessoal.higiene-e-cuidados-pessoais';
  const b = budget('o', FOOD, 100000, { catIds: K.HOUSEHOLD });
  const d = data({ bills: [income('s', 500000), bill('m', 60000, { cats: cat(MARKET) }), bill('h', 20000, { cats: cat(HIG) }), bill('l', 10000, { cats: cat('casa.limpeza') }), bill('perfume', 8000, { cats: cat('pessoal.demais') })], budgets: [b] });
  const p = proj(d);
  assert.deepEqual([p.expense, p.complements[0].represented, p.complement], [108000, 90000, 10000]);
  eq(!!P.budgetConflict(d, budget('x', HIG, 100)), true);
  eq(P.budgetConflict(d, budget('x', 'transporte.combustivel', 100)), null);
});

test('meta de economia só vale no otimizado e não toca em conta paga nem em valor do mês', () => {
  const goal = { goal: true, off: true, from: '2030-02', to: null };
  const d = data({ bills: [income('s', 500000), bill('net', 12900), bill('gp', 1500)], hypotheses: [{ id: 'a', type: 'valor', billId: 'net', cents: 10900, ...goal }, { id: 'b', type: 'termino', billId: 'gp', ...goal }] });
  const at = (scenario, mk = '2030-02') => P.projectMonth(d, mk, { scenario, asOf: new Date(2030, 0, 10) }).expense;
  assert.deepEqual(['conservador', 'base', 'otimista', 'otimizado'].map((s) => at(s)), [14400, 14400, 14400, 10900]);
  eq(at('otimizado', '2030-01'), 14400);
  d.months['2030-02'] = { net: { cents: 13500 } };
  eq(at('otimizado'), 13500);
  d.months['2030-02'] = { net: { paid: true } };
  eq(at('otimizado'), 12900);
  d.months = {};
  d.hypotheses[0].skip = true;
  eq(at('otimizado'), 12900);
});

test('orçamentos sobrepostos na projeção são recusados e nunca somam duas vezes', () => {
  const d = data({ budgets: [budget('mae', FOOD, 100000)] });
  const filho = budget('sub', MARKET, 80000);
  eq(P.budgetConflict(d, filho).id, 'mae');
  eq(P.budgetConflict(d, { ...filho, project: false }), null);
  eq(P.budgetConflict(d, budget('t', 'transporte', 1)), null);
  eq(P.budgetConflict(d, budget('geral', null, 1)).id, 'mae');
  d.budgets.push(filho); // chegou de outro aparelho
  const m = proj(d);
  eq(m.complement, 100000);
  assert.ok(m.issues.some((i) => i.code === 'orcamento-sobreposto'));
});

test('despesa sem valor dentro de um orçamento fica coberta, não zerada', () => {
  const d = data({ bills: [bill('a', null, { cats: cat(MARKET) }), income('s', 100)], budgets: [budget('o', FOOD, 1000)] });
  const m = proj(d);
  eq(m.uncovered, 0);
  eq(m.expense, 1000);
  assert.ok(m.issues.some((i) => i.code === 'coberta'));
  d.months['2030-02'] = { a: { cents: 400 } };
  eq(proj(d).expense, 1000);
});

test('salário previsto 1500 e recebido 1400 conta 1400', () => {
  const d = data({ bills: [income('s', 150000)], months: { '2030-01': { s: { paid: true, paidCents: 140000 } } } });
  const m = proj(d, '2030-01');
  eq(m.received, 140000);
  eq(m.income, 140000);
  eq(proj(d).income, 150000);
});

test('receita variável entra conforme o cenário e só uma vez', () => {
  const v = (id, certainty) => income(id, 50000, { nature: 'variavel', certainty, start: '2030-02', end: '2030-02', amounts: [{ from: '2030-02', cents: 50000 }] });
  const d = data({ bills: [v('certa', 'confirmada'), v('plano', 'planejada'), v('talvez', 'incerta')] });
  const inc = (scenario) => proj(d, '2030-02', { scenario }).income;
  assert.deepEqual(['conservador', 'base', 'otimista'].map(inc), [50000, 100000, 150000]);
  d.months['2030-02'] = { talvez: { paid: true, paidCents: 50000 } };
  eq(inc('conservador'), 100000);
  eq(inc('otimista'), 150000);
});

test('reclassificar não muda o total e respeita o período escolhido', () => {
  const d = data({ bills: [bill('p', 0, { items: [item('a', 100), item('b', 200)] })] });
  const at = (mk) => C.monthLines(d, mk).find((l) => l.itemId === 'a').catId;
  K.classify(d, '2030-03', 'p', 'a', 'lazer', 'frente');
  assert.deepEqual([at('2030-02'), at('2030-03'), at('2030-04')], [C.NONE, 'lazer', 'lazer']);
  K.classify(d, '2030-04', 'p', 'a', 'pet', 'mes');
  assert.deepEqual([at('2030-03'), at('2030-04'), at('2030-05')], ['lazer', 'pet', 'lazer']);
  K.classify(d, '2030-04', 'p', 'a', 'viagem', 'tudo');
  assert.deepEqual([at('2030-01'), at('2030-04')], ['viagem', 'viagem']);
  const g = C.groupLines(C.monthLines(d, '2030-04'), (l) => l.catId);
  eq(C.sum(g, (x) => x.cents), 300);
});

test('alimentação da viagem conta uma vez no total e aparece nos dois filtros', () => {
  const d = data({
    bills: [bill('jantar', 5000, { cats: cat('alimentacao.refeicoes-fora'), eventId: 'v' })],
    events: [{ id: 'v', name: 'Viagem', start: '2030-01-05', end: '2030-01-20' }],
    budgets: [budget('casa', FOOD, 10000), budget('viagem', null, 20000, { eventId: 'v', to: '2030-01' })],
  });
  const m = proj(d, '2030-01');
  eq(m.open, 5000);
  eq(m.expense, 5000 + 10000 + 15000);
  const l = m.lines;
  eq(l.filter((x) => x.eventId === 'v').length, 1);
  eq(l.filter((x) => K.contains(d, FOOD, x.catId)).length, 1);
});

test('reserva: aporte não é despesa; meta 5000 em 11 meses', () => {
  const d = data({ bills: [income('s', 100000)], goals: [{ id: 'reserva', targetCents: 500000, startCents: 0, from: '2030-02', deadline: '2030-12', marginCents: 0 }] });
  const r = P.reserve(d, asOf);
  eq(r.months, 11);
  eq(r.monthly, 45455);
  const before = proj(d, '2030-01').balance;
  d.transfers.push({ id: 't', type: 'aporte', cents: 20000, date: '2030-01-05' });
  eq(proj(d, '2030-01').balance, before);
  eq(P.reserve(d, asOf).current, 20000);
  d.transfers.push({ id: 'u', type: 'retirada', cents: 5000, date: '2030-01-06' });
  eq(P.reserve(d, asOf).current, 15000);
  const y = P.projectYear(d, 2030, { asOf });
  const path = P.reservePath(d, 2030, y, asOf);
  eq(path[0].planned, 0);
  eq(path.at(-1).acc, 500000);
  d.goals[0].deadline = '2029-12';
  eq(P.reserve(d, asOf).state, 'vencida');
  eq(P.reserve(d, asOf).monthly, null);
});

test('mês passado sem registro é sinalizado e não vira base de sugestão', () => {
  const d = data();
  assert.ok(P.projectMonth(d, '2029-11', { asOf }).issues.some((i) => i.code === 'sem-registro'));
  eq(P.suggestAmount(d, FOOD, '2030-01'), null);
  d.bills = [bill('m', 100, { start: '2029-10', amounts: [{ from: '2029-10', cents: 100 }, { from: '2029-11', cents: 300 }, { from: '2029-12', cents: 200 }], cats: [{ from: '2029-10', catId: MARKET }] })];
  d.closures = ['2029-10', '2029-11'].map((id) => ({ id, closed: true }));
  eq(P.suggestAmount(d, FOOD, '2030-01'), null);
  d.closures.push({ id: '2029-12', closed: true });
  eq(P.suggestAmount(d, FOOD, '2030-01').cents, 200);
});

test('simular redução de 200 melhora o saldo em 200 e não altera o real', () => {
  const d = data({ bills: [income('s', 500000), bill('a', 100000)], budgets: [budget('o', FOOD, 140000)] });
  const copy = JSON.stringify(d.bills);
  d.hypotheses.push({ id: 'h', type: 'orcamento', budgetId: 'o', cents: 120000, from: '2030-02', to: null });
  const ref = proj(d, '2030-02', { hypotheses: false }), sim = proj(d);
  eq(sim.balance - ref.balance, 20000);
  eq(sim.expense - ref.expense, -20000);
  eq(sim.realBalance, ref.realBalance);
  eq(JSON.stringify(d.bills), copy);
  d.hypotheses.push({ id: 'g', type: 'despesa', cents: 7000, from: '2030-02', to: '2030-02' }, { id: 't', type: 'termino', billId: 'a', from: '2030-03', to: null });
  eq(proj(d).expense, 100000 + 120000 + 7000);
  eq(proj(d, '2030-03').expense, 120000);
});

test('ano: soma fluxos, separa passado e aponta meses negativos', () => {
  const d = data({ bills: [income('s', 1000), bill('a', 900), bill('x', 500, { start: '2030-05', end: '2030-05', amounts: [{ from: '2030-05', cents: 500 }] })] });
  const y = P.projectYear(d, 2030, { asOf: new Date(2030, 2, 10) });
  assert.deepEqual(y.months.slice(1, 4).map((m) => m.phase), ['passado', 'atual', 'futuro']);
  assert.ok(y.negative.includes('2030-05'));
  eq(y.months.at(-1).accumulated, y.totals.balance);
  eq(y.months[0].income, 0); // salário passado não marcado como recebido não é inventado
});

test('fim de compromisso aparece com o valor que libera', () => {
  const d = data({ bills: [bill('p', 100, { inst: { first: '2030-01', total: 3 }, end: '2030-03' }), bill('uma', 5, { end: '2030-01' })] });
  assert.deepEqual(P.endings(d, 2030).map((e) => [e.name, e.end, e.cents]), [['p', '2030-03', 100]]);
});

test('dinheiro em centavos e leitura pt-BR', () => {
  eq(C.toCents(0.1) + C.toCents(0.2), 30);
  eq(C.toCents(29.7), 2970);
  const ok = { '1.250,00': 125000, '49,9': 4990, 'R$ 1.250': 125000, '12.5': 1250, '0': 0, '': null, '1250': 125000 };
  for (const [t, v] of Object.entries(ok)) eq(C.parseMoney(t), v, t);
  for (const t of ['-5', '1,234', 'abc', '1,2,3', '1e5', '1.25,00']) assert.ok(Number.isNaN(C.parseMoney(t)), t);
});

test('meses e datas', () => {
  eq(C.shiftMonth('2030-01', -1), '2029-12');
  eq(C.shiftMonth('2030-12', 1), '2031-01');
  eq(C.monthDiff('2029-11', '2030-02'), 3);
  assert.ok(C.isDate('2028-02-29') && !C.isDate('2030-02-29') && !C.isDate('2030-13-01'));
});

test('sugestão usa a conta agrupadora quando o item sozinho não diz nada', () => {
  const d = data({ bills: [] });
  eq(K.suggest(d, 'Loja Qualquer', null, 'Mercado').catId, MARKET);
  eq(K.suggest(d, 'Show', null, 'Gasolina').catId, 'transporte.combustivel');
  eq(K.suggest(d, 'Show', null, 'Cartão do Fulano'), null);
});

test('sugestão de categoria: regra, histórico e ambiguidade', () => {
  const d = data({ bills: [] });
  eq(K.suggest(d, 'Supermercado Exemplo').catId, MARKET);
  eq(K.suggest(d, 'Zzz'), null);
  d.bills = [bill('Zzz', 1, { cats: cat('pet') })];
  eq(K.suggest(d, 'zzz').catId, 'pet');
  d.bills.push({ ...bill('q', 1, { cats: cat('lazer') }), name: 'ZZZ' });
  eq(K.suggest(d, 'zzz'), null);
});
