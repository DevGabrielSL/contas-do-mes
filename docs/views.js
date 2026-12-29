'use strict';
// Telas Análise e Projeção, com orçamentos, simulações, eventos, categorias e reserva.
const plain = (cents) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pctText = (a, b) => (b ? `${Math.round(100 * a / b)}%` : '');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const section = (title, action, ...kids) => h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', {}, title), action), kids);
const link = (text, onclick) => h('button', { class: 'link', onclick }, text);
const segmented = (label, options, value, onchange) => h('div', { class: 'tabs', role: 'group', 'aria-label': label },
  options.map(([v, l]) => h('button', { class: v === value ? 'active' : '', 'aria-pressed': String(v === value), onclick: () => onchange(v) }, l)));
const eventName = (id) => data.events.find((e) => e.id === id)?.name ?? 'Evento removido';
const dayMonth = (d) => civil(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

// ---------- Análise ----------
const an = { mode: 'previsto', span: 1, by: 'categoria', event: '', nature: '' };
const DIMS = {
  categoria: { name: 'Categoria', key: (l) => K.rootOf(data, l.catId), label: (k) => K.label(data, k) },
  loja: { name: 'Estabelecimento', key: (l) => l.store ?? '', label: (k) => k || 'Não informado' },
  grupo: { name: 'Grupo de pagamento', key: (l) => l.group, label: (k) => k },
  conta: { name: 'Conta agrupadora', key: (l) => l.parentName ?? '', label: (k) => k || 'Contas separadas' },
  pessoa: { name: 'De quem', key: (l) => l.person ?? '', label: (k) => k || 'Não informado' },
  evento: { name: 'Evento', key: (l) => l.eventId ?? '', label: (k) => (k ? eventName(k) : 'Sem evento') },
};
const spanMonths = (end, n) => Array.from({ length: n }, (_, i) => shiftMonth(end, i - n + 1));
function anLines(end = cur, mode = an.mode) {
  return spanMonths(end, an.span).flatMap((mk) => C.monthLines(data, mk))
    .filter((l) => (mode === 'previsto' || l.paid) && (!an.nature || l.nature === an.nature)
      && (!an.event || (an.event === 'sem' ? !l.eventId : l.eventId === an.event)));
}
const linesTotal = (lines) => C.sum(lines, (l) => l.cents);

function renderAnalise() {
  const root = $('viewAnalise');
  const lines = anLines();
  const total = linesTotal(lines);
  const unknown = lines.filter((l) => l.cents == null);
  const pend = lines.filter((l) => l.catId === C.NONE);
  const set = (k) => (v) => { an[k] = v; render(); };
  const pick = (label, options, k) => h('label', {}, label, h('select', { onchange: (e) => set(k)(e.target.value) }, options.map(([v, l]) => new Option(l, v, false, String(v) === String(an[k])))));

  const month = P.projectMonth(data, cur);
  const complement = an.mode === 'previsto' && an.span === 1 && !an.event && !an.nature ? month.complement : 0;
  const period = an.span === 1 ? monthLabel(cur) : `${an.span} meses até ${monthLabel(cur).toLowerCase()}`;

  // comparação só entre períodos do mesmo tamanho e com registros
  const prev = anLines(shiftMonth(cur, -an.span));
  const partial = an.mode === 'realizado' && cur >= monthKey(new Date());
  let compare = 'Sem registros no período anterior para comparar.';
  if (prev.length) {
    const d = total - linesTotal(prev);
    compare = `${d === 0 ? 'Igual ao' : `${brl.format(Math.abs(d))} ${d > 0 ? 'a mais que' : 'a menos que'} o`} período anterior${partial ? ' (este período ainda não terminou)' : complement ? ', contando só o que já foi lançado' : ''}${prev.some((l) => l.cents == null) || unknown.length ? ', só entre valores conhecidos' : ''}.`;
  }

  put(root,
    segmented('Visão', [['realizado', 'Já pago'], ['previsto', 'Previsão de fechamento']], an.mode, set('mode')),
    h('div', { class: 'filters' },
      pick('Período', [[1, '1 mês'], [3, '3 meses'], [6, '6 meses'], [12, '12 meses']], 'span'),
      pick('Ver por', Object.entries(DIMS).map(([k, d]) => [k, d.name]), 'by'),
      pick('Evento', [['', 'Todos'], ['sem', 'Sem evento'], ...C.alive(data.events).map((e) => [e.id, e.name])], 'event'),
      pick('Tipo', [['', 'Todos'], ['recorrente', 'Recorrentes'], ['avulsa', 'Avulsos'], ['parcela', 'Parcelas']], 'nature')),
    h('section', { class: 'panel headline' },
      h('span', { class: 'eyebrow2' }, an.mode === 'realizado' ? `Pago em ${period}` : `Previsto para ${period}`),
      h('strong', { class: 'figure' }, brl.format(total + complement)),
      complement ? h('p', { class: 'hint' }, `${brl.format(total)} já lançados + ${brl.format(complement)} que ainda cabem nos orçamentos.`) : null,
      h('p', { class: 'hint' }, compare),
      unknown.length || pend.length ? h('p', { class: 'hint warn-text' }, [unknown.length && plural(unknown.length, 'gasto sem valor', 'gastos sem valor'), pend.length && `${brl.format(linesTotal(pend))} sem categoria`].filter(Boolean).join(' · ')) : null),
    rankSection(lines, total),
    pendingSection(pend, unknown),
    budgetSection(),
    foodSection(lines, total),
    savingSection());
}

function bars(groups, total, labelOf, onpick) {
  const top = Math.max(1, ...groups.map((g) => g.cents));
  return groups.map((g) => h(onpick ? 'button' : 'div', { class: 'gbar', onclick: onpick && (() => onpick(g)) },
    h('span', { class: 'gbar-top' }, h('span', { class: 'gname' }, labelOf(g.key)), h('b', {}, g.n === g.unknown ? 'sem valor' : brl.format(g.cents)), h('small', {}, g.cents > 0 ? pctText(g.cents, total) : '')),
    h('span', { class: 'gtrack' }, h('span', { class: 'gfill', style: `width:${g.cents > 0 ? Math.max(1.5, 100 * g.cents / top) : 0}%` }))));
}
function rankSection(lines, total) {
  const dim = DIMS[an.by];
  const groups = C.groupLines(lines, dim.key);
  return section(`Para onde foi, por ${dim.name.toLowerCase()}`, an.by === 'categoria' ? link('Categorias', openCategories) : null,
    groups.length ? bars(groups, total, dim.label, (g) => openGroup(dim.label(g.key), dim, g)) : h('p', { class: 'hint' }, 'Nenhum gasto neste período.'),
    groups.length ? h('p', { class: 'foot' }, `Percentual sobre ${brl.format(total)} com valor conhecido. Toque para ver os lançamentos.`) : null);
}
// linhas de lançamento: usadas em todos os detalhamentos
function lineRow(l) {
  const sub = [l.inst?.k && `parcela ${l.inst.k}/${l.inst.total}`, l.parentName && `em ${l.parentName}`, an.span > 1 && `${monthShort(l.mk)} ${l.mk.slice(0, 4)}`, l.date && dayMonth(l.date), l.paid ? 'pago' : 'a pagar', l.eventId && eventName(l.eventId), l.origin === 'herdado' && 'valor previsto'].filter(Boolean).join(' · ');
  return h('div', { class: 'line' },
    h('div', {}, h('span', {}, l.name), h('small', {}, sub),
      l.kind === 'ajuste' ? h('small', { class: 'warn-text' }, 'O valor pago é diferente da soma dos itens. Informe o pago de cada item em Detalhes.')
        : h('button', { class: 'chip' + (l.catId === C.NONE ? ' warn' : ''), onclick: (e) => { e.target.closest('dialog')?.close(); openClassify(l.mk, l.billId, l.itemId); } }, l.catId === C.NONE ? 'Classificar' : K.label(data, l.catId))),
    h('b', {}, l.cents == null ? 'sem valor' : brl.format(l.cents)));
}
function openGroup(title, dim, g) {
  const months = spanMonths(cur, 6);
  const series = months.map((mk) => {
    const own = C.monthLines(data, mk).filter((l) => dim.key(l) === g.key && (an.mode === 'previsto' || l.paid));
    return { mk, cents: own.length ? linesTotal(own) : null };
  });
  const subs = an.by === 'categoria' ? C.groupLines(g.lines, (l) => l.catId) : [];
  infoDlg(title,
    h('strong', { class: 'figure' }, brl.format(g.cents)), g.unknown ? h('p', { class: 'hint warn-text' }, plural(g.unknown, 'gasto sem valor', 'gastos sem valor')) : null,
    subs.length > 1 ? [h('h3', { class: 'sec-title' }, 'Por subcategoria'), bars(subs, g.cents, (k) => (k === g.key ? 'Geral' : data.categories.find((c) => c.id === k)?.name ?? k))] : null,
    h('h3', { class: 'sec-title' }, 'Últimos 6 meses'), columns(series.map((s) => ({ ...s, label: monthShort(s.mk), title: monthLabel(s.mk) })), `Evolução de ${title}`),
    h('h3', { class: 'sec-title' }, 'Lançamentos'), [...g.lines].sort((a, b) => (b.cents ?? 0) - (a.cents ?? 0)).map(lineRow));
}

// Colunas mensais. Negativos descem da linha do zero; mês sem registro fica vazio e escrito.
function columns(points, label, onpick) {
  const vals = points.map((p) => p.cents ?? 0);
  const hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const W = 340, H = 150, T = 16, B = 20, plot = H - T - B, range = hi - lo || 1;
  const y = (v) => T + plot * (hi - v) / range;
  const slot = W / points.length, bw = Math.min(20, slot - 8);
  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': label });
  const out = h('p', { class: 'chart-readout', 'aria-live': 'polite' }, points.some((p) => p.cents != null) ? 'Toque numa coluna para ver o valor.' : 'Sem registros nestes meses.');
  if (hi > 0) svg.append(s('line', { class: 'grid', x1: 0, x2: W, y1: y(hi), y2: y(hi) }), s('text', { class: 'axis', x: 0, y: y(hi) - 4 }, brl.format(hi)));
  if (lo < 0) svg.append(s('text', { class: 'axis', x: 0, y: Math.min(H - B - 3, y(lo) - 4) }, brl.format(lo)));
  points.forEach((p, i) => {
    const x = slot * i + (slot - bw) / 2;
    const say = `${p.title}: ${p.cents == null ? 'sem registros' : brl.format(p.cents)}${p.note ? ` (${p.note})` : ''}`;
    const g = s('g', { class: `col${p.future ? ' future' : ''}${p.cents < 0 ? ' minus' : ''}`, tabindex: 0, role: onpick ? 'button' : 'img', 'aria-label': say });
    const hgt = Math.abs(y(p.cents ?? 0) - y(0));
    if (hgt > 0) {
      const r = Math.min(4, hgt), y0 = y(0), y1 = y(p.cents), d = p.cents > 0 ? 1 : -1;
      g.append(s('path', { d: `M${x},${y0}V${y1 + d * r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + d * r}V${y0}Z` }));
    }
    g.append(s('text', { class: 'mlabel', x: x + bw / 2, y: H - 5, 'text-anchor': 'middle' }, p.label), s('rect', { class: 'hit', x: slot * i, y: 0, width: slot, height: H }));
    const show = () => { out.textContent = say; };
    g.addEventListener('pointerenter', show);
    g.addEventListener('focus', show);
    const go = () => { show(); onpick?.(p); };
    g.addEventListener('click', go);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    svg.append(g);
  });
  svg.append(s('line', { class: 'base', x1: 0, x2: W, y1: y(0), y2: y(0) }));
  return h('div', { class: 'chart' }, svg, out);
}

function pendingSection(pend, unknown) {
  const items = pend.filter((l) => l.kind !== 'ajuste'), adj = pend.filter((l) => l.kind === 'ajuste');
  if (!items.length && !unknown.length && !adj.length) return null;
  const seen = new Set();
  const uniq = items.filter((l) => !seen.has(l.id) && seen.add(l.id));
  const guess = (l) => {
    const b = billById(l.billId), x = l.itemId ? b.items.find((i) => i.id === l.itemId) : b;
    return K.suggest(data, x.name, x.store, l.itemId && b.name);
  };
  const ready = uniq.map((l) => ({ l, s: guess(l) })).filter((x) => x.s);
  const acceptAll = () => {
    const text = ready.map(({ l, s }) => `${l.parentName ? `${l.parentName}: ` : ''}${l.name} → ${K.label(data, s.catId)}`).join('\n');
    if (!confirm(`Aplicar estas categorias, de cada mês em diante?\n\n${text}`)) return;
    if (![...new Set(ready.map((x) => x.l.mk))].every(guardOpen)) return;
    act(plural(ready.length, 'gasto classificado', 'gastos classificados'), () => { for (const { l, s } of ready) K.classify(data, l.mk, l.billId, l.itemId, s.catId, 'frente'); });
  };
  const rows = uniq.slice(0, an.all ? undefined : 8).map((l) => {
    const s = guess(l);
    return h('div', { class: 'line' }, h('div', {}, h('span', {}, l.name), h('small', {}, [l.parentName && `em ${l.parentName}`, l.cents == null ? 'sem valor' : brl.format(l.cents)].filter(Boolean).join(' · '))),
      h('div', { class: 'line-actions' },
        s && h('button', { class: 'chip', title: 'Aceitar a sugestão para este gasto', onclick: () => {
          if (guardOpen(l.mk)) act(`${l.name}: ${K.label(data, s.catId)}`, () => K.classify(data, l.mk, l.billId, l.itemId, s.catId, 'frente'));
        } }, `✓ ${K.label(data, s.catId).split(' › ').at(-1)}`),
        h('button', { class: 'chip warn', onclick: () => openClassify(l.mk, l.billId, l.itemId) }, s ? 'Outra' : 'Classificar')));
  });
  return section('Para revisar', ready.length > 1 ? link(`Aceitar ${ready.length} sugestões`, acceptAll) : null,
    rows, uniq.length > 8 ? link(an.all ? 'Mostrar menos' : `Ver todos os ${uniq.length}`, () => { an.all = !an.all; render(); }) : null,
    unknown.length ? h('div', { class: 'line' }, h('div', {}, h('span', {}, plural(unknown.length, 'gasto sem valor', 'gastos sem valor')), h('small', {}, [...new Set(unknown.map((l) => l.name))].slice(0, 5).join(', '))), link('Preencher', () => { cur = unknown[0].mk; view = 'contas'; render(); openDialog(billById(unknown[0].billId)); })) : null,
    adj.map((l) => h('div', { class: 'line' }, h('div', {}, h('span', {}, l.parentName), h('small', {}, `${brl.format(l.cents)} de diferença entre o pago e a soma dos itens`)), link('Conciliar', () => { cur = l.mk; view = 'contas'; render(); openDialog(billById(l.billId)); }))));
}

// ---------- orçamentos ----------
const budgetScope = (b) => [P.scopeOf(b).map((c) => (c ? K.label(data, c) : 'Todos os gastos')).join(', '), b.eventId ? eventName(b.eventId) : null].filter(Boolean).join(' · ');
function budgetSection() {
  const list = P.activeBudgets(data, cur);
  const now = monthKey(new Date());
  return section(`Orçamentos de ${monthLabel(cur).toLowerCase()}`, link('Novo', () => openBudget()),
    list.length ? list.map((b) => {
      const st = P.budgetStatus(data, b, cur);
      const warn = (b.warnPct ?? 80) / 100;
      const state = st.pct > 1 ? ['over', st.paid > st.limit ? `Passou ${brl.format(-st.left)}` : `Vai passar ${brl.format(-st.left)} ao pagar o que falta`]
        : st.pct >= warn ? ['near', `Atenção: ${Math.round(st.pct * 100)}% usado`] : ['', `Restam ${brl.format(st.left)}`];
      let pace = null;
      if (cur === now && st.left > 0) {
        const days = daysIn(cur) - new Date().getDate() + 1;
        pace = `${plural(days, 'dia', 'dias')} até o fim do mês: dá ${brl.format(Math.floor(st.left / days))} por dia${days > 7 ? ` ou ${brl.format(Math.floor(st.left * 7 / days))} por semana` : ''}, só dividindo o que resta.`;
      }
      return h('button', { class: `budget ${state[0]}`, onclick: () => openBudget(b) },
        h('span', { class: 'gbar-top' }, h('span', { class: 'gname' }, b.name), h('b', {}, `${brl.format(st.used)} de ${brl.format(st.limit)}`)),
        h('span', { class: 'gtrack' }, h('span', { class: 'gfill', style: `width:${Math.min(100, st.pct * 100)}%` })),
        h('small', {}, `${state[1]} · ${brl.format(st.paid)} pago, ${brl.format(st.open)} a pagar${st.unknown ? ` · ${plural(st.unknown, 'gasto sem valor', 'gastos sem valor')}` : ''}`),
        b.catIds?.length > 1 && st.used ? h('small', {}, C.groupLines(st.lines, (l) => l.catId).filter((g) => g.cents).map((g) => `${K.label(data, g.key).split(' › ').at(-1)} ${brl.format(g.cents)}`).join(' · ')) : null,
        pace && h('small', {}, pace));
    }) : h('p', { class: 'hint' }, 'Defina quanto pretende gastar por mês, por exemplo com alimentação. O orçamento também completa a projeção dos próximos meses.'));
}
function openBudget(b = null, preset = {}) {
  const limit = b ? P.budgetLimit(b, cur) : null;
  const sug = P.suggestAmount(data, b?.catId ?? 'alimentacao', monthKey(new Date()));
  formDlg({
    title: b ? `Orçamento · ${monthLabel(cur)}` : 'Novo orçamento',
    intro: b ? budgetScope(b) : sug ? `Mediana de alimentação em ${sug.months.length} meses fechados: ${brl.format(sug.cents)}.` : 'Com três meses fechados, o app passa a sugerir um valor pelo seu histórico.',
    fields: [
      { key: 'cat', label: 'Categoria', type: 'cat', value: b ? b.catId ?? '' : preset.catId ?? 'alimentacao', blank: 'Todos os gastos' },
      { key: 'shared', label: 'Incluir limpeza, higiene e cuidados pessoais no mesmo limite', type: 'check', value: b?.catIds?.length > 1, when: (v) => v.cat === 'alimentacao', hint: 'Cada gasto continua na categoria dele; só o limite é um só.' },
      { key: 'event', label: 'Quais gastos', type: 'select', options: [['', 'Do mês normal (fora de eventos)'], ...C.alive(data.events).map((e) => [e.id, `Só de ${e.name}`])], value: b?.eventId ?? preset.eventId ?? '' },
      { key: 'limit', label: 'Limite por mês (R$)', type: 'money', value: limit, required: true },
      ...(b ? [{ key: 'when', label: 'Este valor vale', type: 'select', options: [['frente', 'Deste mês em diante'], ['mes', `Só em ${monthLabel(cur).toLowerCase()}`]], value: b.months?.[cur] != null ? 'mes' : 'frente' }] : []),
      { key: 'project', label: 'Usar na projeção como gasto esperado', type: 'check', value: b ? b.project : true, hint: 'A projeção soma só o que falta gastar, descontando o que já está lançado.' },
      { key: 'expected', label: 'Gasto esperado, se diferente do limite (R$)', type: 'money', value: b?.expectedCents, when: (v) => v.project },
      { key: 'to', label: 'Último mês (vazio = sem fim)', type: 'month', value: b?.to ?? preset.to ?? '', half: true },
      { key: 'warn', label: 'Avisar ao chegar em (%)', type: 'number', value: b?.warnPct ?? 80, half: true },
    ],
    remove: b && (() => act(`${b.name}: orçamento encerrado`, () => { if (b.from < cur) b.to = shiftMonth(cur, -1); else b.deleted = true; })),
    removeLabel: 'Encerrar',
    save: (v) => {
      const warnPct = parseIntField(v.warn ?? '', 1, 100);
      if (Number.isNaN(warnPct)) return 'O aviso vai de 1 a 100%.';
      if (v.to && (!C.isMonth(v.to) || v.to < (b?.from ?? cur))) return 'O último mês vem antes do início.';
      const n = b ? clone(b) : { id: uid(), from: cur, limits: [] };
      n.catId = v.cat || null;
      const shared = n.catId === 'alimentacao' && v.shared;
      if (shared) n.catIds = b?.catIds?.length > 1 ? b.catIds : [...K.HOUSEHOLD]; else delete n.catIds;
      n.eventId = v.event || null;
      n.name = [shared ? 'Mercado e consumo doméstico' : n.catId ? K.label(data, n.catId).split(' › ').at(-1) : 'Gastos', n.eventId && eventName(n.eventId)].filter(Boolean).join(' · ');
      n.project = v.project;
      n.expectedCents = v.expected ?? null;
      n.to = v.to || null;
      n.warnPct = warnPct ?? 80;
      if (v.when === 'mes') n.months = { ...n.months, [cur]: v.limit };
      else {
        if (!b || v.limit !== limit) n.limits = C.setFrom(n.limits, cur, { cents: v.limit });
        if (n.months) n.months = Object.fromEntries(Object.entries(n.months).filter(([mk]) => mk !== cur));
      }
      const clash = P.budgetConflict(data, n);
      if (clash) return `“${clash.name}” já cobre esses gastos na projeção. Desmarque “Usar na projeção” em um dos dois para não contar em dobro.`;
      act(`${n.name}: ${brl.format(v.limit)} por mês`, () => { if (b) { Object.assign(b, n); if (!n.catIds) delete b.catIds; } else data.budgets.push(n); });
    },
  });
}

function foodSection(lines, total) {
  const food = lines.filter((l) => K.contains(data, 'alimentacao', l.catId));
  if (!food.length) return null;
  const sum = linesTotal(food);
  const groups = C.groupLines(food, (l) => l.catId);
  const stores = C.groupLines(food.filter((l) => l.store), (l) => l.store);
  const dated = food.filter((l) => l.paid && l.date && l.cents != null);
  const weekend = dated.filter((l) => [0, 6].includes(civil(l.date).getDay()));
  return section('Alimentação', h('b', {}, brl.format(sum)),
    h('p', { class: 'hint' }, `${pctText(sum, total)} dos gastos conhecidos, em ${plural(food.length, 'lançamento', 'lançamentos')}. Compras de supermercado podem incluir higiene e limpeza.`),
    bars(groups, sum, (k) => (k === 'alimentacao' ? 'Sem detalhar' : data.categories.find((c) => c.id === k)?.name ?? k)),
    stores.length ? [h('h3', { class: 'sec-title' }, 'Por estabelecimento'), stores.slice(0, 6).map((s) => h('div', { class: 'line' }, h('div', {}, h('span', {}, s.key), h('small', {}, `${plural(s.n, 'compra', 'compras')}, média de ${brl.format(Math.round(s.cents / Math.max(1, s.n - s.unknown)))}`)), h('b', {}, brl.format(s.cents))))] : null,
    dated.length >= 4 ? h('p', { class: 'foot' }, `Fins de semana: ${brl.format(linesTotal(weekend))} de ${brl.format(linesTotal(dated))} nas ${dated.length} compras com data.`) : null);
}

function savingSection() {
  const base = C.monthLines(data, cur);
  const roots = C.groupLines(base.filter((l) => l.flex !== 'comprometido' && l.catId !== C.NONE), (l) => K.rootOf(data, l.catId)).filter((g) => g.cents > 0 && !['moradia', 'servicos', 'dividas', 'tributos'].includes(g.key));
  const over = P.activeBudgets(data, cur).map((b) => P.budgetStatus(data, b, cur)).filter((s) => s.left < 0);
  const ends = P.endings(data, Number(cur.slice(0, 4)));
  const out = [];
  for (const s of over) out.push(h('li', {}, `${s.budget.name} está ${brl.format(-s.left)} acima do limite.`));
  if (roots[0]) out.push(h('li', {}, `Maior gasto que talvez dê para ajustar: ${K.label(data, roots[0].key)}, ${brl.format(roots[0].cents)}.`));
  for (const e of ends.filter((x) => x.end >= cur && x.cents).slice(0, 3)) out.push(h('li', {}, `${e.name} tem fim cadastrado em ${monthLabel(e.end).toLowerCase()} e libera ${brl.format(e.cents)} por mês depois disso.`));
  if (!out.length) return null;
  return section('Onde dá para economizar', link('Simular', () => { view = 'projecao'; projYear = null; render(); $('simPanel')?.scrollIntoView({ behavior: 'smooth' }); }),
    h('ul', { class: 'plain' }, out), h('p', { class: 'foot' }, 'São pistas pelos lançamentos, não economia garantida. Marque como “compromisso” as contas que não podem mudar.'));
}

// ---------- Projeção ----------
let scenario = 'base';
const sim = { budgetId: null, cents: null }; // “e se” temporário, não é guardado
const project = (opts = {}) => P.projectYear(data, projYear, { scenario, ...opts });

function renderProjecao() {
  const root = $('viewProjecao');
  const y = project();
  const known = y.months.some((m) => m.lines.length || m.incomes.length || m.complements.length);
  const hyps = C.alive(data.hypotheses);
  const bad = y.months.filter((m) => m.balance < 0 && m.phase !== 'passado');
  const problems = new Map();
  for (const m of y.months) for (const i of m.issues) if (!i.soft) problems.set(i.code, [...(problems.get(i.code) || []), m]);
  put(root,
    segmented('Cenário', Object.entries(P.SCENARIOS).map(([k, s]) => [k, s.name]), scenario, (v) => { scenario = v; render(); }),
    h('p', { class: 'hint center' }, P.SCENARIOS[scenario].hint),
    h('section', { class: 'panel headline' },
      h('span', { class: 'eyebrow2' }, `Saldo previsto em ${projYear}`, y.partial ? h('span', { class: 'badge' }, 'parcial') : null),
      h('strong', { class: 'figure' + (y.totals.balance < 0 ? ' neg' : '') }, brl.format(y.totals.balance)),
      h('p', { class: 'hint' }, `${brl.format(y.totals.income)} de receitas menos ${brl.format(y.totals.expense)} de despesas. Não é dinheiro disponível em conta.`),
      problems.size ? h('details', {}, h('summary', {}, 'O que falta para ficar completa'), h('ul', {}, [...problems.values()].map((ms) => h('li', {}, `${ms[0].issues.find((i) => problems.get(i.code) === ms)?.text ?? ''} ${ms.length === 12 ? 'O ano todo.' : `Em ${ms.map((m) => monthShort(m.mk)).join(', ')}.`}`)))) : null),
    section('Saldo de cada mês', null,
      columns(y.months.map((m) => ({ mk: m.mk, cents: m.issues.some((i) => i.code === 'sem-registro') ? null : m.balance, label: monthShort(m.mk), title: monthLabel(m.mk), future: m.phase !== 'passado', note: m.phase === 'passado' ? 'realizado' : m.partial ? 'previsão parcial' : 'previsão' })), `Saldo mensal de ${projYear}`, (p) => openMonth(p.mk)),
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'sw s-real' }), 'Realizado'), h('span', {}, h('i', { class: 'sw s-prev' }), 'Previsto'), h('span', {}, h('i', { class: 'sw s-neg' }), 'Abaixo de zero')),
      bad.length ? h('p', { class: 'hint warn-text' }, `Atenção em ${bad.map((m) => monthLabel(m.mk).split(' ')[0].toLowerCase()).join(', ')}: a despesa passa da receita.`) : null,
      h('table', { class: 'sum-table year' }, h('thead', {}, h('tr', {}, ['Mês', 'Receitas', 'Despesas', 'Saldo'].map((t) => h('th', {}, t)))),
        h('tbody', {}, y.months.map((m) => h('tr', { class: m.phase === 'atual' ? 'cur' : '' },
          h('td', {}, h('button', { class: 'link', onclick: () => openMonth(m.mk), 'aria-label': `Abrir ${monthLabel(m.mk)}` }, monthShort(m.mk)), m.partial ? h('span', { class: 'warn-text' }, '*') : null),
          h('td', {}, plain(m.income)), h('td', {}, plain(m.expense)), h('td', { class: m.balance < 0 ? 'neg' : '' }, plain(m.balance)))))),
      h('p', { class: 'foot' }, `Valores em reais.${y.partial ? ' * previsão parcial: falta informação naquele mês.' : ''}`)),
    known ? null : h('p', { class: 'hint center' }, 'Cadastre a renda e as contas para a projeção aparecer.'),
    simSection(y, hyps),
    section('Comparar cenários', null, h('table', { class: 'sum-table' }, h('thead', {}, h('tr', {}, ['Cenário', 'Receitas', 'Saldo do ano'].map((t) => h('th', {}, t)))),
      h('tbody', {}, Object.entries(P.SCENARIOS).map(([k, s]) => { const t = project({ scenario: k }).totals; return h('tr', { class: k === scenario ? 'cur' : '' }, h('td', {}, s.name), h('td', {}, brl.format(t.income)), h('td', { class: t.balance < 0 ? 'neg' : '' }, brl.format(t.balance))); })))),
    reserveSection(y),
    endingsSection());
}

