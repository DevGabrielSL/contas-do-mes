'use strict';
// Tela Contas e coordenação do aplicativo. As regras de cálculo ficam em finance-core.js
// e projection.js; aqui os valores também são centavos inteiros.
const C = window.ContasCore, K = window.ContasCategories, P = window.ContasProjection;
const S = window.ContasSchema, M = window.ContasMerge, Y = window.ContasSync;
const { monthKey, shiftMonth, daysIn, instIndex } = C;

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const GRUPOS = C.GROUPS;
const CERTAINTY = { confirmada: 'certa', planejada: 'planejada', incerta: 'incerta' };
const moneyFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = { format: (cents) => moneyFmt.format(cents / 100) };
const clone = (o) => JSON.parse(JSON.stringify(o));
const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const $ = (id) => document.getElementById(id);
const civil = (d) => new Date(d + 'T12:00:00'); // data civil sem mudar de dia por fuso
function monthLabel(mk) {
  const [y, m] = mk.split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}
const monthShort = (mk) => MES_CURTO[Number(mk.slice(5)) - 1];
const uid = () => [...crypto.getRandomValues(new Uint8Array(9))].map((n) => (n % 36).toString(36)).join('') + Date.now().toString(36);

// Cria elementos sem interpretar texto como HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((x) => x != null && x !== false));

// ---------- preferências deste aparelho (não sincronizam) ----------
const PREFS_KEY = 'contas-prefs';
const prefs = { sort: 'due', theme: 'auto', ...readJSON(PREFS_KEY) };
function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} }

// ---------- armazenamento local ----------
// A v2 tem chave e arquivo próprios. Os dados da v1 são só lidos, nunca alterados.
const WEB_KEY = 'contas-v2', WEB_BAK = 'contas-v2-bak';
const webRead = (k) => {
  const text = localStorage.getItem(k);
  if (text == null) return { status: 'missing' };
  try { return { status: 'ok', data: JSON.parse(text) }; } catch { return { status: 'corrupt' }; }
};
const store = window.api ?? {
  load: async () => {
    const main = webRead(WEB_KEY), copy = webRead(WEB_BAK);
    if (main.status === 'ok' || (main.status === 'missing' && copy.status === 'missing')) return main;
    return { status: 'corrupt', backup: copy.status === 'ok' ? copy.data : null };
  },
  loadV1: async () => webRead('contas'),
  save: async (d) => {
    const cur = webRead(WEB_KEY);
    if (cur.status === 'ok') localStorage.setItem(WEB_BAK, localStorage.getItem(WEB_KEY));
    localStorage.setItem(WEB_KEY, JSON.stringify(d));
  },
};

let data = S.empty();
let last = clone(data);   // última versão carimbada: serve para saber o que mudou
let readOnly = null;      // texto explicando por que não dá para gravar
let saving = Promise.resolve();
function saveLocal() {
  const snapshot = clone(data);
  saving = saving.then(() => store.save(snapshot)).catch((e) => alert('Erro ao salvar neste aparelho: ' + e.message));
}
function persist() {
  if (readOnly) {
    data = clone(last);
    hideToast();
    alert(readOnly);
    return;
  }
  data = M.stampChanges(last, data);
  last = clone(data);
  dirty = true;
  saveLocal();
  showIdleStatus();
  scheduleSync();
}

// ---------- atalhos das regras ----------
let cur = monthKey(new Date());
const activeBills = (mk) => C.activeBills(data, mk);
const activeItems = C.activeItems;
const billById = (id) => data.bills.find((b) => b.id === id);
const entry = (mk, id) => C.occ(data, mk, id);
const amountFor = (b, mk) => C.plannedCents(data, b, mk);
const effAmount = (b, mk) => C.effCents(data, b, mk);
// Totais do mês já com a reserva dos orçamentos: o que falta gastar de cada um conta como
// previsto, e as compras lançadas saem desse valor. Só aumenta se passar dele.
function monthStats(mk) {
  const s = C.monthStats(data, mk);
  const m = P.projectMonth(data, mk, { hypotheses: false });
  s.plans = m.complements;
  s.reserved = m.complement;
  s.total += s.reserved;
  s.left += s.reserved;
  s.balance -= s.reserved;
  if (s.plans.length) s.nMissing = m.uncovered;
  return s;
}
function setEntry(mk, id, patch) {
  data.months[mk] ??= {};
  const e = { ...entry(mk, id), ...patch };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  data.months[mk][id] = e;
}
// Mês fechado só muda se a pessoa reabrir de propósito.
function guardOpen(mk) {
  if (!C.isClosed(data, mk)) return true;
  if (!confirm(`${monthLabel(mk)} está fechado. Reabrir para fazer esta alteração?`)) return false;
  setClosed(mk, false);
  return true;
}
function setClosed(mk, closed) {
  const c = data.closures.find((x) => x.id === mk);
  const v = { closed, date: C.dateKey(new Date()) };
  if (c) { Object.assign(c, v); delete c.deleted; } else data.closures.push({ id: mk, ...v });
}

function dueInfo(b, mk) {
  if (!b.due) return null;
  const day = Math.min(b.due, daysIn(mk));
  const today = new Date();
  const tk = monthKey(today);
  const late = C.isOverdue(b, mk, today);
  if (C.isIncome(b)) return { text: late ? `atrasada · prevista dia ${day}` : `previsto dia ${day}`, cls: late ? 'soon' : '' };
  if (mk > tk) return { text: `vence dia ${day}`, cls: '' };
  if (late) return { text: `atrasada · venceu dia ${day}`, cls: 'late' };
  const diff = day - today.getDate();
  if (diff === 0) return { text: 'vence hoje', cls: 'late' };
  if (diff === 1) return { text: 'vence amanhã', cls: 'soon' };
  if (diff <= 3) return { text: `vence em ${diff} dias`, cls: 'soon' };
  return { text: `vence dia ${day}`, cls: '' };
}
function parseIntField(s, min, max) {
  s = String(s).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}

// ordem na lista: por vencimento (padrão) ou a ordem escolhida pelo usuário
function sortBills(arr, mode) {
  return [...arr].sort(mode === 'due' ? (a, b) => (a.due ?? 99) - (b.due ?? 99) || C.byOrder(a, b) : C.byOrder);
}
const nextOrder = () => Math.max(data.bills.length, ...data.bills.map((b) => b.order ?? -1)) + 1;

// ---------- desfazer ----------
// Volta à versão anterior; persist() carimba a volta como mudança nova (vale na sincronização).
let undoState = null, toastTimer = null;
function withUndo(msg, fn) {
  const before = clone(data);
  fn();
  if (M.canon(before) === M.canon(data)) return;
  undoState = before;
  showToast(msg);
}
function undo() {
  const before = undoState;
  hideToast();
  if (!before) return;
  data = before;
  persist();
  render();
}
// ação comum: muda, guarda e redesenha, com opção de desfazer
function act(msg, fn) { withUndo(msg, fn); persist(); render(); }
function showToast(msg) {
  $('toastMsg').textContent = msg;
  const t = $('toast');
  t.hidden = true;
  void t.offsetWidth; // reinicia a animação
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 6000);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  undoState = null;
}

