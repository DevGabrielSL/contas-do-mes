'use strict';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const GRUPOS = ['Receitas', 'Moradia e serviços', 'Compromissos fixos', 'Compras e manutenção', 'Assinaturas'];
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const { mergeData, canon } = window.ContasMerge;
const now = () => Date.now();
const clone = (o) => JSON.parse(JSON.stringify(o));
const readJSON = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

// ---------- meses (chave "AAAA-MM") ----------
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function shiftMonth(mk, delta) {
  const [y, m] = mk.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}
function monthDiff(a, b) { // quantos meses de a até b
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb - ya) * 12 + (mb - ma);
}
function monthLabel(mk) {
  const [y, m] = mk.split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}
const monthShort = (mk) => MES_CURTO[Number(mk.slice(5)) - 1];

// ---------- dados iniciais ----------
// O app começa vazio: as contas de cada pessoa vêm da sincronização (repositório privado)
// ou são criadas no próprio aparelho. Nada pessoal fica neste código público.
function seed() {
  return { version: 1, bills: [], months: {} };
}

// ---------- preferências deste aparelho (não sincronizam) ----------
const PREFS_KEY = 'contas-prefs';
const prefs = { sort: 'due', theme: 'auto', ...readJSON(PREFS_KEY) };
function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} }

// ---------- armazenamento local ----------
const store = window.api ?? {
  load: async () => readJSON('contas'),
  save: async (d) => localStorage.setItem('contas', JSON.stringify(d)),
};
let saving = Promise.resolve();
function saveLocal() {
  const snapshot = clone(data);
  saving = saving.then(() => store.save(snapshot)).catch((e) => alert('Erro ao salvar: ' + e.message));
}
function persist() {
  saveLocal();
  scheduleSync();
}

// ---------- regras ----------
let data;
let cur = monthKey(new Date());

const activeBills = (mk) => data.bills.filter((b) => !b.deleted && b.start <= mk && (!b.end || b.end >= mk));
const billById = (id) => data.bills.find((b) => b.id === id);
const entry = (mk, id) => data.months[mk]?.[id] ?? {};
function setEntry(mk, id, patch) {
  data.months[mk] ??= {};
  const e = { ...entry(mk, id), ...patch, updatedAt: now() };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  data.months[mk][id] = e;
}
function defaultAmount(b, mk) {
  let v = null;
  for (const a of b.amounts) if (a.from <= mk) v = a.value;
  return v;
}
// subitens: cada um vale do mês em que foi criado em diante (até "end", se removido)
const activeItems = (b, mk) => (b.items || []).filter((i) => i.start <= mk && (!i.end || i.end >= mk));
const round2 = (n) => Math.round(n * 100) / 100;
function amountFor(b, mk) {
  const items = activeItems(b, mk);
  if (items.length) return round2(items.reduce((s, i) => s + (defaultAmount(i, mk) ?? 0), 0));
  const e = entry(mk, b.id);
  return 'amount' in e ? e.amount : defaultAmount(b, mk);
}
// valor que conta no mês: o pago de fato (se foi informado) ou o previsto
function effAmount(b, mk) {
  const e = entry(mk, b.id);
  return e.paid && e.paidValue != null ? e.paidValue : amountFor(b, mk);
}
// parcela do mês (1, 2, 3…) ou null se a conta não é parcelada
function instIndex(b, mk) {
  if (!b.inst) return null;
  const k = monthDiff(b.inst.first, mk) + 1;
  return k >= 1 && k <= b.inst.total ? k : null;
}
const daysIn = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };
function dueInfo(b, mk) {
  if (!b.due) return null;
  const day = Math.min(b.due, daysIn(mk));
  if (b.cat === 'Receitas') return { text: `previsto dia ${day}`, cls: '' };
  const today = new Date();
  const tk = monthKey(today);
  if (mk > tk) return { text: `vence dia ${day}`, cls: '' };
  const diff = mk < tk ? -1 : day - today.getDate();
  if (diff < 0) return { text: `atrasada · venceu dia ${day}`, cls: 'late', overdue: true };
  if (diff === 0) return { text: 'vence hoje', cls: 'late' };
  if (diff === 1) return { text: 'vence amanhã', cls: 'soon' };
  if (diff <= 3) return { text: `vence em ${diff} dias`, cls: 'soon' };
  return { text: `vence dia ${day}`, cls: '' };
}