function simSection(y, hyps) {
  const budgets = C.alive(data.budgets).filter((b) => b.project && y.months.some((m) => m.complements.some((c) => c.budget.id === b.id)));
  const body = [];
  if (budgets.length) {
    const b = budgets.find((x) => x.id === sim.budgetId) ?? budgets[0];
    const first = y.months.flatMap((m) => (m.phase === 'passado' ? [] : m.complements.map((c) => ({ ...c, mk: m.mk })))).find((c) => c.budget.id === b.id);
    const now = first?.expected ?? 0;
    if (sim.budgetId !== b.id || sim.cents == null) Object.assign(sim, { budgetId: b.id, cents: now });
    const out = h('p', { class: 'sim-out', 'aria-live': 'polite' });
    const show = () => {
      const saved = data.hypotheses;
      data.hypotheses = [...saved, { id: '~sim', type: 'orcamento', budgetId: b.id, cents: sim.cents, from: first.mk, to: null }];
      const t = project();
      data.hypotheses = saved;
      const d = t.totals.balance - y.totals.balance;
      const m = t.months.find((x) => x.mk === first.mk);
      out.replaceChildren(h('b', {}, `${brl.format(sim.cents)} por mês`), ` → ${monthShort(first.mk)} fecha com ${brl.format(m.balance)}. No ano, ${d === 0 ? 'sem mudança' : `${brl.format(Math.abs(d))} ${d > 0 ? 'a mais' : 'a menos'}`} de saldo.`);
      keep.disabled = sim.cents === now;
    };
    const keep = h('button', { class: 'btn ghost', onclick: () => {
      const x = { id: uid(), name: `${b.name} a ${brl.format(sim.cents)}`, type: 'orcamento', budgetId: b.id, cents: sim.cents, from: first.mk, to: null };
      sim.cents = null;
      act('Simulação guardada', () => data.hypotheses.push(x));
    } }, 'Guardar simulação');
    const max = Math.max(now * 2, 50000);
    body.push(h('div', { class: 'filters' }, h('label', {}, 'E se eu gastar com', h('select', { onchange: (e) => { Object.assign(sim, { budgetId: e.target.value, cents: null }); render(); } }, budgets.map((x) => new Option(x.name, x.id, false, x.id === b.id))))),
      h('input', { type: 'range', min: 0, max: Math.ceil(max / 5000) * 5000, step: 5000, value: sim.cents, 'aria-label': `Gasto mensal com ${b.name}`, oninput: (e) => { sim.cents = Number(e.target.value); show(); } }), out, keep);
    show();
  } else body.push(h('p', { class: 'hint' }, 'Crie um orçamento usado na projeção, como alimentação, para testar valores aqui.'), h('button', { class: 'btn ghost', onclick: () => { cur = projYear === Number(monthKey(new Date()).slice(0, 4)) ? monthKey(new Date()) : `${projYear}-01`; openBudget(); } }, 'Criar orçamento'));
  if (hyps.length) {
    const ref = project({ hypotheses: false });
    const d = y.totals.balance - ref.totals.balance;
    body.push(h('h3', { class: 'sec-title' }, 'Simulações guardadas'), hyps.map((x) => h('div', { class: 'line' },
      h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: P.hypOn(x), onchange: () => act('Simulação alterada', () => { const k = x.goal ? 'skip' : 'off'; if (x[k]) delete x[k]; else x[k] = true; }) }),
        h('span', {}, x.name, h('small', {}, `${monthShort(x.from)} ${x.from.slice(0, 4)}${x.to === x.from ? '' : x.to ? ` a ${monthShort(x.to)} ${x.to.slice(0, 4)}` : ' em diante'}${x.goal ? ' · meta, só no otimizado' : x.scenario ? ` · só no ${P.SCENARIOS[x.scenario]?.name.toLowerCase() ?? x.scenario}` : ''}`))), link('Editar', () => openHyp(x)))),
    h('p', { class: 'foot' }, `Com elas, o saldo do ano muda ${brl.format(d)} (despesas ${brl.format(y.totals.expense - ref.totals.expense)}, receitas ${brl.format(y.totals.income - ref.totals.income)}). Suas contas reais não mudam.`));
  }
  const el = section('Simular', link('Nova', () => openHyp()), body);
  el.id = 'simPanel';
  return el;
}
function openHyp(x = null) {
  const bills = C.alive(data.bills).filter((b) => !C.isIncome(b) && b.start !== b.end && (!b.end || b.end >= monthKey(new Date())));
  const budgets = C.alive(data.budgets).filter((b) => b.project);
  const is = (...t) => (v) => t.includes(v.type);
  const first = projYear > new Date().getFullYear() ? `${projYear}-01` : monthKey(new Date());
  formDlg({
    title: x ? 'Editar simulação' : 'Nova simulação', intro: 'Só muda a projeção. Nenhuma conta real é alterada.',
    fields: [
      { key: 'type', label: 'O que simular', type: 'select', value: x?.type ?? 'despesa', options: [['despesa', 'Um gasto a mais'], ['receita', 'Uma receita a mais'], ...(budgets.length ? [['orcamento', 'Outro valor para um orçamento']] : []), ...(bills.length ? [['valor', 'Uma conta mais barata'], ['termino', 'Encerrar uma conta']] : [])] },
      { key: 'name', label: 'Descrição', value: x?.name, required: true, when: is('despesa', 'receita'), placeholder: 'ex.: Passeios da viagem' },
      { key: 'budget', label: 'Orçamento', type: 'select', options: budgets.map((b) => [b.id, b.name]), value: x?.budgetId ?? budgets[0]?.id, when: is('orcamento') },
      { key: 'bill', label: 'Conta', type: 'select', options: bills.map((b) => [b.id, b.name]), value: x?.billId ?? bills[0]?.id, when: is('termino', 'valor'), hint: 'Confirme antes se ela pode mesmo mudar.' },
      { key: 'cents', label: 'Valor por mês (R$)', type: 'money', value: x?.cents, required: true, when: is('despesa', 'receita', 'orcamento', 'valor') },
      { key: 'from', label: 'De', type: 'month', value: x?.from ?? first, required: true, half: true },
      { key: 'to', label: 'Até (vazio = sem fim)', type: 'month', value: x ? x.to ?? '' : first, half: true },
      { key: 'event', label: 'Evento', type: 'select', options: eventOptions(x?.eventId), value: x?.eventId ?? '', when: is('despesa'), hint: 'Este gasto soma por cima dos orçamentos. Se um orçamento já inclui, não simule de novo.' },
      { key: 'scenario', label: 'Cenário', type: 'select', options: [['', 'Todos'], ...Object.entries(P.SCENARIOS).map(([k, s]) => [k, k === 'otimizado' ? 'Meta de economia (só no otimizado)' : `Só no ${s.name.toLowerCase()}`])], value: x?.goal ? 'otimizado' : x?.scenario ?? '' },
    ],
    remove: x && (() => act('Simulação removida', () => { x.deleted = true; })),
    save: (v) => {
      if (!C.isMonth(v.from) || (v.to && (!C.isMonth(v.to) || v.to < v.from))) return 'Confira o período.';
      const n = { type: v.type, from: v.from, to: v.to || null, cents: v.cents ?? null, scenario: v.scenario === 'otimizado' ? null : v.scenario || null, eventId: v.event || null, budgetId: v.budget || null, billId: v.bill || null };
      n.name = v.type === 'orcamento' ? `${data.budgets.find((b) => b.id === v.budget).name} a ${brl.format(v.cents)}` : v.type === 'termino' ? `Encerrar ${billById(v.bill).name}` : v.type === 'valor' ? `${billById(v.bill).name} a ${brl.format(v.cents)}` : v.name;
      const goal = v.scenario === 'otimizado';
      if (goal) Object.assign(n, { goal: true, off: true });
      act(`${n.name}: simulação guardada`, () => {
        if (!x) return data.hypotheses.push({ id: uid(), ...n });
        if (!!x.goal !== goal) { delete x.goal; delete x.off; delete x.skip; }
        Object.assign(x, n);
      });
    },
  });
}