// ---------- telas ----------
let view = 'contas';
let projYear = null; // null = ano sugerido
const yearShown = () => projYear ?? Number(shiftMonth(monthKey(new Date()), 1).slice(0, 4)); // em dezembro já mostra o ano seguinte
function render() {
  if (view === 'projecao' && projYear == null) projYear = yearShown();
  const isProj = view === 'projecao';
  $('monthTitle').textContent = isProj ? String(projYear) : monthLabel(cur);
  $('today').hidden = isProj ? projYear === Number(shiftMonth(monthKey(new Date()), 1).slice(0, 4)) : cur === monthKey(new Date());
  $('prev').setAttribute('aria-label', isProj ? 'Ano anterior' : 'Mês anterior');
  $('next').setAttribute('aria-label', isProj ? 'Próximo ano' : 'Próximo mês');
  for (const [name, id] of [['contas', 'viewContas'], ['analise', 'viewAnalise'], ['projecao', 'viewProjecao']]) $(id).hidden = view !== name;
  for (const b of document.querySelectorAll('.nav button')) {
    b.classList.toggle('active', b.dataset.view === view);
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  $('readOnlyBar').hidden = !readOnly;
  $('readOnlyBar').textContent = readOnly ?? '';
  if (view === 'contas') renderContas();
  else {
    $('addBtn').hidden = false;
    (view === 'analise' ? renderAnalise : renderProjecao)();
  }
}
for (const b of document.querySelectorAll('.nav button')) {
  b.addEventListener('click', () => {
    reordering = false;
    view = b.dataset.view;
    if (view === 'projecao') projYear = null;
    render();
    window.scrollTo({ top: 0 });
  });
}

// aviso curto no destaque: o que falta para a previsão ficar completa
function renderHeroNote(s) {
  const m = P.projectMonth(data, cur);
  const note = $('heroNote');
  note.replaceChildren();
  $('sBalanceLabel').textContent = m.partial ? 'Sobra (parcial)' : 'Sobra prevista';
  $('budgetAlerts').replaceChildren();
  if (!s.nExp && !s.hasIncome && !s.plans.length) return;
  const bits = m.issues.filter((i) => !i.soft).map((i) => i.text);
  if (m.closed) note.append('Mês fechado.');
  else if (bits.length) note.append(h('details', {}, h('summary', {}, `Previsão parcial em ${new Date().toLocaleDateString('pt-BR')}: ${bits.length} ponto(s) a completar`), h('ul', {}, bits.map((t) => h('li', {}, t)))));
  const planned = new Set(s.plans.map((p) => p.budget.id));
  const cards = s.plans.map((p) => {
    const over = p.represented - p.expected;
    return h('button', { class: `plan budget${over > 0 ? ' over' : ''}`, onclick: () => openBudget(p.budget) },
      h('span', { class: 'gbar-top' }, h('span', { class: 'gname' }, `${p.budget.name}: ${brl.format(p.expected)} por mês`), h('b', {}, over > 0 ? `+${brl.format(over)}` : `restam ${brl.format(p.cents)}`)),
      h('span', { class: 'gtrack' }, h('span', { class: 'gfill', style: `width:${Math.min(100, 100 * p.represented / (p.expected || 1))}%` })),
      h('small', {}, over > 0 ? `${brl.format(p.represented)} lançados: passou da reserva, e só a diferença aumentou o total.` : `${brl.format(p.represented)} lançados. As próximas compras saem desta reserva, sem aumentar o total.`));
  });
  const alerts = P.activeBudgets(data, cur).filter((b) => !planned.has(b.id)).map((b) => P.budgetStatus(data, b, cur)).filter((x) => x.pct >= (x.budget.warnPct ?? 80) / 100);
  $('budgetAlerts').replaceChildren(...cards, ...alerts.map((x) => h('button', { class: 'alert' + (x.pct > 1 ? ' over' : ''), onclick: () => { view = 'analise'; render(); } },
    x.pct > 1 ? `${x.budget.name}: passou ${brl.format(-x.left)} do limite` : `${x.budget.name}: ${Math.round(x.pct * 100)}% do limite, restam ${brl.format(x.left)}`)));
}
$('incomeStat').addEventListener('click', () => {
  if (!activeBills(cur).some(C.isIncome)) openDialog(null, false, C.INCOME);
});

// ---------- render ----------

// cor e ícone de cada grupo
const SVG = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const CAT_STYLE = {
  'Receitas': { c: '#2dd4bf', icon: SVG('<path d="M12 3v13M6 10l6 6 6-6"/><path d="M4 21h16"/>') },
  'Moradia e serviços': { c: '#60a5fa', icon: SVG('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>') },
  'Compromissos fixos': { c: '#fbbf24', icon: SVG('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>') },
  'Compras e manutenção': { c: '#3ddc97', icon: SVG('<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2 3h3l2.6 12.2a1 1 0 0 0 1 .8h9.6a1 1 0 0 0 1-.8L21 7H6"/>') },
  'Assinaturas': { c: '#f472b6', icon: SVG('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>') },
};
const CHECK_SVG = SVG('<path d="M5 12.5l4.5 4.5L19 7.5"/>');
const HANDLE_SVG = SVG('<path d="M4 8h16M4 12h16M4 16h16"/>');
const RING_LEN = 2 * Math.PI * 30;
let filter = 'all';
let reordering = false;

function renderContas() {
  const bills = activeBills(cur);
  const s = monthStats(cur);
  $('sBalance').parentElement.hidden = !s.hasIncome;
  $('sIncome').textContent = s.hasIncome ? brl.format(s.income) : 'cadastrar';
  $('sReceived').textContent = s.hasIncome ? `${brl.format(s.received)} já recebido` : 'toque para informar a renda';
  $('sTotal').textContent = brl.format(s.total);
  $('sPaid').textContent = brl.format(s.paid);
  $('sLeft').textContent = brl.format(s.left);
  $('sBalance').textContent = brl.format(s.balance);
  $('sBalance').classList.toggle('neg', s.balance < 0);

  // comparação com o mês anterior
  const prev = shiftMonth(cur, -1);
  const ps = monthStats(prev);
  const delta = s.total - ps.total;
  $('sDelta').textContent = !ps.nExp || !s.nExp ? ''
    : delta === 0 ? `igual a ${monthShort(prev)}`
    : `${delta > 0 ? '▲' : '▼'} ${brl.format(Math.abs(delta))} vs. ${monthShort(prev)}`;

  renderHeroNote(s);

  const pct = s.nExp ? s.nPaid / s.nExp : 0;
  $('ringFg').style.strokeDashoffset = String(RING_LEN * (1 - pct));
  $('ringPct').textContent = `${Math.round(pct * 100)}%`;
  $('progressLabel').textContent = !s.nExp ? 'Nenhuma conta neste mês'
    : s.nPaid === s.nExp && !s.reserved ? 'Tudo pago neste mês 🎉'
    : `${s.nPaid} de ${s.nExp} contas pagas`
      + (s.nLate ? ` · ${s.nLate} atrasada${s.nLate > 1 ? 's' : ''}` : '')
      + (s.nMissing ? ` · ${s.nMissing} sem valor` : '')
      + (s.reserved ? ` · inclui ${brl.format(s.reserved)} de reserva` : '');

  const isPaidBill = (b) => !!entry(cur, b.id).paid;
  $('cAll').textContent = bills.length;
  $('cOpen').textContent = bills.filter((b) => !isPaidBill(b)).length;
  $('cPaid').textContent = bills.filter(isPaidBill).length;
  for (const t of document.querySelectorAll('#billTabs button')) t.classList.toggle('active', t.dataset.filter === filter);

  document.body.classList.toggle('reordering', reordering);
  $('reorderBar').hidden = !reordering;
  $('addBtn').hidden = reordering;
  $('sortLabel').textContent = prefs.sort === 'due' ? 'Ordem: vencimento' : 'Ordem: personalizada';

  const view = reordering ? 'all' : filter;
  const shown = bills.filter((b) => view === 'all' || (view === 'paid') === isPaidBill(b));
  const list = $('list');
  list.replaceChildren();
  if (!data.bills.some((b) => !b.deleted)) {
    // app novo, sem nenhuma conta: convida a puxar os dados da sincronização
    list.innerHTML = `<div class="empty welcome">
      <strong>Nenhuma conta por aqui ainda</strong>
      ${syncCfg ? 'Suas contas aparecem aqui assim que sincronizar.' : 'Conecte a sincronização para trazer suas contas, ou crie a primeira no +.'}
      ${syncCfg ? '' : '<button class="btn primary" id="emptySync">Conectar sincronização</button>'}
    </div>`;
    $('emptySync')?.addEventListener('click', openSyncDialog);
    return;
  }
  if (!shown.length) {
    const msg = !bills.length ? ['Nenhuma conta neste mês', 'Toque em + para adicionar.']
      : view === 'open' ? ['Tudo pago! 🎉', 'Nenhuma conta pendente neste mês.']
      : ['Nada pago ainda', 'As contas marcadas aparecem aqui.'];
    list.innerHTML = `<div class="empty"><strong>${msg[0]}</strong>${msg[1]}</div>`;
    return;
  }
  const mode = reordering ? 'manual' : prefs.sort;
  for (const g of GRUPOS) {
    const all = bills.filter((b) => b.group === g);
    const items = sortBills(shown.filter((b) => b.group === g), mode);
    if (!items.length) continue;
    const sum = all.reduce((t, b) => t + (effAmount(b, cur) ?? 0), 0);
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.style.setProperty('--c', CAT_STYLE[g].c);
    sec.innerHTML = `<div class="group-head"><span class="dot"></span><h2></h2><small></small></div><div class="card-list"></div>`;
    sec.querySelector('h2').textContent = g;
    sec.querySelector('small').textContent = `${all.filter(isPaidBill).length}/${all.length} · ${brl.format(sum)}`;
    const box = sec.querySelector('.card-list');
    for (const b of items) box.append(rowFor(b, g === 'Receitas'));
    list.append(sec);
  }
}

// conta sem valor próprio que gasta da reserva de um orçamento
function reservedBy(b) {
  if (C.isIncome(b)) return null;
  const lines = C.monthLines(data, cur).filter((l) => l.billId === b.id);
  return P.projectMonth(data, cur, { hypotheses: false }).complements.map((c) => c.budget).find((x) => lines.length && lines.every((l) => P.inScope(data, x, l))) ?? null;
}
const expanded = new Set(); // contas com subitens abertos na tela

function rowFor(b, isIncome) {
  const e = entry(cur, b.id);
  const v = amountFor(b, cur);
  const items = activeItems(b, cur);
  const wrap = document.createElement('div');
  wrap.className = 'bill-wrap' + (expanded.has(b.id) && items.length && !reordering ? ' open' : '');
  wrap.dataset.id = b.id;
  const row = document.createElement('div');
  row.className = 'bill' + (e.paid ? ' paid' : '');
  row.innerHTML = `
    <div class="cat-icon">${CAT_STYLE[b.group]?.icon ?? ''}</div>
    <div class="info"><span class="name"></span><small class="sub"></small></div>`;
  wrap.append(row);
  row.querySelector('.name').textContent = b.name;

  // linha de situação: pago / vencimento / parcela / previsto
  const sub = row.querySelector('.sub');
  const part = (text, cls = '') => {
    if (sub.childNodes.length) sub.append(' · ');
    const sp = document.createElement('span');
    sp.textContent = text;
    if (cls) sp.className = cls;
    sub.append(sp);
  };
  const verb = isIncome ? 'Recebido' : 'Pago';
  const due = dueInfo(b, cur);
  if (e.paid) {
    part(e.paidAt ? `${verb} em ${civil(e.paidAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}` : verb, 'st-done');
  } else if (v == null && reservedBy(b)) {
    part(`usa a reserva de ${reservedBy(b).name}`);
  } else if (v == null) {
    part('Valor a conferir', 'st-warn');
    if (due) part(due.text, due.cls && `st-${due.cls}`);
  } else if (due) {
    part(due.text.charAt(0).toUpperCase() + due.text.slice(1), due.cls && `st-${due.cls}`);
  } else {
    part(isIncome ? 'A receber' : 'A pagar');
  }
  if (isIncome && b.nature === 'variavel' && !e.paid) part(CERTAINTY[b.certainty] ?? CERTAINTY.incerta);
  const k = instIndex(b, cur);
  if (k) part(`parcela ${k}/${b.inst.total}`, 'st-inst');
  const paidDiff = e.paid && e.paidCents != null && e.paidCents !== v;
  if (paidDiff) part(`previsto ${v == null ? '—' : brl.format(v)}`);
  if (items.length) {
    const tag = document.createElement('span');
    tag.className = 'items-tag';
    tag.innerHTML = `${items.length} itens <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`;
    sub.append(tag);
  }
  if (e.note) {
    const note = document.createElement('small');
    note.className = 'note';
    note.textContent = e.note;
    row.querySelector('.info').append(note);
  }

  if (reordering) {
    const h = document.createElement('button');
    h.className = 'handle';
    h.setAttribute('aria-label', `Arrastar ${b.name}`);
    h.innerHTML = HANDLE_SVG;
    h.addEventListener('pointerdown', (ev) => startDrag(ev, wrap));
    row.append(h);
    return wrap;
  }

  row.insertAdjacentHTML('beforeend', `<button class="amount" title="Alterar valor"></button>
    <label class="check"><input type="checkbox"><span class="box">${CHECK_SVG}</span></label>`);
  const shownValue = paidDiff ? e.paidCents : v;
  const amt = row.querySelector('.amount');
  amt.textContent = shownValue == null ? (reservedBy(b) ? 'na reserva' : 'definir') : brl.format(shownValue);
  amt.classList.toggle('missing', shownValue == null);
  amt.addEventListener('click', () => openDialog(b, true));
  row.querySelector('.info').addEventListener('click', () => {
    if (!items.length) return openDialog(b);
    expanded.has(b.id) ? expanded.delete(b.id) : expanded.add(b.id);
    wrap.classList.toggle('open');
  });

  if (items.length) {
    const list = document.createElement('div');
    list.className = 'sub-items';
    for (const it of items) {
      const line = document.createElement('div');
      line.className = 'sub-item';
      const cents = C.itemCents(it, e, cur);
      const catId = C.catOf(b, it, e, cur);
      const chip = h('button', { class: 'chip' + (catId === C.NONE ? ' warn' : ''), onclick: () => openClassify(cur, b.id, it.id) }, catId === C.NONE ? 'Classificar' : K.label(data, catId));
      const k = instIndex(it, cur);
      line.append(h('span', {}, it.name, k ? h('span', { class: 'inst-tag', title: `Última em ${monthLabel(C.instLast(it.inst))}` }, `${k}/${it.inst.total}`) : null, chip), h('span', {}, cents == null ? 'sem valor' : brl.format(cents)));
      list.append(line);
    }
    const edit = document.createElement('button');
    edit.className = 'sub-edit';
    edit.textContent = 'Editar conta e itens';
    edit.addEventListener('click', () => openDialog(b));
    list.append(edit);
    wrap.append(list);
  }

  const cb = row.querySelector('input');
  cb.checked = !!e.paid;
  cb.setAttribute('aria-label', `${verb}: ${b.name}`);
  cb.addEventListener('change', () => {
    const on = cb.checked;
    if (!guardOpen(cur)) { cb.checked = !on; return; }
    withUndo(on ? `${b.name}: ${isIncome ? 'recebido' : 'pago'}` : `${b.name}: desmarcado`, () => {
      setEntry(cur, b.id, { paid: on, paidAt: on ? C.dateKey(new Date()) : undefined, paidCents: on ? e.paidCents : undefined });
    });
    persist();
    setTimeout(render, 220); // deixa a animação do check aparecer
  });
  return wrap;
}

for (const t of document.querySelectorAll('#billTabs button')) {
  t.addEventListener('click', () => { filter = t.dataset.filter; render(); });
}

// menu ⋯
$('menuBtn').addEventListener('click', (e) => { e.stopPropagation(); $('menu').hidden = !$('menu').hidden; });
document.addEventListener('click', () => { $('menu').hidden = true; });
$('menu').addEventListener('click', () => { $('menu').hidden = true; });

// ---------- reordenar (arrastar pela alça) ----------
$('reorderBtn').addEventListener('click', () => {
  reordering = true;
  hideToast();
  render();
  window.scrollTo({ top: $('reorderBar').offsetTop - 12, behavior: 'smooth' });
});
$('reorderDone').addEventListener('click', () => { reordering = false; render(); });

function startDrag(ev, wrap) {
  ev.preventDefault();
  const box = wrap.parentElement;
  const pid = ev.pointerId;
  wrap.classList.add('dragging');
  const before = [...box.children].map((w) => w.dataset.id).join();
  // escuta na janela: mover a linha na tela faz o navegador soltar o "capture" da alça
  const move = (e) => {
    if (e.pointerId !== pid) return;
    const sibs = [...box.children].filter((c) => c !== wrap);
    const next = sibs.find((s) => { const r = s.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (next) { if (wrap.nextElementSibling !== next) box.insertBefore(wrap, next); } else if (box.lastElementChild !== wrap) box.append(wrap);
    // rola a tela quando arrasta perto das bordas
    if (e.clientY < 70) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12);
  };
  const end = (e) => {
    if (e.pointerId !== pid) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    wrap.classList.remove('dragging');
    const ids = [...box.children].map((w) => w.dataset.id);
    if (ids.join() === before) return;
    withUndo('Ordem alterada', () => {
      ids.forEach((id, i) => {
        const b = billById(id);
        if (b.order !== i) b.order = i;
      });
    });
    if (prefs.sort !== 'manual') { prefs.sort = 'manual'; savePrefs(); }
    persist();
    render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

$('sortBtn').addEventListener('click', () => {
  prefs.sort = prefs.sort === 'due' ? 'manual' : 'due';
  savePrefs();
  render();
});

// ---------- tema ----------
const THEMES = { auto: 'automático', dark: 'escuro', light: 'claro' };
function applyTheme() {
  window.ContasTheme.apply(prefs.theme);
  $('themeLabel').textContent = `Tema: ${THEMES[prefs.theme] ?? THEMES.auto}`;
}
$('themeBtn').addEventListener('click', () => {
  prefs.theme = { auto: 'dark', dark: 'light', light: 'auto' }[prefs.theme] ?? 'auto';
  savePrefs();
  applyTheme();
});
window.ContasTheme.mq.addEventListener?.('change', () => { if (prefs.theme === 'auto') applyTheme(); });

// ---------- formulários ----------
// Um formulário simples em janela. save() devolve um texto de erro ou nada.
function formDlg({ title, intro, fields, save, saveLabel = 'Salvar', remove, removeLabel = 'Remover', extra }) {
  const inputs = {}, wraps = {};
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const raw = () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.type === 'checkbox' ? i.checked : i.value]));
  const refresh = (changed) => {
    const v = raw();
    for (const f of fields) {
      if (f.when) wraps[f.key].hidden = !f.when(v);
      if (f.live) f.live(v, inputs, changed);
    }
  };
  const nodes = fields.map((f) => {
    let input;
    if (f.type === 'cat') input = catSelect(f.value, f.blank);
    else if (f.type === 'select') input = h('select', {}, f.options.map(([v, l]) => new Option(l, v, false, v === (f.value ?? ''))));
    else if (f.type === 'check') input = h('input', { type: 'checkbox', checked: !!f.value });
    else {
      input = h('input', { type: { date: 'date', month: 'month' }[f.type] ?? 'text', value: f.type === 'money' ? fmtInput(f.value) : f.value ?? '', placeholder: f.placeholder ?? (f.type === 'money' ? '0,00' : ''), maxLength: 80 });
      if (f.type === 'money') input.inputMode = 'decimal';
      if (f.type === 'number') input.inputMode = 'numeric';
      if (f.suggestions) input.setAttribute('list', `lista-${f.key}`);
    }
    inputs[f.key] = input;
    input.addEventListener('input', () => refresh(f.key));
    const wrap = h('label', { class: f.type === 'check' ? 'check-line' : f.half ? 'half' : '' }, f.type === 'check' ? [input, ' ' + f.label] : [f.label, input], f.hint && h('small', {}, f.hint));
    if (f.suggestions) wrap.append(h('datalist', { id: `lista-${f.key}` }, f.suggestions.map((s) => new Option(s))));
    return (wraps[f.key] = wrap);
  });
  const dlg = h('dialog', { class: 'sheet' });
  const form = h('form', { onsubmit: (ev) => {
    ev.preventDefault();
    const out = {};
    let msg = null;
    for (const f of fields) {
      const v = raw()[f.key];
      if (wraps[f.key].hidden) { out[f.key] = null; continue; }
      if (f.type === 'money') {
        out[f.key] = C.parseMoney(v);
        if (Number.isNaN(out[f.key])) msg ??= `${f.label}: use um valor como 1.250,00.`;
      } else out[f.key] = typeof v === 'string' ? v.trim() : v;
      if (f.required && (out[f.key] === '' || out[f.key] == null)) msg ??= `Preencha: ${f.label.toLowerCase()}.`;
    }
    msg ??= save(out);
    if (msg) { error.textContent = msg; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); return; }
    dlg.close();
  } },
  h('div', { class: 'grabber' }), h('h2', {}, title), intro && h('p', { class: 'hint' }, intro), h('div', { class: 'form-grid' }, nodes), error, extra,
  h('div', { class: 'dlg-actions' },
    remove && h('button', { type: 'button', class: 'btn danger', onclick: () => { if (remove() !== false) dlg.close(); } }, removeLabel),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn ghost', onclick: () => dlg.close() }, 'Cancelar'),
    h('button', { type: 'submit', class: 'btn primary' }, saveLabel)));
  dlg.append(form);
  openDlg(dlg);
  refresh(null);
  return { dlg, inputs };
}
function openDlg(dlg) {
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg && !dlg.querySelector('form')) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal();
}
// janela só de leitura, com botão de fechar
function infoDlg(title, ...content) {
  const dlg = h('dialog', { class: 'sheet' });
  dlg.append(h('div', { class: 'grabber' }), h('div', { class: 'dlg-head' }, h('h2', {}, title),
    h('button', { class: 'btn ghost', onclick: () => dlg.close() }, 'Fechar')), h('div', { class: 'dlg-body' }, content));
  openDlg(dlg);
  return dlg;
}