function monthStats(mk) {
  const s = { income: 0, total: 0, paid: 0, left: 0, nPaid: 0, nExp: 0, nMissing: 0, nLate: 0, hasIncome: false, groups: {} };
  for (const b of activeBills(mk)) {
    const e = entry(mk, b.id);
    const v = amountFor(b, mk);
    const eff = effAmount(b, mk) ?? 0;
    if (b.cat === 'Receitas') { s.hasIncome = true; s.income += eff; continue; }
    s.nExp++;
    if (e.paid) { s.paid += eff; s.nPaid++; } else {
      s.left += v ?? 0;
      if (v == null) s.nMissing++;
      if (dueInfo(b, mk)?.overdue) s.nLate++;
    }
    s.groups[b.cat] = (s.groups[b.cat] || 0) + eff;
  }
  for (const k of ['income', 'paid', 'left']) s[k] = round2(s[k]);
  s.total = round2(s.paid + s.left);
  s.balance = round2(s.income - s.total);
  return s;
}

const uid = () => Math.random().toString(36).slice(2, 10);
function parseMoney(s) {
  s = String(s).replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
function parseIntField(s, min, max) {
  s = String(s).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'conta';

// ordem na lista: por vencimento (padrão) ou a ordem escolhida pelo usuário
function sortBills(arr, mode) {
  const idx = new Map(data.bills.map((b, i) => [b.id, i]));
  const ord = (b) => b.order ?? idx.get(b.id);
  const byOrder = (a, b) => ord(a) - ord(b);
  return [...arr].sort(mode === 'due' ? (a, b) => (a.due ?? 99) - (b.due ?? 99) || byOrder(a, b) : byOrder);
}
const nextOrder = () => Math.max(data.bills.length, ...data.bills.map((b) => b.order ?? -1)) + 1;

// ---------- desfazer ----------
// Guarda só o que a ação mudou; desfazer grava de volta com data nova (vale na sincronização).
let undoState = null, toastTimer = null;
function withUndo(msg, fn) {
  const before = clone(data);
  fn();
  const bills = [], entries = [];
  const old = new Map(before.bills.map((b) => [b.id, b]));
  for (const b of data.bills) {
    const o = old.get(b.id);
    if (canon(o ?? null) !== canon(b)) bills.push([b.id, o ? clone(o) : null]);
  }
  for (const [mk, m] of Object.entries(data.months)) {
    for (const [id, e] of Object.entries(m)) {
      const o = before.months[mk]?.[id];
      if (canon(o ?? null) !== canon(e)) entries.push([mk, id, o ? clone(o) : null]);
    }
  }
  if (!bills.length && !entries.length) return;
  undoState = { bills, entries };
  showToast(msg);
}
function undo() {
  const u = undoState;
  hideToast();
  if (!u) return;
  const t = now();
  for (const [id, o] of u.bills) {
    const i = data.bills.findIndex((b) => b.id === id);
    const restored = o ? { ...o, updatedAt: t } : { ...data.bills[i], deleted: true, updatedAt: t };
    if (i >= 0) data.bills[i] = restored; else data.bills.push(restored);
  }
  for (const [mk, id, o] of u.entries) {
    data.months[mk] ??= {};
    data.months[mk][id] = o ? { ...o, updatedAt: t } : { updatedAt: t };
  }
  persist();
  render();
}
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

// ---------- render ----------
const $ = (id) => document.getElementById(id);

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

function render() {
  $('monthTitle').textContent = monthLabel(cur);
  $('today').hidden = cur === monthKey(new Date());

  const bills = activeBills(cur);
  const s = monthStats(cur);
  $('sIncome').parentElement.hidden = !s.hasIncome;
  $('sBalance').parentElement.hidden = !s.hasIncome;
  $('sIncome').textContent = brl.format(s.income);
  $('sTotal').textContent = brl.format(s.total);
  $('sPaid').textContent = brl.format(s.paid);
  $('sLeft').textContent = brl.format(s.left);
  $('sBalance').textContent = brl.format(s.balance);
  $('sBalance').classList.toggle('neg', s.balance < 0);

  // comparação com o mês anterior
  const prev = shiftMonth(cur, -1);
  const ps = monthStats(prev);
  const delta = round2(s.total - ps.total);
  $('sDelta').textContent = !ps.nExp || !s.nExp ? ''
    : delta === 0 ? `igual a ${monthShort(prev)}`
    : `${delta > 0 ? '▲' : '▼'} ${brl.format(Math.abs(delta))} vs. ${monthShort(prev)}`;

  const pct = s.nExp ? s.nPaid / s.nExp : 0;
  $('ringFg').style.strokeDashoffset = String(RING_LEN * (1 - pct));
  $('ringPct').textContent = `${Math.round(pct * 100)}%`;
  $('progressLabel').textContent = !s.nExp ? 'Nenhuma conta neste mês'
    : s.nPaid === s.nExp ? 'Tudo pago neste mês 🎉'
    : `${s.nPaid} de ${s.nExp} contas pagas`
      + (s.nLate ? ` · ${s.nLate} atrasada${s.nLate > 1 ? 's' : ''}` : '')
      + (s.nMissing ? ` · ${s.nMissing} sem valor` : '');

  const isPaidBill = (b) => !!entry(cur, b.id).paid;
  $('cAll').textContent = bills.length;
  $('cOpen').textContent = bills.filter((b) => !isPaidBill(b)).length;
  $('cPaid').textContent = bills.filter(isPaidBill).length;
  for (const t of document.querySelectorAll('.tabs button')) t.classList.toggle('active', t.dataset.filter === filter);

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
      ${syncCfg ? 'Buscando suas contas na sincronização…' : 'Conecte a sincronização para trazer suas contas, ou crie a primeira no +.'}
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
    const all = bills.filter((b) => b.cat === g);
    const items = sortBills(shown.filter((b) => b.cat === g), mode);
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
    <div class="cat-icon">${CAT_STYLE[b.cat]?.icon ?? ''}</div>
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
    part(e.paidAt ? `${verb} em ${new Date(e.paidAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}` : verb, 'st-done');
  } else if (v == null) {
    part('Valor a conferir', 'st-warn');
    if (due) part(due.text, due.cls && `st-${due.cls}`);
  } else if (due) {
    part(due.text.charAt(0).toUpperCase() + due.text.slice(1), due.cls && `st-${due.cls}`);
  } else {
    part(isIncome ? 'A receber' : 'A pagar');
  }
  const k = instIndex(b, cur);
  if (k) part(`parcela ${k}/${b.inst.total}`, 'st-inst');
  const paidDiff = e.paid && e.paidValue != null && e.paidValue !== v;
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
  const shownValue = paidDiff ? e.paidValue : v;
  const amt = row.querySelector('.amount');
  amt.textContent = shownValue == null ? 'definir' : brl.format(shownValue);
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
      line.innerHTML = '<span></span><span></span>';
      line.firstChild.textContent = it.name;
      line.lastChild.textContent = brl.format(defaultAmount(it, cur) ?? 0);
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
    withUndo(on ? `${b.name}: ${isIncome ? 'recebido' : 'pago'}` : `${b.name}: desmarcado`, () => {
      setEntry(cur, b.id, { paid: on, paidAt: on ? new Date().toISOString() : undefined, paidValue: on ? e.paidValue : undefined });
    });
    persist();
    setTimeout(render, 220); // deixa a animação do check aparecer
  });
  return wrap;
}