function openMonth(mk) {
  const m = project().months.find((x) => x.mk === mk);
  const row = (label, cents, sub, cls = '') => h('div', { class: 'line ' + cls }, h('div', {}, h('span', {}, label), sub && h('small', {}, sub)), h('b', { class: cents < 0 ? 'neg' : '' }, brl.format(cents)));
  const dlg = infoDlg(monthLabel(mk),
    h('p', { class: 'hint' }, { passado: m.closed ? 'Mês fechado: valores realizados.' : 'Mês passado: só entra o que foi marcado como recebido.', atual: 'Mês atual: o que já aconteceu mais o que ainda falta.', futuro: 'Previsão pelas contas, rendas e orçamentos cadastrados.' }[m.phase]),
    h('h3', { class: 'sec-title' }, 'Receitas'), row('Recebido', m.received), m.phase !== 'passado' ? row('Previsto a receber', m.pending) : null,
    m.notCountedList.map((i) => row(`Fora da conta: ${i.name}`, i.cents ?? 0, m.phase === 'passado' ? 'não foi marcada como recebida' : `receita ${CERTAINTY[i.certainty]}; não entra no cenário ${P.SCENARIOS[scenario].name.toLowerCase()}`, 'dim')),
    h('h3', { class: 'sec-title' }, 'Despesas'), row('Já pago', m.paid), row('Contas a pagar', m.open),
    m.complements.map((c) => row(`Ainda a gastar: ${c.budget.name}`, c.cents, `${c.simulated ? 'simulação: ' : ''}esperado ${brl.format(c.expected)}, já lançado ${brl.format(c.represented)}`)),
    m.extras.map((x) => row(x.name, x.cents, 'gasto simulado')),
    row('Saldo previsto', m.balance, m.partial ? 'previsão parcial' : null, 'total'),
    m.issues.length ? h('ul', { class: 'hint' }, m.issues.map((i) => h('li', {}, i.text))) : null,
    h('div', { class: 'dlg-actions' },
      mk <= monthKey(new Date()) ? h('button', { class: 'btn ghost', onclick: () => {
        const n = m.lines.filter((l) => l.cents == null).length + m.lines.filter((l) => !l.paid).length;
        if (!m.closed && !confirm(`Fechar ${monthLabel(mk)}? Ele passa a valer como histórico completo.${n ? `\n\nAinda há ${n} pendência(s) entre contas sem valor ou não pagas.` : ''}`)) return;
        dlg.close();
        act(m.closed ? 'Mês reaberto' : 'Mês fechado', () => setClosed(mk, !m.closed));
      } }, m.closed ? 'Reabrir mês' : 'Fechar mês') : null,
      h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: () => { dlg.close(); cur = mk; view = 'contas'; render(); window.scrollTo({ top: 0 }); } }, 'Ver contas do mês')));
}