function catSelect(value, blank) {
  const sel = h('select', { class: 'cat-select' });
  if (blank) sel.append(new Option(blank, ''));
  for (const c of K.tree(data)) {
    if (c.id === C.NONE) continue;
    if (!c.subs.length) { sel.append(new Option(c.name, c.id)); continue; }
    sel.append(h('optgroup', { label: c.name }, new Option(`${c.name} (geral)`, c.id), c.subs.map((s) => new Option(s.name, s.id))));
  }
  if (!blank) sel.prepend(new Option('Não classificado', C.NONE));
  const want = value ?? (blank ? '' : C.NONE);
  if (want && ![...sel.options].some((o) => o.value === want)) sel.append(new Option(`${K.label(data, want)} (arquivada)`, want));
  sel.value = want;
  return sel;
}
const eventOptions = (value) => [['', 'Nenhum'], ...C.alive(data.events).filter((e) => !e.archived || e.id === value).map((e) => [e.id, e.name])];
function known(field) {
  const set = new Set();
  for (const b of C.alive(data.bills)) for (const x of [b, ...C.alive(b.items)]) if (x[field]) set.add(x[field]);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

const SCOPES = [['frente', 'Deste mês em diante'], ['mes', 'Só neste mês'], ['tudo', 'Todos os meses, inclusive os passados']];
function openClassify(mk, billId, itemId) {
  const b = billById(billId);
  const x = itemId ? b.items.find((i) => i.id === itemId) : b;
  const line = C.monthLines(data, mk).find((l) => l.billId === billId && l.itemId === (itemId ?? null));
  const now = line?.catId ?? C.NONE;
  const s = now === C.NONE ? K.suggest(data, x.name, x.store, itemId && b.name) : null;
  formDlg({
    title: x.name,
    intro: `${monthLabel(mk)}${line?.cents != null ? ' · ' + brl.format(line.cents) : ''}${s ? ` · Sugestão: ${K.label(data, s.catId)} (${s.why}). Confira antes de salvar.` : ''}`,
    fields: [
      { key: 'cat', label: 'Categoria', type: 'cat', value: s?.catId ?? now },
      { key: 'scope', label: 'Vale para', type: 'select', options: SCOPES, value: x.start === x.end ? 'tudo' : 'frente', hint: 'O valor da conta não muda, só a classificação.' },
    ],
    save: (v) => {
      if (!guardOpen(mk)) return 'O mês continua fechado.';
      act(`${x.name}: ${K.label(data, v.cat)}`, () => K.classify(data, mk, billId, itemId, v.cat, v.scope));
    },
  });
}

// ---------- registrar gasto ----------
function openQuick() {
  const today = C.dateKey(new Date());
  const inMonth = cur === monthKey(new Date()) || view === 'projecao' ? today : `${cur}-01`;
  const parents = activeBills(cur).filter((b) => !C.isIncome(b) && (activeItems(b, cur).length || amountFor(b, cur) == null));
  let touched = false;
  formDlg({
    title: 'Registrar gasto',
    fields: [
      { key: 'value', label: 'Valor (R$)', type: 'money', required: true, half: true },
      { key: 'date', label: 'Data', type: 'date', value: inMonth, required: true, half: true },
      { key: 'name', label: 'Descrição', required: true, placeholder: 'ex.: Supermercado', live: (v, i, changed) => {
        if (changed === 'cat') touched = true;
        if (touched || !['name', 'parent'].includes(changed)) return;
        const p = v.parent && billById(v.parent);
        const inherited = p ? C.catOf(p, null, entry(cur, p.id), cur) : C.NONE;
        const s = inherited !== C.NONE ? { catId: inherited, why: `pela conta “${p.name}”` } : v.name.trim().length > 2 || p ? K.suggest(data, v.name, null, p?.name) : null;
        i.cat.value = s?.catId ?? C.NONE;
        i.cat.parentElement.querySelector('small').textContent = s ? `Sugerida ${s.why}. Troque se não for isso.` : 'Se não souber agora, dá para classificar depois.';
      } },
      { key: 'cat', label: 'Categoria', type: 'cat', hint: 'Se não souber agora, dá para classificar depois.' },
      { key: 'parent', label: 'Onde lançar', type: 'select', options: [['', 'Gasto separado'], ...parents.map((b) => [b.id, `Dentro de ${b.name}`])], hint: parents.length ? 'Dentro de outra conta, o gasto soma no valor dela.' : '' },
      { key: 'state', label: 'Situação', type: 'select', options: [['pago', 'Já paguei'], ['plano', 'Ainda vou pagar']], when: (v) => !v.parent },
      { key: 'store', label: 'Estabelecimento (opcional)', suggestions: known('store'), half: true },
      { key: 'event', label: 'Evento ou viagem', type: 'select', options: eventOptions(), half: true },
    ],
    extra: h('button', { type: 'button', class: 'link', onclick: (e) => { e.target.closest('dialog').close(); openDialog(null); } }, 'É uma conta que se repete ou parcelada? Cadastrar conta'),
    save: (v) => {
      if (!C.isDate(v.date)) return 'Confira a data.';
      if (v.state === 'pago' && v.date > today) return 'A data é futura: escolha “Ainda vou pagar”.';
      const mk = v.date.slice(0, 7);
      const parent = v.parent && billById(v.parent);
      if (parent && (!C.inForce(parent, mk))) return `${parent.name} não existe em ${monthLabel(mk)}. Mude a data ou lance separado.`;
      if (!guardOpen(mk)) return 'O mês continua fechado.';
      const x = { id: uid(), name: v.name, start: mk, end: mk, amounts: [{ from: mk, cents: v.value }], date: v.date };
      if (v.cat !== C.NONE) x.cats = [{ from: mk, catId: v.cat }];
      if (v.store) x.store = v.store;
      if (v.event) x.eventId = v.event;
      const e = parent && entry(mk, parent.id);
      const addToPaid = e?.paid && e.paidCents != null
        && confirm(`${parent.name} já está paga com ${brl.format(e.paidCents)}. Somar este gasto ao valor pago?\n\nSe esse total já incluía o gasto, escolha Cancelar.`);
      act(`${v.name}: ${brl.format(v.value)}`, () => {
        if (parent) {
          parent.items ??= [];
          parent.items.push({ ...x, order: parent.items.length });
          if (addToPaid) setEntry(mk, parent.id, { paidCents: e.paidCents + v.value });
        } else {
          const due = Number(v.date.slice(8));
          data.bills.push({ ...x, group: 'Compras e manutenção', order: nextOrder(), ...(v.state === 'plano' ? { due } : {}) });
          if (v.state === 'pago') setEntry(mk, x.id, { paid: true, paidAt: v.date });
        }
        cur = mk;
      });
    },
  });
}

// ---------- diálogo nova/editar conta ----------
let editingId = null;
const fmtInput = (v) => (v == null ? '' : (v / 100).toFixed(2).replace('.', ','));
const FLEX = [['', 'Não informado'], ['comprometido', 'Compromisso, não dá para cortar'], ['ajustavel', 'Dá para ajustar'], ['discricionario', 'Opcional']];

// Uma conta ou item anterior mantém o histórico ao encerrar neste mês.
const periodLabel = (record) => record?.start < cur ? 'Até este mês' : 'Só neste mês';
function updateEnd(record, checked) {
  if (checked) record.end = cur;
  else if (record.end === cur) record.end = null;
}
const catNow = (bill, item) => (bill ? C.catOf(bill, item, entry(cur, bill.id), cur) : C.NONE);

// Quatro campos ligados: parcela deste mês, total, primeira e última.
// Mudar um acerta os outros, então dá para preencher do jeito que a pessoa souber.
function linkInst(f, out) {
  const show = () => {
    const i = readInst(f);
    out.textContent = !i ? 'Preencha a parcela e o total, ou a primeira e a última.'
      : i.error ?? (i.k === i.n ? `Em ${monthLabel(cur).toLowerCase()} é a última: ${i.k}/${i.n}.` : `Em ${monthLabel(cur).toLowerCase()} é a ${i.k}/${i.n}; no mês seguinte, ${i.k + 1}/${i.n}. Depois da última, sai da lista.`);
  };
  const int = (x) => parseIntField(x.value, 1, 360) || null;
  const byCount = () => {
    const k = int(f.k), n = int(f.n);
    f.first.value = k ? shiftMonth(cur, 1 - k) : '';
    f.last.value = k && n ? shiftMonth(cur, n - k) : '';
  };
  f.k.addEventListener('input', () => { byCount(); show(); });
  f.n.addEventListener('input', () => { byCount(); show(); });
  f.first.addEventListener('input', () => {
    if (C.isMonth(f.first.value)) {
      f.k.value = C.monthDiff(f.first.value, cur) + 1;
      if (int(f.n)) f.last.value = shiftMonth(f.first.value, int(f.n) - 1);
      else if (C.isMonth(f.last.value)) f.n.value = C.monthDiff(f.first.value, f.last.value) + 1;
    }
    show();
  });
  f.last.addEventListener('input', () => {
    if (C.isMonth(f.last.value)) {
      if (C.isMonth(f.first.value)) f.n.value = C.monthDiff(f.first.value, f.last.value) + 1;
      else if (int(f.n)) { f.first.value = shiftMonth(f.last.value, 1 - int(f.n)); f.k.value = C.monthDiff(f.first.value, cur) + 1; }
    }
    show();
  });
  return (inst) => {
    f.k.value = inst ? C.monthDiff(inst.first, cur) + 1 : '';
    f.n.value = inst?.total ?? '';
    byCount();
    show();
  };
}
// { k, n } se estiver certo, { error } se não, null se vazio
function readInst(f) {
  if (![f.k, f.n, f.first, f.last].some((x) => x.value.trim())) return null;
  const k = Number(f.k.value), n = Number(f.n.value);
  if (!f.k.value || !f.n.value) return { error: 'Falta informar a parcela deste mês ou o total.' };
  if (!Number.isInteger(k) || !Number.isInteger(n) || n < 1 || n > 360) return { error: 'O total vai de 1 a 360 parcelas.' };
  if (k < 1) return { error: `A primeira parcela é depois de ${monthLabel(cur).toLowerCase()}. Abra o mês em que ela começa.` };
  if (k > n) return { error: `Pelas datas, a última parcela foi antes de ${monthLabel(cur).toLowerCase()}.` };
  return { k, n };
}
const instInputs = (row) => ({ k: row.querySelector('.i-k'), n: row.querySelector('.i-n'), first: row.querySelector('.i-first'), last: row.querySelector('.i-last') });

function addItemRow(it = null, e = {}) {
  const o = it ? e.items?.[it.id] ?? {} : {};
  const field = (cls, props, label) => h('input', { class: cls, 'aria-label': label, placeholder: label, ...props });
  const parent = editingId ? billById(editingId) : null;
  const start = catNow(parent, it);
  const cat = catSelect(it || start !== C.NONE ? start : K.suggest(data, '', null, parent?.name ?? $('fName').value)?.catId);
  cat.classList.add('i-cat');
  cat.setAttribute('aria-label', 'Categoria do item');
  const ev = h('select', { class: 'i-event', 'aria-label': 'Evento' }, eventOptions(it?.eventId).map(([v, l]) => new Option(v ? l : 'Sem evento', v)));
  ev.value = it?.eventId ?? '';
  const flex = h('select', { class: 'i-flex', 'aria-label': 'Flexibilidade' }, FLEX.map(([v, l]) => new Option(v ? l : 'Flexibilidade: não informada', v)));
  flex.value = it?.flex ?? '';
  const more = h('div', { class: 'item-more', hidden: true },
    field('i-store', { value: it?.store ?? '' }, 'Estabelecimento'), field('i-person', { value: it?.person ?? '' }, 'De quem é'), ev, flex,
    field('i-paid', { value: fmtInput(o.paidCents), inputMode: 'decimal' }, 'Pago neste item, se diferente'));
  let onceChoice = !it?.inst && it?.end === cur;
  const once = h('input', { type: 'checkbox', class: 'i-once', onchange: () => { onceChoice = once.checked; } });
  const onceText = h('span');
  const onceLine = h('label', { class: 'check-line once-line' }, once, onceText);
  // mercado e combustível: sempre só no mês, sem opção de repetir (a não ser que seja parcelado)
  const showOnce = () => {
    const single = K.monthOnly(cat.value);
    onceLine.hidden = instCheck.checked;
    once.disabled = !!single;
    once.checked = !instCheck.checked && (!!single || onceChoice);
    onceText.textContent = single ? `${single}: ${periodLabel(it).toLowerCase()}` : periodLabel(it);
  };
  const cell2 = (label, props) => h('label', {}, label, h('input', props));
  const instOut = h('p', { class: 'hint inst-out', 'aria-live': 'polite' });
  const instBox = h('div', { class: 'item-more inst-box', hidden: !it?.inst },
    cell2('Parcela deste mês', { class: 'i-k', inputMode: 'numeric', placeholder: '9' }), cell2('Total de parcelas', { class: 'i-n', inputMode: 'numeric', placeholder: '10' }),
    cell2('Primeira parcela', { class: 'i-first', type: 'month' }), cell2('Última parcela', { class: 'i-last', type: 'month' }), instOut);
  const instCheck = h('input', { type: 'checkbox', class: 'i-inst', checked: !!it?.inst, onchange: () => {
    instBox.hidden = !instCheck.checked;
    showOnce();
    if (instCheck.checked) { instBox.querySelector('.i-k').focus(); }
  } });
  const row = h('div', { class: 'item-row' },
    field('i-name', { value: it?.name ?? '' }, 'Item'),
    field('i-val', { value: it ? fmtInput(C.itemCents(it, e, cur)) : '', inputMode: 'decimal', oninput: updateItemsUI }, 'Valor'),
    h('button', { type: 'button', class: 'i-del', 'aria-label': 'Remover item', onclick: () => { row.remove(); updateItemsUI(); } }, '✕'),
    cat, h('button', { type: 'button', class: 'i-more', 'aria-expanded': 'false', onclick: (ev2) => { more.hidden = !more.hidden; ev2.target.setAttribute('aria-expanded', String(!more.hidden)); } }, 'Detalhes'),
    h('label', { class: 'check-line' }, instCheck, ' Parcelado'), instBox, onceLine, more);
  linkInst(instInputs(row), instOut)(it?.inst);
  showOnce();
  if (it) row.dataset.id = it.id;
  row.dataset.cat = cat.value;
  cat.addEventListener('change', () => { showOnce(); updateItemsUI(); });
  if (!it) {
    row.querySelector('.i-name').addEventListener('change', (ev2) => {
      const s = cat.value === C.NONE && K.suggest(data, ev2.target.value, null, $('fName').value);
      if (s) { cat.value = s.catId; showOnce(); }
    });
  }
  $('itemsList').append(row);
  updateItemsUI();
  return row;
}
function readItemRows() {
  return [...$('itemsList').children].map((r) => {
    const v = (c) => r.querySelector(c).value.trim();
    return {
      id: r.dataset.id || null, name: v('.i-name'), raw: v('.i-val'), value: C.parseMoney(v('.i-val')),
      cat: v('.i-cat'), catWas: r.dataset.cat, store: v('.i-store'), person: v('.i-person'), eventId: v('.i-event'), flex: v('.i-flex'),
      paidCents: C.parseMoney(v('.i-paid')), once: r.querySelector('.i-once').checked,
      inst: r.querySelector('.i-inst').checked ? readInst(instInputs(r)) ?? { error: 'Informe as parcelas ou desmarque “Parcelado”.' } : null,
    };
  }).filter((r) => r.name || r.raw);
}
function updateItemsUI() {
  const has = $('itemsList').children.length > 0;
  const income = $('fCat').value === C.INCOME;
  const rows = readItemRows();
  $('itemsTotal').textContent = has ? brl.format(C.sum(rows, (r) => (Number.isNaN(r.value) ? 0 : r.value))) : '';
  $('itemsBox').classList.toggle('has', has);
  $('itemsBox').hidden = income && !has;
  $('fAmountWrap').hidden = has;
  const single = K.monthOnly($('fEcon').value);
  if (single) $('fDefault').checked = false;
  $('fDefaultWrap').hidden = has || !editingId || $('fOnce').checked || !!single;
  $('fEconWrap').hidden = has || income;
  $('fIncomeWrap').hidden = !income;
  $('fCertaintyWrap').hidden = $('fNature').value !== 'variavel';
  $('fInst').closest('label').hidden = income;
  const changed = editingId && (rows.some((r) => r.id && r.cat !== r.catWas) || (!has && $('fEcon').value !== $('fEcon').dataset.was));
  $('fScopeWrap').hidden = !changed || income;
}
for (const id of ['fCat', 'fNature']) $(id).addEventListener('change', updateItemsUI);
$('fOnce').addEventListener('change', () => {
  if ($('fOnce').checked) {
    $('fInst').checked = false;
    $('fDefault').checked = false;
  }
  updateInstUI();
  updateItemsUI();
});
const billInst = { k: $('fInstCur'), n: $('fInstTotal'), first: $('fInstFirst'), last: $('fInstLast') };
const setBillInst = linkInst(billInst, $('fInstOut'));
const updateInstUI = () => { $('fInstWrap').hidden = !$('fInst').checked; };
$('fInst').addEventListener('change', () => {
  if ($('fInst').checked) $('fOnce').checked = false;
  updateItemsUI();
  updateInstUI();
  if ($('fInst').checked && !$('fInstTotal').value) $('fInstCur').focus();
});

function openDialog(bill, focusAmount = false, group = 'Compromissos fixos') {
  editingId = bill?.id ?? null;
  const e = bill ? entry(cur, bill.id) : {};
  const items = bill ? activeItems(bill, cur) : [];
  $('dlgTitle').textContent = bill ? `Editar · ${monthLabel(cur)}` : `Nova conta · ${monthLabel(cur)}`;
  $('fName').value = bill?.name ?? '';
  $('fCat').value = bill?.group ?? group;
  $('fAmount').value = fmtInput(bill && !items.length ? amountFor(bill, cur) : null);
  $('fDefault').checked = false;
  $('fDue').value = bill?.due ?? '';
  const econ = catSelect(catNow(bill, null));
  econ.id = 'fEcon';
  econ.dataset.was = econ.value;
  econ.addEventListener('change', updateItemsUI);
  $('fEcon').replaceWith(econ);
  $('fScope').value = 'frente';
  $('fNature').value = bill?.nature ?? 'fixa';
  $('fCertainty').value = bill?.certainty ?? 'planejada';
  $('fPerson').value = bill?.person ?? '';
  $('fStore').value = bill?.store ?? '';
  $('fFlex').value = bill?.flex ?? '';
  $('fEvent').replaceChildren(...eventOptions(bill?.eventId).map(([v, l]) => new Option(l, v)));
  $('fEvent').value = bill?.eventId ?? '';
  $('fMore').open = false;
  $('onceLabel').textContent = 'Conta inteira: ' + periodLabel(bill).toLowerCase();
  $('fOnce').checked = !bill?.inst && bill?.end === cur;
  $('fInst').checked = !!bill?.inst;
  setBillInst(bill?.inst);
  updateInstUI();
  $('fMonthName').textContent = monthLabel(cur);
  $('fNote').value = e.note ?? '';
  $('fPaidValue').value = fmtInput(e.paidCents ?? null);
  $('fPaidAt').value = e.paidAt ?? '';
  $('dlgRemove').hidden = !bill;
  $('itemsList').replaceChildren();
  for (const it of items) addItemRow(it, e);
  updateItemsUI();
  $('dlg').showModal();
  $('dlg').scrollTop = 0;
  if (focusAmount && !items.length) { $('fAmount').focus(); $('fAmount').select(); }
  else if (!bill) $('fName').focus();
}

$('addItem').addEventListener('click', () => addItemRow().querySelector('.i-name').focus());

const setOpt = (x, key, v) => { if (v) x[key] = v; else delete x[key]; };
// aplica a lista de subitens editada no mês atual (vale deste mês em diante)
function applyItems(bill, rows, scope) {
  bill.items ??= [];
  for (const it of activeItems(bill, cur)) {
    if (rows.some((r) => r.id === it.id)) continue;
    if (it.start >= cur) it.deleted = true;
    else it.end = shiftMonth(cur, -1);
  }
  for (const r of rows) {
    let it = r.id && bill.items.find((x) => x.id === r.id);
    if (!it) {
      it = { id: uid(), name: r.name, start: cur, end: r.once ? cur : null, order: 1 + Math.max(-1, ...bill.items.map((x) => x.order ?? 0)), amounts: [{ from: cur, cents: r.value }] };
      if (r.cat !== C.NONE) it.cats = [{ from: cur, catId: r.cat }];
      bill.items.push(it);
    } else {
      it.name = r.name;
      if (!r.inst && !it.inst) updateEnd(it, r.once);
      if (C.itemCents(it, entry(cur, bill.id), cur) !== r.value) it.amounts = C.setFrom(it.amounts, cur, { cents: r.value });
      if (r.cat !== r.catWas) K.classify(data, cur, bill.id, it.id, r.cat, scope);
    }
    const had = !!it.inst;
    applyInst(it, r.inst);
    if (had && !r.inst) updateEnd(it, r.once);
    for (const k of ['store', 'person', 'eventId', 'flex']) setOpt(it, k, r[k]);
    // valor pago por item: só deste mês
    const old = entry(cur, bill.id).items?.[it.id]?.paidCents ?? null;
    if (old !== r.paidCents) {
      const e = entry(cur, bill.id);
      const o = { ...e.items?.[it.id] };
      if (r.paidCents == null) delete o.paidCents; else o.paidCents = r.paidCents;
      setEntry(cur, bill.id, { items: { ...e.items, [it.id]: o } });
    }
  }
}

// parcelas da conta inteira ou de um item: definem também o último mês
function applyInst(b, inst) {
  if (inst) {
    const first = shiftMonth(cur, -(inst.k - 1));
    b.inst = { total: inst.n, first };
    b.end = C.instLast(b.inst);
  } else if (b.inst) {
    if (b.end === C.instLast(b.inst)) b.end = null;
    delete b.inst;
  }
}

$('dlgForm').addEventListener('submit', (ev) => {
  const fail = (msg) => { ev.preventDefault(); alert(msg); };
  const name = $('fName').value.trim();
  const group = $('fCat').value;
  const income = group === C.INCOME;
  const rows = readItemRows();
  if (rows.some((r) => !r.name || Number.isNaN(r.value) || Number.isNaN(r.paidCents))) return fail('Cada item precisa de nome e um valor válido (ex.: 49,90). Em branco fica como “sem valor”.');
  const badInst = rows.find((r) => r.inst?.error);
  if (badInst) return fail(`${badInst.name}: ${badInst.inst.error}`);
  const value = rows.length ? null : C.parseMoney($('fAmount').value);
  if (!name || Number.isNaN(value)) return fail('Confira o nome e o valor (ex.: 1.250,00).');
  const due = parseIntField($('fDue').value, 1, 31);
  if (Number.isNaN(due)) return fail('O dia do vencimento vai de 1 a 31.');
  let inst = null;
  if ($('fInst').checked && !income) {
    inst = readInst(billInst) ?? { error: 'Informe as parcelas ou desmarque “Compra parcelada”.' };
    if (inst.error) return fail(inst.error);
  }
  const note = $('fNote').value.trim();
  const paidCents = C.parseMoney($('fPaidValue').value);
  if (Number.isNaN(paidCents)) return fail('Confira o valor pago (ex.: 152,30).');
  if (!guardOpen(cur)) return fail('O mês continua fechado; nada foi alterado.');
  const paidAt = $('fPaidAt').value;
  const editing = editingId && billById(editingId);
  const scope = $('fScope').value;
  withUndo(editing ? `${name}: alterações salvas` : `${name}: conta criada`, () => {
    let bill = editing;
    if (!bill) {
      bill = { id: uid(), name, group, start: cur, end: null, order: nextOrder(), amounts: [{ from: cur, cents: value }] };
      if (!income && !rows.length && $('fEcon').value !== C.NONE) bill.cats = [{ from: cur, catId: $('fEcon').value }];
      data.bills.push(bill);
      if (rows.length) applyItems(bill, rows, 'tudo');
    } else {
      const had = activeItems(bill, cur).length > 0;
      bill.name = name;
      bill.group = group;
      if (rows.length || had) applyItems(bill, rows, scope);
      const single = K.monthOnly($('fEcon').value);
      if (had && !rows.length && single) setEntry(cur, bill.id, { cents: value ?? undefined }); // mercado e combustível: valor só deste mês
      else if (had && !rows.length) bill.amounts = C.setFrom(bill.amounts, cur, { cents: value }); // voltou a ser um valor único
      if (!had && !rows.length) {
        if ($('fDefault').checked) {
          // novo valor padrão a partir deste mês; meses anteriores mantêm o valor antigo
          bill.amounts = C.setFrom(bill.amounts, cur, { cents: value });
          for (const [mk, m] of Object.entries(data.months)) if (mk >= cur && m[bill.id]) delete m[bill.id].cents;
        } else if (value !== amountFor(bill, cur)) setEntry(cur, bill.id, { cents: value });
      }
      if (!rows.length && !income && $('fEcon').value !== $('fEcon').dataset.was) K.classify(data, cur, bill.id, null, $('fEcon').value, scope);
    }
    if (due == null) delete bill.due; else bill.due = due;
    if (income) {
      bill.nature = $('fNature').value;
      if (bill.nature === 'variavel') bill.certainty = $('fCertainty').value; else delete bill.certainty;
    } else { delete bill.nature; delete bill.certainty; }
    for (const [k, id] of [['person', 'fPerson'], ['store', 'fStore'], ['eventId', 'fEvent'], ['flex', 'fFlex']]) setOpt(bill, k, $(id).value.trim());
    applyInst(bill, inst);
    if (!inst) updateEnd(bill, $('fOnce').checked);

    // observação, valor pago e data: só neste mês
    const e = entry(cur, bill.id);
    const paid = e.paid || paidCents != null || (paidAt && paidAt <= C.dateKey(new Date()));
    setEntry(cur, bill.id, {
      note: note || undefined, paidCents: paidCents ?? undefined,
      ...(paid ? { paid: true, paidAt: paidAt || (e.paid ? undefined : C.dateKey(new Date())) } : {}),
    });
    if (!Object.keys(entry(cur, bill.id)).length) delete data.months[cur][bill.id];
  });
  persist();
  render();
});

$('dlgCancel').addEventListener('click', () => $('dlg').close());
$('dlgRemove').addEventListener('click', () => {
  const editing = editingId && billById(editingId);
  if (!editing) return;
  if (!confirm(`Remover "${editing.name}" a partir de ${monthLabel(cur)}? Os meses anteriores continuam com o histórico.`)) return;
  if (!guardOpen(cur)) return;
  $('dlg').close();
  act(`${editing.name}: removida`, () => {
    const end = shiftMonth(cur, -1);
    if (end < editing.start) editing.deleted = true;
    else editing.end = end;
  });
});
$('toastUndo').addEventListener('click', undo);

// ---------- navegação ----------
function move(delta) {
  if (view === 'projecao') projYear += delta; else cur = shiftMonth(cur, delta);
  render();
}
$('prev').addEventListener('click', () => move(-1));
$('next').addEventListener('click', () => move(1));
$('today').addEventListener('click', () => { cur = monthKey(new Date()); projYear = null; render(); });
$('addBtn').addEventListener('click', () => openQuick());
$('newBillBtn').addEventListener('click', () => openDialog(null));
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || reordering) return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
});