for (const t of document.querySelectorAll('.tabs button')) {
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
        if (b.order !== i) { b.order = i; b.updatedAt = now(); }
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

// ---------- diálogo nova/editar conta ----------
let editingId = null;
const fmtInput = (v) => (v == null ? '' : v.toFixed(2).replace('.', ','));

// Uma conta ou item anterior mantém o histórico ao encerrar neste mês.
const periodLabel = (record) => record?.start < cur ? 'Até este mês' : 'Só neste mês';
function updateEnd(record, checked) {
  if (checked) record.end = cur;
  else if (record.end === cur) record.end = null;
}

function addItemRow(it = null, value = null) {
  const row = document.createElement('div');
  row.className = 'item-row';
  if (it) row.dataset.id = it.id;
  row.innerHTML = `<input class="i-name" placeholder="Item" aria-label="Nome do item">
    <input class="i-val" inputmode="decimal" placeholder="0,00" aria-label="Valor do item">
    <button type="button" class="i-del" aria-label="Remover item"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <label class="check-line"><input type="checkbox" class="i-once"> ${periodLabel(it)}</label>`;
  row.querySelector('.i-once').checked = it?.end === cur;
  row.querySelector('.i-name').value = it?.name ?? '';
  row.querySelector('.i-val').value = fmtInput(value);
  row.querySelector('.i-del').addEventListener('click', () => { row.remove(); updateItemsUI(); });
  row.querySelector('.i-val').addEventListener('input', updateItemsUI);
  $('itemsList').append(row);
  updateItemsUI();
  return row;
}
function readItemRows() {
  return [...$('itemsList').children].map((r) => ({
    id: r.dataset.id || null,
    once: r.querySelector('.i-once').checked,
    name: r.querySelector('.i-name').value.trim(),
    raw: r.querySelector('.i-val').value,
    value: parseMoney(r.querySelector('.i-val').value),
  })).filter((r) => r.name || r.raw.trim());
}
function updateItemsUI() {
  const rows = [...$('itemsList').children];
  const has = rows.length > 0;
  const total = readItemRows().reduce((s, r) => s + (Number.isNaN(r.value) ? 0 : r.value ?? 0), 0);
  $('itemsTotal').textContent = has ? brl.format(round2(total)) : '';
  $('itemsBox').classList.toggle('has', has);
  $('fAmountWrap').hidden = has;
  $('fDefaultWrap').hidden = has || !editingId || $('fOnce').checked;
}
$('fOnce').addEventListener('change', () => {
  if ($('fOnce').checked) {
    $('fInst').checked = false;
    $('fDefault').checked = false;
  }
  updateInstUI();
  updateItemsUI();
});
const updateInstUI = () => { $('fInstWrap').hidden = !$('fInst').checked; };
$('fInst').addEventListener('change', () => {
  if ($('fInst').checked) $('fOnce').checked = false;
  updateItemsUI();
  updateInstUI();
  if ($('fInst').checked && !$('fInstTotal').value) $('fInstTotal').focus();
});

function openDialog(bill, focusAmount = false) {
  editingId = bill?.id ?? null;
  $('dlgTitle').textContent = bill ? `Editar · ${monthLabel(cur)}` : `Nova conta · ${monthLabel(cur)}`;
  $('fName').value = bill?.name ?? '';
  $('fCat').value = bill?.cat ?? 'Compromissos fixos';
  $('fAmount').value = fmtInput(bill ? amountFor(bill, cur) : null);
  $('fDefault').checked = false;
  $('fDue').value = bill?.due ?? '';
  $('onceLabel').textContent = 'Conta inteira: ' + periodLabel(bill).toLowerCase();
  $('fOnce').checked = !bill?.inst && bill?.end === cur;
  $('fInst').checked = !!bill?.inst;
  $('fInstCur').value = bill?.inst ? Math.min(Math.max(monthDiff(bill.inst.first, cur) + 1, 1), bill.inst.total) : '1';
  $('fInstTotal').value = bill?.inst?.total ?? '';
  updateInstUI();
  const e = bill ? entry(cur, bill.id) : {};
  $('fMonthName').textContent = monthLabel(cur);
  $('fNote').value = e.note ?? '';
  $('fPaidValue').value = fmtInput(e.paidValue ?? null);
  $('dlgRemove').hidden = !bill;
  $('itemsList').replaceChildren();
  const items = bill ? activeItems(bill, cur) : [];
  for (const it of items) addItemRow(it, defaultAmount(it, cur));
  updateItemsUI();
  $('dlg').showModal();
  $('dlg').scrollTop = 0;
  if (focusAmount && !items.length) { $('fAmount').focus(); $('fAmount').select(); }
  else if (!bill) $('fName').focus();
}

$('addItem').addEventListener('click', () => addItemRow().querySelector('.i-name').focus());

// aplica a lista de subitens editada no mês atual (vale deste mês em diante)
function applyItems(bill, rows) {
  const before = activeItems(bill, cur);
  if (!before.length && !rows.length) return;
  bill.items ??= [];
  for (const it of before) {
    if (rows.some((r) => r.id === it.id)) continue;
    if (it.start >= cur) bill.items = bill.items.filter((x) => x !== it);
    else it.end = shiftMonth(cur, -1);
  }
  for (const r of rows) {
    const it = r.id && bill.items.find((x) => x.id === r.id);
    if (!it) {
      bill.items.push({ id: uid(), name: r.name, start: cur, end: r.once ? cur : null, amounts: [{ from: cur, value: r.value }] });
      continue;
    }
    it.name = r.name;
    updateEnd(it, r.once);
    if (defaultAmount(it, cur) !== r.value) {
      it.amounts = it.amounts.filter((a) => a.from < cur);
      it.amounts.push({ from: cur, value: r.value });
    }
  }
  bill.updatedAt = now();
}

// vencimento e parcelas (valem para todos os meses da conta)
function applyMeta(b, due, inst) {
  let changed = false;
  if ((b.due ?? null) !== due) {
    if (due == null) delete b.due; else b.due = due;
    changed = true;
  }
  if (inst) {
    const first = shiftMonth(cur, -(inst.k - 1));
    const end = shiftMonth(first, inst.n - 1);
    if (!b.inst || b.inst.first !== first || b.inst.total !== inst.n || b.end !== end) {
      b.inst = { total: inst.n, first };
      b.end = end;
      changed = true;
    }
  } else if (b.inst) {
    if (b.end === shiftMonth(b.inst.first, b.inst.total - 1)) b.end = null;
    delete b.inst;
    changed = true;
  }
  if (changed) b.updatedAt = now();
}

$('dlgForm').addEventListener('submit', (ev) => {
  const fail = (msg) => { ev.preventDefault(); alert(msg); };
  const name = $('fName').value.trim();
  const cat = $('fCat').value;
  const rows = readItemRows();
  if (rows.some((r) => !r.name || r.value == null || Number.isNaN(r.value))) return fail('Cada item precisa de nome e valor (ex.: 49,90).');
  const value = rows.length ? null : parseMoney($('fAmount').value);
  if (!name || Number.isNaN(value)) return fail('Confira o nome e o valor (ex.: 1.250,00).');
  const due = parseIntField($('fDue').value, 1, 31);
  if (Number.isNaN(due)) return fail('O dia do vencimento vai de 1 a 31.');
  let inst = null;
  if ($('fInst').checked) {
    const n = parseIntField($('fInstTotal').value, 1, 360);
    const k = parseIntField($('fInstCur').value || '1', 1, 360);
    if (n == null || Number.isNaN(n) || Number.isNaN(k) || k > n) return fail('Confira as parcelas: a parcela deste mês não pode passar do total (ex.: 3 de 12).');
    inst = { k, n };
  }
  const note = $('fNote').value.trim();
  const paidValue = parseMoney($('fPaidValue').value);
  if (Number.isNaN(paidValue)) return fail('Confira o valor pago (ex.: 152,30).');

  const editing = editingId && billById(editingId);
  withUndo(editing ? `${name}: alterações salvas` : `${name}: conta criada`, () => {
    let bill = editing;
    if (!bill) {
      let id = slug(name), i = 2;
      while (data.bills.some((b) => b.id === id)) id = slug(name) + i++;
      bill = { id, name, cat, start: cur, end: null, order: nextOrder(), amounts: [{ from: cur, value }], updatedAt: now() };
      if (rows.length) { bill.items = []; applyItems(bill, rows); }
      data.bills.push(bill);
    } else if (rows.length || activeItems(bill, cur).length) {
      bill.name = name;
      bill.cat = cat;
      applyItems(bill, rows);
      if (!rows.length) {
        // tirou todos os itens: volta a ser um valor único, a partir deste mês
        bill.amounts = bill.amounts.filter((a) => a.from < cur);
        bill.amounts.push({ from: cur, value });
      }
      bill.updatedAt = now();
    } else {
      if (bill.name !== name || bill.cat !== cat) {
        bill.name = name;
        bill.cat = cat;
        bill.updatedAt = now();
      }
      if (value !== amountFor(bill, cur) || $('fDefault').checked) {
        if ($('fDefault').checked) {
          // novo valor padrão a partir deste mês; meses anteriores mantêm o valor antigo
          bill.amounts = bill.amounts.filter((a) => a.from < cur);
          bill.amounts.push({ from: cur, value });
          bill.updatedAt = now();
          for (const [mk, m] of Object.entries(data.months)) {
            if (mk >= cur && m[bill.id] && 'amount' in m[bill.id]) {
              delete m[bill.id].amount;
              m[bill.id].updatedAt = now();
            }
          }
        } else {
          setEntry(cur, bill.id, { amount: value });
        }
      }
    }
    applyMeta(bill, due, inst);
    if (!inst) {
      const previousEnd = bill.end;
      updateEnd(bill, $('fOnce').checked);
      if (bill.end !== previousEnd) bill.updatedAt = now();
    }

    // observação e valor pago: só neste mês
    const e = entry(cur, bill.id);
    const patch = {};
    if ((e.note ?? '') !== note) patch.note = note || undefined;
    if ((e.paidValue ?? null) !== paidValue) patch.paidValue = paidValue ?? undefined;
    if (paidValue != null && !e.paid) { patch.paid = true; patch.paidAt = new Date().toISOString(); }
    if (Object.keys(patch).length) setEntry(cur, bill.id, patch);
  });
  persist();
  render();
});

$('dlgCancel').addEventListener('click', () => $('dlg').close());
$('dlgRemove').addEventListener('click', () => {
  const editing = editingId && billById(editingId);
  if (!editing) return;
  if (!confirm(`Remover "${editing.name}" a partir de ${monthLabel(cur)}? Os meses anteriores continuam com o histórico.`)) return;
  withUndo(`${editing.name}: removida`, () => {
    const end = shiftMonth(cur, -1);
    if (end < editing.start) editing.deleted = true;
    else editing.end = end;
    editing.updatedAt = now();
  });
  $('dlg').close();
  persist();
  render();
});
$('toastUndo').addEventListener('click', undo);

// ---------- navegação ----------
$('prev').addEventListener('click', () => { cur = shiftMonth(cur, -1); render(); });
$('next').addEventListener('click', () => { cur = shiftMonth(cur, 1); render(); });
$('today').addEventListener('click', () => { cur = monthKey(new Date()); render(); });
$('addBtn').addEventListener('click', () => openDialog(null));
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || reordering) return;
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
});