function endingsSection() {
  const list = P.endings(data, projYear);
  if (!list.length) return null;
  return section(`Terminam em ${projYear}`, null, list.map((e) => h('div', { class: 'line' }, h('div', {}, h('span', {}, e.name), h('small', {}, `${e.inst ? 'última parcela' : 'fim cadastrado'} em ${monthLabel(e.end).toLowerCase()}`)), h('b', {}, e.cents == null ? 'sem valor' : brl.format(e.cents)))));
}

// ---------- reserva ----------
function reserveSection(y) {
  const r = P.reserve(data);
  if (!r.goal) return section('Reserva', null, h('p', { class: 'hint' }, 'Defina uma meta e acompanhe quanto falta. Guardar dinheiro não conta como gasto.'), h('button', { class: 'btn ghost', onclick: openGoal }, 'Definir meta'));
  const path = P.reservePath(data, projYear, y);
  const end = path.filter((p) => p.acc != null).at(-1);
  const short = path.filter((p) => p.short);
  const state = { concluida: 'Meta alcançada.', vencida: 'O prazo da meta já passou. Escolha um novo prazo.', 'sem-prazo': `Faltam ${brl.format(r.left)}. Defina um prazo para saber quanto guardar por mês.`,
    andamento: `Faltam ${brl.format(r.left)}: cerca de ${brl.format(r.monthly ?? 0)} por mês, em ${plural(r.months ?? 0, 'mês', 'meses')}.` }[r.state];
  return section('Reserva', link('Editar meta', openGoal),
    h('div', { class: 'gbar-top' }, h('span', { class: 'gname' }, 'Guardado de verdade'), h('b', {}, `${brl.format(r.current)} de ${brl.format(r.goal.targetCents)}`)),
    h('div', { class: 'gtrack' }, h('div', { class: 'gfill', style: `width:${Math.min(100, Math.max(0, 100 * r.current / (r.goal.targetCents || 1)))}%` })),
    h('p', { class: 'hint' }, state),
    r.goal.stretchCents > r.goal.targetCents ? h('p', { class: 'hint' }, `Meta desafiadora: ${brl.format(r.goal.stretchCents)}. ${stretchText(r, y)}`) : null,
    end && r.left ? h('p', { class: 'hint' }, `Pela projeção, daria para chegar a ${brl.format(end.acc)} em ${monthLabel(end.mk).toLowerCase()}.${short.length ? ` O saldo não cobre o aporte em ${short.map((p) => monthShort(p.mk)).join(', ')}.` : ''} Isso é estimativa: só um aporte registrado muda o valor guardado.`) : null,
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => openTransfer('aporte') }, 'Guardei dinheiro'), h('button', { class: 'btn ghost', onclick: () => openTransfer('retirada') }, 'Retirei')),
    C.alive(data.transfers).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 5).map((t) => h('div', { class: 'line' }, h('div', {}, h('span', {}, t.type === 'aporte' ? 'Aporte' : 'Retirada'), h('small', {}, civil(t.date).toLocaleDateString('pt-BR'))), h('b', {}, `${t.type === 'retirada' ? '−' : ''}${brl.format(t.cents)}`), link('Remover', () => act('Movimento removido', () => { t.deleted = true; })))));
}
// guardando tudo o que sobra acima da folga, daria para chegar à meta desafiadora?
function stretchText(r, y) {
  const months = P.reservePath(data, projYear, y).filter((p) => p.acc != null);
  if (!months.length) return '';
  const max = r.current + C.sum(months, (p) => p.capacity);
  return max >= r.goal.stretchCents ? 'Guardando tudo o que sobra acima da folga, ela cabe neste cenário.'
    : `Guardando tudo o que sobra acima da folga, este cenário chega a ${brl.format(max)}: faltariam ${brl.format(r.goal.stretchCents - max)}.`;
}
function openGoal() {
  const g = C.alive(data.goals).find((x) => x.id === 'reserva');
  formDlg({
    title: 'Meta de reserva',
    fields: [
      { key: 'target', label: 'Quanto quer juntar (R$)', type: 'money', value: g?.targetCents, required: true },
      { key: 'start', label: 'Quanto já tem guardado (R$)', type: 'money', value: g?.startCents ?? 0, hint: 'Sem contar os aportes registrados aqui.' },
      { key: 'from', label: 'Começar em', type: 'month', value: g?.from ?? monthKey(new Date()), required: true, half: true },
      { key: 'deadline', label: 'Até', type: 'month', value: g?.deadline ?? `${projYear ?? yearShown()}-12`, half: true },
      { key: 'planned', label: 'Aporte por mês, se quiser fixar (R$)', type: 'money', value: g?.plannedCents, hint: 'Em branco, usa a média necessária.' },
      { key: 'stretch', label: 'Meta desafiadora (R$, opcional)', type: 'money', value: g?.stretchCents, hint: 'Só para comparar; não muda o aporte planejado.' },
      { key: 'margin', label: 'Folga a manter no mês (R$)', type: 'money', value: g?.marginCents ?? 0, hint: 'A projeção só guarda o que sobrar acima disso.' },
    ],
    save: (v) => {
      if (!v.target) return 'A meta precisa ser maior que zero.';
      if (v.deadline && v.deadline < v.from) return 'O prazo vem antes do início.';
      const n = { targetCents: v.target, startCents: v.start ?? 0, startDate: g?.startDate ?? C.dateKey(new Date()), from: v.from, deadline: v.deadline || null, plannedCents: v.planned, marginCents: v.margin ?? 0, stretchCents: v.stretch ?? null };
      act('Meta de reserva salva', () => {
        const x = data.goals.find((i) => i.id === 'reserva');
        if (x) { Object.assign(x, n); delete x.deleted; } else data.goals.push({ id: 'reserva', ...n });
      });
    },
  });
}
function openTransfer(type) {
  formDlg({
    title: type === 'aporte' ? 'Guardei dinheiro' : 'Retirei da reserva',
    fields: [{ key: 'cents', label: 'Valor (R$)', type: 'money', required: true, half: true }, { key: 'date', label: 'Data', type: 'date', value: C.dateKey(new Date()), required: true, half: true }],
    save: (v) => {
      if (!v.cents) return 'Informe o valor.';
      if (!C.isDate(v.date) || v.date > C.dateKey(new Date())) return 'Use a data em que o dinheiro foi movido.';
      if (type === 'retirada' && v.cents > P.reserve(data).current) return 'A retirada é maior que o valor guardado.';
      act(type === 'aporte' ? `${brl.format(v.cents)} guardados` : `${brl.format(v.cents)} retirados`, () => data.transfers.push({ id: uid(), type, cents: v.cents, date: v.date }));
    },
  });
}