// ---------- resumo do ano ----------
const shortMoney = (c, n = c / 100) => (n >= 1000
  ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
  : String(Math.round(n)));
function niceMax(v) {
  const step = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= v) return m * step;
  return 10 * step;
}
// barra com o topo arredondado e a base reta
function topRounded(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function renderSummary() {
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(cur, i - 11));
  const stats = months.map((mk) => ({ mk, ...monthStats(mk) }));
  const max = niceMax(Math.max(100, ...stats.map((s) => s.total)));
  const W = 340, H = 168, L = 4, R = 4, T = 14, B = 22;
  const plotH = H - T - B, base = T + plotH;
  const slot = (W - L - R) / 12, bw = Math.min(16, slot - 8);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Total pago e a pagar nos últimos 12 meses">`;
  for (const g of [0.5, 1]) {
    const y = T + plotH * (1 - g);
    svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>`
      + `<text class="axis" x="${L}" y="${y - 4}">${shortMoney(max * g)}</text>`;
  }
  svg += `<line class="base" x1="${L}" x2="${W - R}" y1="${base}" y2="${base}"/>`;
  stats.forEach((s, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    const hp = plotH * s.paid / max, ho = plotH * s.left / max;
    const gap = hp > 0 && ho > 0 ? 2 : 0;
    svg += `<g class="bar${s.mk === cur ? ' sel' : ''}" data-i="${i}">`;
    if (hp > 0) svg += ho > 0
      ? `<rect class="paid" x="${x}" y="${base - hp}" width="${bw}" height="${hp}"/>`
      : `<path class="paid" d="${topRounded(x, base - hp, bw, hp, 4)}"/>`;
    if (ho > 0) svg += `<path class="open" d="${topRounded(x, base - hp - gap - ho, bw, ho, 4)}"/>`;
    svg += `<rect class="hit" x="${L + slot * i}" y="0" width="${slot}" height="${H}"/>`
      + `<text class="mlabel" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${monthShort(s.mk)}</text></g>`;
  });
  svg += '</svg>';
  const chart = $('sumChart');
  chart.innerHTML = svg;

  const readout = (i) => {
    const s = stats[i];
    for (const g of chart.querySelectorAll('.bar')) g.classList.toggle('sel', Number(g.dataset.i) === i);
    $('sumReadout').innerHTML = '';
    const b = document.createElement('b');
    b.textContent = monthLabel(s.mk);
    $('sumReadout').append(b, !s.nExp ? ' · sem contas'
      : ` · total ${brl.format(s.total)} · pago ${brl.format(s.paid)} · falta ${brl.format(s.left)}`);
  };
  for (const g of chart.querySelectorAll('.bar')) {
    const i = Number(g.dataset.i);
    g.addEventListener('pointerenter', () => readout(i));
    g.addEventListener('click', () => readout(i));
  }
  readout(11);

  // tabela (toque numa linha para abrir o mês)
  const anyIncome = stats.some((s) => s.hasIncome);
  const t = $('sumTable');
  t.innerHTML = `<thead><tr><th>Mês</th><th>Total</th><th>Pago</th>${anyIncome ? '<th>Sobra</th>' : ''}</tr></thead><tbody></tbody><tfoot></tfoot>`;
  const tb = t.querySelector('tbody');
  for (const s of [...stats].reverse()) {
    const tr = document.createElement('tr');
    if (s.mk === cur) tr.className = 'cur';
    const cells = [`${MESES[Number(s.mk.slice(5)) - 1].slice(0, 3)} ${s.mk.slice(2, 4)}`,
      s.nExp ? brl.format(s.total) : '—', s.nExp ? brl.format(s.paid) : '—'];
    if (anyIncome) cells.push(s.hasIncome ? brl.format(s.balance) : '—');
    for (const [j, c] of cells.entries()) {
      const td = document.createElement('td');
      td.textContent = c;
      if (j === 3 && s.hasIncome && s.balance < 0) td.className = 'neg';
      tr.append(td);
    }
    tr.addEventListener('click', () => { cur = s.mk; $('sumDlg').close(); render(); window.scrollTo({ top: 0 }); });
    tb.append(tr);
  }
  const sum = (k) => C.sum(stats, (s) => s[k]);
  const foot = document.createElement('tr');
  for (const c of ['12 meses', brl.format(sum('total')), brl.format(sum('paid')), ...(anyIncome ? [brl.format(sum('balance'))] : [])]) {
    const td = document.createElement('td');
    td.textContent = c;
    foot.append(td);
  }
  t.querySelector('tfoot').append(foot);

  // por grupo (mês aberto na tela)
  const s = stats[11];
  $('groupTitle').textContent = `Por grupo · ${monthLabel(cur)}`;
  const box = $('groupBars');
  box.replaceChildren();
  if (s.reserved) box.append(h('p', { class: 'hint' }, `Mais ${brl.format(s.reserved)} reservados nos orçamentos, ainda sem grupo.`));
  const groups = GRUPOS.filter((g) => s.groups[g]).sort((a, b) => s.groups[b] - s.groups[a]);
  if (!groups.length) { box.innerHTML = '<p class="hint">Nenhuma despesa neste mês.</p>'; return; }
  const top = s.groups[groups[0]];
  for (const g of groups) {
    const v = s.groups[g];
    const row = document.createElement('div');
    row.className = 'gbar';
    row.style.setProperty('--c', CAT_STYLE[g].c);
    row.innerHTML = `<div class="gbar-top"><span class="dot"></span><span class="gname"></span><b></b><small></small></div><div class="gtrack"><div class="gfill"></div></div>`;
    row.querySelector('.gname').textContent = g;
    row.querySelector('b').textContent = brl.format(v);
    row.querySelector('small').textContent = `${Math.round(100 * v / (s.total || 1))}%`;
    row.querySelector('.gfill').style.width = `${Math.max(2, 100 * v / top)}%`;
    box.append(row);
  }
}
function openSummary() { renderSummary(); $('sumDlg').showModal(); $('sumClose').blur(); $('sumDlg').scrollTop = 0; }
$('sumBtn').addEventListener('click', openSummary);
$('sumMenuBtn').addEventListener('click', openSummary);
$('sumClose').addEventListener('click', () => $('sumDlg').close());

// ---------- planilha (CSV para Excel / Google Planilhas) ----------
const num = (v) => (v == null ? '' : (v / 100).toFixed(2).replace('.', ','));
// texto que começa com = + - @ poderia virar fórmula na planilha: ganha um apóstrofo
const safeText = (s) => (/^[\s]*[=+\-@\t\r]/.test(s) ? `'${s}` : s);
const cell = (c) => { const s = typeof c === 'string' && !/^-?\d+,\d{2}$/.test(c) ? safeText(c) : String(c ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function csvFor(months) {
  const rows = [['Mês', 'Grupo', 'Conta', 'Vence dia', 'Parcela', 'Valor previsto', 'Situação', 'Valor pago', 'Data do pagamento', 'Observação', 'Itens']];
  for (const mk of months) {
    const bills = activeBills(mk);
    for (const g of GRUPOS) {
      for (const b of sortBills(bills.filter((x) => x.group === g), prefs.sort)) {
        const v = amountFor(b, mk), e = entry(mk, b.id), inc = g === 'Receitas';
        const k = instIndex(b, mk);
        rows.push([monthLabel(mk), g, b.name, b.due ?? '', k ? `${k} de ${b.inst.total}` : '', num(v),
          e.paid ? (inc ? 'Recebido' : 'Pago') : (inc ? 'A receber' : 'A pagar'),
          e.paid ? num(e.paidCents ?? v) : '',
          e.paid && e.paidAt ? civil(e.paidAt).toLocaleDateString('pt-BR') : '',
          e.note ?? '',
          activeItems(b, mk).map((i) => `${i.name}${instIndex(i, mk) ? ` (${instIndex(i, mk)} de ${i.inst.total})` : ''} ${num(C.itemCents(i, e, mk))}`).join(' | ')]);
      }
    }
  }
  return '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
async function deliverFile(name, text) {
  const file = new File([text], name, { type: 'text/csv' });
  // no celular abre o menu de compartilhar (Planilhas, WhatsApp, salvar…)
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('csvBtn').addEventListener('click', () => {
  $('csvMonthLabel').textContent = `Este mês (${monthLabel(cur)})`;
  $('csvYearLabel').textContent = `Ano de ${cur.slice(0, 4)} inteiro`;
  $('csvDlg').showModal();
});
$('csvCancel').addEventListener('click', () => $('csvDlg').close());
$('csvMonth').addEventListener('click', () => {
  $('csvDlg').close();
  deliverFile(`contas-${cur}.csv`, csvFor([cur]));
});
$('csvYear').addEventListener('click', () => {
  $('csvDlg').close();
  const y = cur.slice(0, 4);
  deliverFile(`contas-${y}.csv`, csvFor(Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`)));
});

// toque fora da janela (no fundo escuro) fecha os resumos
for (const id of ['sumDlg', 'csvDlg']) {
  $(id).addEventListener('click', (e) => { if (e.target === $(id)) $(id).close(); });
}

// planilha analítica: uma linha por despesa, sem repetir a conta que agrupa
function csvAnalytic(months) {
  const rows = [['Competência', 'Vencimento', 'Data do pagamento', 'ID da conta', 'ID do item', 'Descrição', 'Conta agrupadora', 'Grupo de pagamento', 'Categoria', 'Subcategoria', 'Estabelecimento', 'De quem', 'Evento', 'Natureza', 'Parcela', 'Situação', 'Valor previsto', 'Valor realizado', 'Origem do valor', 'Classificação', 'Qualidade']];
  const cats = K.byId(data);
  const events = new Map(data.events.map((e) => [e.id, e.name]));
  const day = (d) => (d ? civil(d).toLocaleDateString('pt-BR') : '');
  for (const mk of months) {
    for (const l of C.monthLines(data, mk)) {
      const root = K.rootOf(data, l.catId);
      rows.push([mk, l.due ? day(`${mk}-${C.pad(Math.min(l.due, daysIn(mk)))}`) : '', l.paid ? day(l.paidAt) : '', l.billId, l.itemId ?? '', l.name, l.parentName ?? '', l.group,
        cats.get(root)?.name ?? '', root === l.catId ? '' : cats.get(l.catId)?.name ?? '', l.store ?? '', l.person ?? '', events.get(l.eventId) ?? '', l.nature, l.inst?.k ? `${l.inst.k} de ${l.inst.total}` : '',
        l.paid ? 'Pago' : 'A pagar', num(l.planned), num(l.actual), l.origin, l.catId === C.NONE ? 'pendente' : 'confirmada', l.cents == null ? 'sem valor' : l.kind === 'ajuste' ? 'conciliar' : 'ok']);
    }
  }
  return '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
// projeção: vai em arquivo próprio, sempre marcada como estimativa
function csvProjection(year) {
  const rows = [['ESTIMATIVA: não são pagamentos reais', `Ano ${year}`, `Gerado em ${new Date().toLocaleDateString('pt-BR')}`],
    ['Cenário', 'Mês', 'Situação do mês', 'Receita recebida', 'Receita prevista', 'Pago', 'A pagar', 'Falta gastar dos orçamentos', 'Gastos simulados', 'Saldo do mês', 'Saldo acumulado', 'Pendências']];
  for (const [id, sc] of Object.entries(P.SCENARIOS)) {
    for (const m of P.projectYear(data, year, { scenario: id }).months) rows.push([sc.name, m.mk, m.phase, num(m.received), num(m.pending), num(m.paid), num(m.open), num(m.complement), num(m.extra), num(m.balance), num(m.accumulated), m.issues.map((i) => i.text).join(' ')]);
  }
  rows.push([], ['Premissas']);
  for (const b of C.alive(data.budgets).filter((x) => x.project)) rows.push(['Orçamento', b.name, num(b.expectedCents ?? C.valueAt(b.limits, `${year}-12`)?.cents ?? null)]);
  for (const x of C.alive(data.hypotheses).filter(P.hypOn)) rows.push(['Simulação', x.name, num(x.cents), x.from, x.to ?? 'sem fim', x.goal ? 'Otimizado (meta)' : x.scenario ? P.SCENARIOS[x.scenario]?.name ?? x.scenario : 'todos os cenários']);
  return '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
$('csvAnalytic').addEventListener('click', () => {
  $('csvDlg').close();
  formDlg({
    title: 'Planilha detalhada', intro: 'Uma linha por gasto, com categoria. Boa para filtros e tabelas dinâmicas.', saveLabel: 'Exportar',
    fields: [{ key: 'from', label: 'De', type: 'month', value: cur, required: true, half: true }, { key: 'to', label: 'Até', type: 'month', value: cur, required: true, half: true }],
    save: (v) => {
      if (!C.isMonth(v.from) || !C.isMonth(v.to) || v.from > v.to || C.monthDiff(v.from, v.to) > 120) return 'Confira o período.';
      deliverFile(`gastos-${v.from}-a-${v.to}.csv`, csvAnalytic(Array.from({ length: C.monthDiff(v.from, v.to) + 1 }, (_, i) => shiftMonth(v.from, i))));
    },
  });
});
$('csvProjection').addEventListener('click', () => {
  $('csvDlg').close();
  deliverFile(`projecao-${yearShown()}.csv`, csvProjection(yearShown()));
});

// ---------- backup em arquivo ----------
function downloadJSON(obj, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('exportBtn').addEventListener('click', () => downloadJSON(data, `contas-backup-v2-${C.dateKey(new Date())}.json`));
$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  let got;
  try { got = S.read(JSON.parse(await file.text())); } catch (e) { return alert('Não foi possível importar: ' + e.message + '. Nada foi alterado.'); }
  const mk = monthKey(new Date());
  const line = (label, d) => h('tr', {}, h('td', {}, label), h('td', {}, String(C.alive(d.bills).length)), h('td', {}, brl.format(C.monthStats(d, mk).total)));
  const run = (fn, msg) => {
    if (readOnly) return alert(readOnly);
    downloadJSON(data, `contas-antes-de-importar-${C.dateKey(new Date())}.json`);
    dlg.close();
    act(msg, fn);
  };
  const dlg = infoDlg('Importar backup',
    h('p', { class: 'hint' }, `${file.name}${got.from === 1 ? ' (da versão antiga, já convertido)' : ''}`),
    h('table', { class: 'sum-table' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Contas'), h('th', {}, `Total de ${monthShort(mk)}`))), h('tbody', {}, line('Neste aparelho', data), line('No arquivo', got.data))),
    h('p', { class: 'hint' }, 'Uma cópia dos dados atuais será baixada antes.'),
    h('div', { class: 'choice-list' },
      h('button', { class: 'choice', onclick: () => run(() => { data = M.mergeData(data, got.data); }, 'Backup juntado') }, h('strong', {}, 'Juntar'), h('small', {}, 'Traz o que falta e mantém a versão mais nova de cada informação')),
      h('button', { class: 'choice', onclick: () => {
        if (confirm('Trocar todos os dados pelos do arquivo? Isso também vale para os outros aparelhos sincronizados.')) run(() => { data = clone(got.data); }, 'Backup restaurado');
      } }, h('strong', {}, 'Restaurar'), h('small', {}, 'Volta exatamente ao que está no arquivo, em todos os aparelhos'))));
});

// ---------- sincronização ----------
const SYNC_KEY = 'contas-sync-v2';
let syncCfg = readJSON(SYNC_KEY);
let syncTimer = null, syncBusy = false, syncAgain = false, syncError = null, dirty = true;

function writeSyncCfg(c) {
  try { c ? localStorage.setItem(SYNC_KEY, JSON.stringify(c)) : localStorage.removeItem(SYNC_KEY); } catch {}
  syncCfg = c;
}
function setSyncStatus(text, cls = '') {
  const el = $('syncStatus');
  el.textContent = text;
  el.className = 'sync-pill ' + cls;
  el.title = text;
}
function showIdleStatus() {
  if (!syncCfg) return setSyncStatus('não sincronizado');
  if (syncError) return setSyncStatus(`pendente: ${syncError.message}`, 'err');
  if (dirty) return setSyncStatus('alterações pendentes', 'busy');
  const t = new Date(syncCfg.lastOk).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  setSyncStatus(`sincronizado ${t}`, 'ok');
}
function scheduleSync(delay = 1500) {
  if (!syncCfg || readOnly) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}
async function syncNow() {
  if (!syncCfg || readOnly) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  const cfg = syncCfg;
  setSyncStatus('sincronizando…', 'busy');
  try {
    const res = await Y.round({
      cfg, fetchFn: (...a) => fetch(...a), getData: () => data,
      setData: (merged) => {
        data = merged;
        last = clone(data);
        hideToast(); // desfazer agora apagaria o que chegou do outro aparelho
        saveLocal();
        if (!reordering && document.activeElement?.type !== 'range') render();
      },
    });
    if (syncCfg !== cfg) return; // desconectou ou trocou no meio
    syncError = null;
    dirty = M.canon(data) !== res.canon;
    writeSyncCfg({ ...cfg, seen: true, lastOk: Date.now() });
    checkOldApp();
  } catch (e) {
    syncError = e;
    if (e.code === 'conflito') scheduleSync(15000);
  } finally {
    syncBusy = false;
    showIdleStatus();
    if (syncAgain) { syncAgain = false; scheduleSync(300); }
  }
}
// Alguém continuou usando a versão antiga depois da troca? Só avisa; nunca mistura sozinho.
let oldAppChecked = false;
async function checkOldApp() {
  if (oldAppChecked || !data.settings.v1Sha) return;
  oldAppChecked = true;
  try {
    const old = await Y.client(syncCfg, (...a) => fetch(...a)).pull(Y.FILE_V1);
    if (!old || old.sha === data.settings.v1Sha) return;
    infoDlg('A versão antiga ainda está em uso',
      h('p', { class: 'hint' }, 'O arquivo antigo mudou depois da troca para a versão nova. Algum aparelho pode não ter sido atualizado, e o que foi lançado nele não está aqui.'),
      h('p', { class: 'hint' }, 'Atualize esse aparelho. Depois exporte o backup dele, ou baixe o arquivo abaixo, e use Importar backup → Juntar.'),
      h('div', { class: 'choice-list' },
        h('button', { class: 'choice', onclick: () => downloadJSON(old.data, 'contas-versao-antiga.json') }, h('strong', {}, 'Baixar o arquivo antigo')),
        h('button', { class: 'choice', onclick: (e) => { act('Aviso resolvido', () => { data.settings.v1Sha = old.sha; }); e.target.closest('dialog').close(); } }, h('strong', {}, 'Já conferi, não avisar mais sobre esta mudança'))));
  } catch { oldAppChecked = false; }
}

function openSyncDialog() {
  const c = syncCfg || {};
  // no site do GitHub Pages (usuario.github.io) o usuário já vem do endereço
  const pagesUser = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  $('sOwner').value = c.owner || pagesUser;
  $('sRepo').value = c.repo || 'contas-dados';
  $('sToken').value = '';
  $('sToken').placeholder = c.token ? 'token salvo; cole outro só para trocar' : 'github_pat_…';
  $('syncInfo').textContent = c.token
    ? `Conectado a ${c.owner}/${c.repo}. ${syncError ? `Última tentativa: ${syncError.message}.` : 'As mudanças são enviadas sozinhas.'}`
    : 'Conecte cada aparelho ao mesmo repositório privado do GitHub para manter tudo igual.';
  $('syncHelp').open = !c.token;
  $('syncDisconnect').hidden = !c.token;
  $('syncDlg').showModal();
}
$('syncBtn').addEventListener('click', openSyncDialog);
$('syncStatus').addEventListener('click', () => {
  if (!syncCfg) return openSyncDialog();
  if (syncError?.code === 'sumiu') {
    if (!confirm('O arquivo de dados não está mais na nuvem. Criar de novo com os dados deste aparelho?\n\nSe outro aparelho tiver dados mais novos, abra ele primeiro.')) return;
    writeSyncCfg({ ...syncCfg, seen: false });
  }
  syncNow();
});
$('syncCancel').addEventListener('click', () => $('syncDlg').close());
$('syncDisconnect').addEventListener('click', () => {
  if (!confirm('Desconectar este aparelho? Os dados continuam salvos aqui, só param de sincronizar.')) return;
  writeSyncCfg(null);
  syncError = null;
  showIdleStatus();
  $('syncDlg').close();
});
$('syncForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const cfg = { owner: $('sOwner').value.trim(), repo: $('sRepo').value.trim(), token: $('sToken').value.trim() || syncCfg?.token };
  if (!cfg.owner || !cfg.repo || !cfg.token) return alert('Preencha usuário, repositório e token.');
  if (syncCfg?.owner === cfg.owner && syncCfg?.repo === cfg.repo) cfg.seen = syncCfg.seen;
  $('syncConnect').disabled = true;
  $('syncConnect').textContent = 'Conectando…';
  try {
    await Y.client(cfg, (...a) => fetch(...a)).checkRepo();
    writeSyncCfg(cfg);
    syncError = null;
    $('syncDlg').close();
    await syncNow();
  } catch (e) {
    alert('Não foi possível conectar: ' + e.message);
  } finally {
    $('syncConnect').disabled = false;
    $('syncConnect').textContent = 'Conectar';
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); scheduleSync(200); } });
window.addEventListener('online', () => scheduleSync(200));
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

// ---------- troca da versão antiga para a nova ----------
async function offerMigration(local) {
  const oldCfg = readJSON('contas-sync');
  let remote = null, cloud = 'Este aparelho não usava sincronização.';
  if (oldCfg?.token) {
    try {
      remote = await Y.client(oldCfg, (...a) => fetch(...a)).pull(Y.FILE_V1);
      cloud = remote ? 'A nuvem foi consultada: a conversão parte da versão mais nova de cada conta.' : 'A nuvem não tinha arquivo antigo.';
    } catch (e) { cloud = `Não consegui consultar a nuvem (${e.message}). Prefira fechar e tentar de novo com internet, para não deixar nada para trás.`; }
  }
  let v1, out, rec;
  try {
    if (remote && S.validateV1(remote.data).errors.length) throw new Error('o arquivo antigo na nuvem não passou na conferência');
    v1 = S.mergeV1(local, remote?.data);
    out = S.migrate(v1);
    rec = S.reconcile(v1, out.data);
    if (!rec.ok) throw new Error('os totais antes e depois não bateram');
  } catch (e) {
    readOnly = `Não converti seus dados antigos: ${e.message}. Eles continuam intactos; nada será gravado.`;
    return render();
  }
  data = out.data;
  last = clone(data);
  readOnly = 'Só visualização: a troca para a versão nova ainda não foi confirmada. Feche e abra o aplicativo para confirmar.';
  render();
  const reuse = h('input', { type: 'checkbox', checked: !!oldCfg?.token });
  const now = rec.rows.findIndex((r) => r.mk === monthKey(new Date()));
  const from = Math.max(0, now - 2);
  const dlg = h('dialog', { class: 'sheet' });
  put(dlg, h('div', { class: 'grabber' }), h('h2', {}, 'Atualizar seus dados para a versão nova'),
    h('p', { class: 'hint' }, `Conferi ${rec.rows.length} meses: todos os totais ficaram iguais. ${cloud}`),
    h('table', { class: 'sum-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Mês'), h('th', {}, 'Antes'), h('th', {}, 'Depois'))),
      h('tbody', {}, rec.rows.slice(from, from + 4).map((r) => h('tr', {}, h('td', {}, `${monthShort(r.mk)} ${r.mk.slice(0, 4)}`), h('td', {}, brl.format(r.before.total)), h('td', {}, brl.format(r.after.total)))))),
    out.warnings.length ? h('details', {}, h('summary', {}, `${out.warnings.length} aviso(s) para conferir depois`), h('ul', { class: 'hint' }, out.warnings.slice(0, 20).map((w) => h('li', {}, w)))) : null,
    h('p', { class: 'hint' }, 'O arquivo antigo não é alterado e fica como reserva. Depois da troca, atualize o outro aparelho antes de lançar algo nele.'),
    oldCfg?.token ? h('label', { class: 'check-line' }, reuse, ' Continuar sincronizando com o mesmo repositório') : null,
    h('button', { class: 'btn ghost', onclick: () => downloadJSON(v1, `contas-backup-v1-${C.dateKey(new Date())}.json`) }, 'Baixar cópia dos dados antigos'),
    h('div', { class: 'dlg-actions' }, h('span', { class: 'spacer' }),
      h('button', { class: 'btn ghost', onclick: () => dlg.close() }, 'Agora não'),
      h('button', { class: 'btn primary', onclick: () => {
        readOnly = null;
        if (remote) data.settings.v1Sha = remote.sha;
        if (oldCfg?.token && reuse.checked) writeSyncCfg({ owner: oldCfg.owner, repo: oldCfg.repo, token: oldCfg.token });
        dlg.close();
        persist();
        render();
      } }, 'Atualizar')));
  openDlg(dlg);
}

// ---------- início ----------
async function start() {
  $('fCat').replaceChildren(...GRUPOS.map((g) => new Option(g, g)));
  $('fScope').replaceChildren(...SCOPES.map(([v, l]) => new Option(l, v)));
  $('fFlex').replaceChildren(...FLEX.map(([v, l]) => new Option(l, v)));
  applyTheme();
  const accept = (d) => {
    const v = S.validate(d);
    data = v.errors.length ? S.empty() : d;
    last = clone(data);
    if (v.errors.length) readOnly = `Os dados deste aparelho não podem ser abertos: ${v.errors[0]}. Nada foi alterado.`;
  };
  const got = await store.load();
  if (got.status === 'ok') accept(got.data);
  else if (got.status === 'missing') {
    const old = await store.loadV1();
    if (old.status === 'ok' && old.data && (old.data.bills?.length || Object.keys(old.data.months ?? {}).length || !Array.isArray(old.data.bills))) await offerMigration(old.data);
    else if (old.status !== 'missing' && old.status !== 'ok') readOnly = 'O arquivo da versão antiga está danificado. Não alterei nada. Importe um backup em outro aparelho ou recupere o arquivo.';
  } else if (got.backup && confirm('O arquivo de dados deste aparelho está danificado, mas há uma cópia de segurança. Restaurar a cópia?')) {
    accept(got.backup);
    if (!readOnly) saveLocal();
  } else readOnly = 'O arquivo de dados deste aparelho está danificado. Nada será gravado, para não perder a chance de recuperar.';
  render();
  showIdleStatus();
  if (syncCfg) syncNow();
  // no navegador do celular: permite instalar e abrir sem internet
  if (!window.api && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