// ---------- resumo do ano ----------
const shortMoney = (n) => (n >= 1000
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
  const max = niceMax(Math.max(1, ...stats.map((s) => s.total)));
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
  const sum = (k) => round2(stats.reduce((a, s) => a + s[k], 0));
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
const num = (v) => (v == null ? '' : v.toFixed(2).replace('.', ','));
const cell = (c) => { const s = String(c ?? ''); return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function csvFor(months) {
  const rows = [['Mês', 'Grupo', 'Conta', 'Vence dia', 'Parcela', 'Valor previsto', 'Situação', 'Valor pago', 'Data do pagamento', 'Observação', 'Itens']];
  for (const mk of months) {
    const bills = activeBills(mk);
    for (const g of GRUPOS) {
      for (const b of sortBills(bills.filter((x) => x.cat === g), prefs.sort)) {
        const v = amountFor(b, mk), e = entry(mk, b.id), inc = g === 'Receitas';
        const k = instIndex(b, mk);
        rows.push([monthLabel(mk), g, b.name, b.due ?? '', k ? `${k} de ${b.inst.total}` : '', num(v),
          e.paid ? (inc ? 'Recebido' : 'Pago') : (inc ? 'A receber' : 'A pagar'),
          e.paid ? num(e.paidValue ?? v) : '',
          e.paid && e.paidAt ? new Date(e.paidAt).toLocaleDateString('pt-BR') : '',
          e.note ?? '',
          activeItems(b, mk).map((i) => `${i.name} ${num(defaultAmount(i, mk))}`).join(' | ')]);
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

// ---------- backup em arquivo ----------
$('exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `contas-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (!Array.isArray(imported.bills) || typeof imported.months !== 'object') throw new Error('arquivo inválido');
    if (!confirm('Substituir todos os dados deste aparelho pelos do backup?')) return;
    // marca tudo como recente para o backup prevalecer também na sincronização
    const t = now();
    for (const b of imported.bills) b.updatedAt = t;
    for (const m of Object.values(imported.months)) for (const e of Object.values(m)) e.updatedAt = t;
    // contas que existiam aqui e não estão no backup somem também no outro aparelho
    for (const b of data.bills) {
      if (!imported.bills.some((x) => x.id === b.id)) imported.bills.push({ ...b, deleted: true, updatedAt: t });
    }
    data = imported;
    hideToast();
    persist();
    render();
  } catch (e) {
    alert('Não foi possível importar: ' + e.message);
  }
});

// ---------- sincronização (arquivo contas.json num repositório privado do GitHub) ----------
const SYNC_KEY = 'contas-sync';
const SYNC_FILE = 'contas.json';
let syncCfg = readJSON(SYNC_KEY);
let syncTimer = null, syncBusy = false, syncAgain = false;

function writeSyncCfg(c) {
  try { c ? localStorage.setItem(SYNC_KEY, JSON.stringify(c)) : localStorage.removeItem(SYNC_KEY); } catch {}
  syncCfg = c;
}

const b64encode = (s) => {
  let bin = '';
  for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin);
};
const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

async function ghFetch(path, cfg, opts = {}) {
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      ...opts,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new Error('sem internet');
  }
  return res;
}
function ghError(res) {
  const msg = {
    401: 'token inválido ou expirado',
    403: 'o token não tem permissão de escrita (Contents: Read and write)',
    404: 'repositório não encontrado ou fora do acesso do token',
  }[res.status] || `erro ${res.status} no GitHub`;
  const e = new Error(msg);
  e.status = res.status;
  return e;
}

async function pullRemote() {
  const res = await ghFetch(`/contents/${SYNC_FILE}`, syncCfg);
  if (res.status === 404) return null; // repositório já validado ao conectar: arquivo ainda não existe
  if (!res.ok) throw ghError(res);
  const j = await res.json();
  return { data: JSON.parse(b64decode(j.content)), sha: j.sha };
}
async function pushRemote(d, sha) {
  const body = { message: `Atualiza contas (${new Date().toLocaleString('pt-BR')})`, content: b64encode(JSON.stringify(d, null, 1)) };
  if (sha) body.sha = sha;
  const res = await ghFetch(`/contents/${SYNC_FILE}`, syncCfg, { method: 'PUT', body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) return false; // outro aparelho salvou antes: junta de novo
  if (!res.ok) throw ghError(res);
  return true;
}

function setSyncStatus(text, cls = '') {
  const el = $('syncStatus');
  el.textContent = text;
  el.className = 'sync-pill ' + cls;
}
function showIdleStatus() {
  if (!syncCfg) return setSyncStatus('não sincronizado');
  if (syncCfg.lastOk) {
    const t = new Date(syncCfg.lastOk).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    setSyncStatus(`sincronizado ${t}`, 'ok');
  } else setSyncStatus('conectado');
}

function scheduleSync(delay = 1500) {
  if (!syncCfg) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

async function syncNow() {
  if (!syncCfg) return;
  if (syncBusy) { syncAgain = true; return; }
  syncBusy = true;
  setSyncStatus('sincronizando…', 'busy');
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const remote = await pullRemote();
      const merged = mergeData(data, remote?.data);
      if (canon(merged) !== canon(data)) {
        data = merged;
        saveLocal();
        if (!reordering) render(); // não mexe na lista no meio de um arraste
      }
      if (remote && canon(merged) === canon(remote.data)) break; // nada novo para enviar
      if (await pushRemote(merged, remote?.sha)) break;
    }
    writeSyncCfg({ ...syncCfg, lastOk: now() });
    showIdleStatus();
  } catch (e) {
    setSyncStatus(`erro: ${e.message}`, 'err');
    $('syncStatus').title = `Não sincronizou: ${e.message}. Toque para tentar de novo.`;
  } finally {
    syncBusy = false;
    if (syncAgain) { syncAgain = false; scheduleSync(300); }
  }
}

function openSyncDialog() {
  const c = syncCfg || {};
  // no site do GitHub Pages (usuario.github.io) o usuário já vem do endereço
  const pagesUser = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  $('sOwner').value = c.owner || pagesUser;
  $('sRepo').value = c.repo || 'contas-dados';
  $('sToken').value = '';
  $('sToken').placeholder = c.token ? 'token salvo — cole outro só para trocar' : 'github_pat_…';
  $('syncInfo').textContent = c.token
    ? `Conectado a ${c.owner}/${c.repo}. As mudanças são enviadas sozinhas e o app busca as dos outros aparelhos ao abrir e a cada minuto.`
    : 'Conecte cada celular ao mesmo repositório privado do GitHub para manter tudo igual.';
  $('syncHelp').open = !c.token;
  $('syncDisconnect').hidden = !c.token;
  $('syncDlg').showModal();
}

$('syncBtn').addEventListener('click', openSyncDialog);
$('syncStatus').addEventListener('click', () => (syncCfg ? syncNow() : openSyncDialog()));
$('syncCancel').addEventListener('click', () => $('syncDlg').close());
$('syncDisconnect').addEventListener('click', () => {
  if (!confirm('Desconectar este aparelho? Os dados continuam salvos aqui, só param de sincronizar.')) return;
  writeSyncCfg(null);
  showIdleStatus();
  $('syncDlg').close();
});
$('syncForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const cfg = {
    owner: $('sOwner').value.trim(),
    repo: $('sRepo').value.trim(),
    token: $('sToken').value.trim() || syncCfg?.token,
  };
  if (!cfg.owner || !cfg.repo || !cfg.token) return alert('Preencha usuário, repositório e token.');
  $('syncConnect').disabled = true;
  $('syncConnect').textContent = 'Conectando…';
  try {
    const res = await ghFetch('', cfg);
    if (!res.ok) throw ghError(res);
    const repo = await res.json();
    if (!repo.private && !confirm('Esse repositório é PÚBLICO: qualquer pessoa veria suas contas. Usar mesmo assim?')) return;
    writeSyncCfg(cfg);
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

// ---------- início ----------
(async () => {
  $('fCat').replaceChildren(...GRUPOS.map((g) => new Option(g, g)));
  applyTheme();
  data = await store.load();
  if (!data) {
    data = seed();
    saveLocal();
  }
  render();
  showIdleStatus();
  if (syncCfg) syncNow();
  // no navegador do celular: permite instalar e abrir sem internet
  if (!window.api && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