// ---------- eventos e categorias ----------
function openEvents() {
  const dlg = infoDlg('Eventos e viagens',
    h('p', { class: 'hint' }, 'Um evento reúne gastos de várias categorias. Cada gasto continua contando uma vez só.'),
    C.alive(data.events).map((e) => {
      const lines = Array.from({ length: 25 }, (_, i) => shiftMonth(e.start.slice(0, 7), i - 12)).flatMap((mk) => C.monthLines(data, mk)).filter((l) => l.eventId === e.id);
      return h('div', { class: 'line' }, h('div', {}, h('span', {}, e.name), h('small', {}, `${dayMonth(e.start)} a ${civil(e.end).toLocaleDateString('pt-BR')} · ${brl.format(linesTotal(lines))} lançados`)), link('Editar', () => { dlg.close(); openEvent(e); }));
    }),
    h('div', { class: 'dlg-actions' }, h('button', { class: 'btn primary', onclick: () => { dlg.close(); openEvent(); } }, 'Novo evento')));
}
function openEvent(e = null) {
  formDlg({
    title: e ? 'Editar evento' : 'Novo evento',
    fields: [
      { key: 'name', label: 'Nome', value: e?.name, required: true, placeholder: 'ex.: Viagem de férias' },
      { key: 'start', label: 'Início', type: 'date', value: e?.start, required: true, half: true }, { key: 'end', label: 'Fim', type: 'date', value: e?.end, required: true, half: true },
      ...(e ? [] : [{ key: 'cents', label: 'Quanto espera gastar (R$, opcional)', type: 'money', hint: 'Vira um orçamento do evento no mês em que ele começa.' }]),
    ],
    remove: e && (() => {
      if (!confirm(`Remover “${e.name}”? Os gastos continuam, só perdem a ligação com o evento.`)) return false;
      act('Evento removido', () => {
        e.deleted = true;
        for (const b of data.bills) for (const x of [b, ...(b.items || [])]) if (x.eventId === e.id) delete x.eventId;
        for (const b of data.budgets) if (b.eventId === e.id) b.deleted = true;
        for (const x of data.hypotheses) if (x.eventId === e.id) x.eventId = null;
      });
    }),
    save: (v) => {
      if (!C.isDate(v.start) || !C.isDate(v.end) || v.end < v.start) return 'Confira as datas.';
      act(`${v.name}: evento salvo`, () => {
        if (e) return Object.assign(e, { name: v.name, start: v.start, end: v.end });
        const id = uid(), mk = v.start.slice(0, 7);
        data.events.push({ id, name: v.name, start: v.start, end: v.end });
        if (v.cents) data.budgets.push({ id: uid(), name: v.name, catId: null, eventId: id, from: mk, to: mk, limits: [{ from: mk, cents: v.cents }], project: true, warnPct: 80 });
      });
    },
  });
}
function openCategories() {
  const dlg = infoDlg('Categorias',
    h('p', { class: 'hint' }, 'Categorias arquivadas somem das listas, mas o histórico continua.'),
    K.tree(data, { archived: true }).filter((c) => c.id !== C.NONE).map((c) => h('details', {}, h('summary', {}, c.name + (c.archived ? ' (arquivada)' : '')),
      [c, ...c.subs].map((x) => h('div', { class: 'line' }, h('div', {}, h('span', {}, x === c ? `${x.name} (geral)` : x.name), x.archived ? h('small', {}, 'arquivada') : null), link('Editar', () => { dlg.close(); openCategory(data.categories.find((y) => y.id === x.id)); }))),
      link('Nova subcategoria', () => { dlg.close(); openCategory(null, c.id); }))),
    h('div', { class: 'dlg-actions' }, h('button', { class: 'btn primary', onclick: () => { dlg.close(); openCategory(null); } }, 'Nova categoria')));
}
function openCategory(c, parentId = null) {
  formDlg({
    title: c ? 'Editar categoria' : parentId ? `Nova em ${K.label(data, parentId)}` : 'Nova categoria',
    fields: [{ key: 'name', label: 'Nome', value: c?.name, required: true }, ...(c ? [{ key: 'archived', label: 'Arquivar', type: 'check', value: c.archived }] : [])],
    save: (v) => {
      const parent = c ? c.parentId : parentId;
      if (data.categories.some((x) => !x.deleted && x.id !== c?.id && x.parentId === parent && K.plain(x.name) === K.plain(v.name))) return 'Já existe uma categoria com esse nome aqui.';
      act(`${v.name}: categoria salva`, () => {
        if (c) { c.name = v.name; if (v.archived) c.archived = true; else delete c.archived; return; }
        const order = parent ? 1 + Math.max(...data.categories.filter((x) => x.id === parent || x.parentId === parent).map((x) => x.order)) : 1450;
        data.categories.push({ id: uid(), name: v.name, parentId: parent, order });
      });
    },
  });
}
$('eventsBtn').addEventListener('click', openEvents);
$('catsBtn').addEventListener('click', openCategories);

start();
