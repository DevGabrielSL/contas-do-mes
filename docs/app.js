'use strict';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const GRUPOS = ['Receitas', 'Moradia e serviços', 'Compromissos fixos', 'Compras e manutenção', 'Assinaturas'];
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const { mergeData, canon } = window.ContasMerge;
const now = () => Date.now();
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- meses (chave "AAAA-MM") ----------
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function shiftMonth(mk, delta) {
  const [y, m] = mk.split('-').map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}
function monthLabel(mk) {
  const [y, m] = mk.split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}

// ---------- dados iniciais ----------
// O app começa vazio: as contas de cada pessoa vêm da sincronização (repositório privado)
// ou são criadas no próprio aparelho. Nada pessoal fica neste código público.
function seed() {
  return { version: 1, bills: [], months: {} };
}

// ---------- armazenamento local ----------
const store = window.api ?? {
  load: async () => JSON.parse(localStorage.getItem('contas') || 'null'),
  save: async (d) => localStorage.setItem('contas', JSON.stringify(d)),
  openFolder: async () => {},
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
  data.months[mk][id] = { ...entry(mk, id), ...patch, updatedAt: now() };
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
const uid = () => Math.random().toString(36).slice(2, 10);
function parseMoney(s) {
  s = String(s).replace(/R\$|\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'conta';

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
const RING_LEN = 2 * Math.PI * 30;
let filter = 'all';

function render() {
  $('monthTitle').textContent = monthLabel(cur);
  $('today').hidden = cur === monthKey(new Date());

  const bills = activeBills(cur);
  let income = 0, total = 0, paid = 0, nPaid = 0, nExp = 0, nMissing = 0;
  for (const b of bills) {
    const v = amountFor(b, cur);
    const isPaid = !!entry(cur, b.id).paid;
    if (b.cat === 'Receitas') { income += v ?? 0; continue; }
    nExp++;
    if (v == null) nMissing++;
    total += v ?? 0;
    if (isPaid) { paid += v ?? 0; nPaid++; }
  }
  const balance = income - total;
  const hasIncome = bills.some((b) => b.cat === 'Receitas');
  $('sIncome').parentElement.hidden = !hasIncome;
  $('sBalance').parentElement.hidden = !hasIncome;
  $('sIncome').textContent = brl.format(income);
  $('sTotal').textContent = brl.format(total);
  $('sPaid').textContent = brl.format(paid);
  $('sLeft').textContent = brl.format(total - paid);
  $('sBalance').textContent = brl.format(balance);
  $('sBalance').classList.toggle('neg', balance < 0);

  const pct = nExp ? nPaid / nExp : 0;
  $('ringFg').style.strokeDashoffset = String(RING_LEN * (1 - pct));
  $('ringPct').textContent = `${Math.round(pct * 100)}%`;
  $('progressLabel').textContent = !nExp ? 'Nenhuma conta neste mês'
    : nPaid === nExp ? 'Tudo pago neste mês 🎉'
    : `${nPaid} de ${nExp} contas pagas` + (nMissing ? ` · ${nMissing} sem valor` : '');

  const isPaidBill = (b) => !!entry(cur, b.id).paid;
  $('cAll').textContent = bills.length;
  $('cOpen').textContent = bills.filter((b) => !isPaidBill(b)).length;
  $('cPaid').textContent = bills.filter(isPaidBill).length;
  for (const t of document.querySelectorAll('.tabs button')) t.classList.toggle('active', t.dataset.filter === filter);

  const shown = bills.filter((b) => filter === 'all' || (filter === 'paid') === isPaidBill(b));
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
      : filter === 'open' ? ['Tudo pago! 🎉', 'Nenhuma conta pendente neste mês.']
      : ['Nada pago ainda', 'As contas marcadas aparecem aqui.'];
    list.innerHTML = `<div class="empty"><strong>${msg[0]}</strong>${msg[1]}</div>`;
    return;
  }
  for (const g of GRUPOS) {
    const all = bills.filter((b) => b.cat === g);
    const items = shown.filter((b) => b.cat === g);
    if (!items.length) continue;
    const sum = (arr) => arr.reduce((s, b) => s + (amountFor(b, cur) ?? 0), 0);
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.style.setProperty('--c', CAT_STYLE[g].c);
    sec.innerHTML = `<div class="group-head"><span class="dot"></span><h2></h2><small></small></div><div class="card-list"></div>`;
    sec.querySelector('h2').textContent = g;
    sec.querySelector('small').textContent =
      `${all.filter(isPaidBill).length}/${all.length} · ${brl.format(sum(all))}`;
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
  wrap.className = 'bill-wrap' + (expanded.has(b.id) && items.length ? ' open' : '');
  const row = document.createElement('div');
  row.className = 'bill' + (e.paid ? ' paid' : '');
  row.innerHTML = `
    <div class="cat-icon">${CAT_STYLE[b.cat]?.icon ?? ''}</div>
    <div class="info"><span class="name"></span><small></small></div>
    <button class="amount" title="Alterar valor"></button>
    <label class="check"><input type="checkbox"><span class="box">${CHECK_SVG}</span></label>`;
  wrap.append(row);

  row.querySelector('.name').textContent = b.name;
  const sub = row.querySelector('small');
  const verb = isIncome ? 'Recebido' : 'Pago';
  if (e.paid) {
    sub.textContent = e.paidAt ? `${verb} em ${new Date(e.paidAt).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}` : verb;
    sub.className = 'done';
  } else if (v == null) {
    sub.textContent = 'Valor a conferir';
    sub.className = 'warn';
  } else {
    sub.textContent = isIncome ? 'A receber' : 'A pagar';
  }
  if (items.length) {
    const tag = document.createElement('span');
    tag.className = 'items-tag';
    tag.innerHTML = `${items.length} itens <svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`;
    sub.append(tag);
  }

  const amt = row.querySelector('.amount');
  amt.textContent = v == null ? 'definir' : brl.format(v);
  amt.classList.toggle('missing', v == null);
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
    edit.textContent = 'Editar itens';
    edit.addEventListener('click', () => openDialog(b));
    list.append(edit);
    wrap.append(list);
  }

  const cb = row.querySelector('input');
  cb.checked = !!e.paid;
  cb.setAttribute('aria-label', `${isIncome ? 'Recebido' : 'Pago'}: ${b.name}`);
  cb.addEventListener('change', () => {
    setEntry(cur, b.id, { paid: cb.checked, paidAt: cb.checked ? new Date().toISOString() : null });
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

// ---------- diálogo nova/editar conta ----------
let editingId = null;
const fmtInput = (v) => (v == null ? '' : v.toFixed(2).replace('.', ','));

function addItemRow(it = null, value = null) {
  const row = document.createElement('div');
  row.className = 'item-row';
  if (it) row.dataset.id = it.id;
  row.innerHTML = `<input class="i-name" placeholder="Item" aria-label="Nome do item">
    <input class="i-val" inputmode="decimal" placeholder="0,00" aria-label="Valor do item">
    <button type="button" class="i-del" aria-label="Remover item"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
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
  $('fDefaultWrap').hidden = has || !editingId;
}

function openDialog(bill, focusAmount = false) {
  editingId = bill?.id ?? null;
  $('dlgTitle').textContent = bill ? `Editar · ${monthLabel(cur)}` : 'Nova conta';
  $('fName').value = bill?.name ?? '';
  $('fCat').value = bill?.cat ?? 'Compromissos fixos';
  $('fAmount').value = fmtInput(bill ? amountFor(bill, cur) : null);
  $('fDefault').checked = false;
  $('dlgRemove').hidden = !bill;
  $('itemsList').replaceChildren();
  const items = bill ? activeItems(bill, cur) : [];
  for (const it of items) addItemRow(it, defaultAmount(it, cur));
  updateItemsUI();
  $('dlg').showModal();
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
      bill.items.push({ id: uid(), name: r.name, start: cur, end: null, amounts: [{ from: cur, value: r.value }] });
      continue;
    }
    it.name = r.name;
    if (defaultAmount(it, cur) !== r.value) {
      it.amounts = it.amounts.filter((a) => a.from < cur);
      it.amounts.push({ from: cur, value: r.value });
    }
  }
  bill.updatedAt = now();
}

$('dlgForm').addEventListener('submit', (ev) => {
  const name = $('fName').value.trim();
  const cat = $('fCat').value;
  const rows = readItemRows();
  const badItem = rows.find((r) => !r.name || r.value == null || Number.isNaN(r.value));
  if (badItem) {
    ev.preventDefault();
    alert('Cada item precisa de nome e valor (ex.: 49,90).');
    return;
  }
  const value = rows.length ? null : parseMoney($('fAmount').value);
  if (!name || Number.isNaN(value)) {
    ev.preventDefault();
    alert('Confira o nome e o valor (ex.: 1.250,00).');
    return;
  }
  const editing = editingId && billById(editingId);
  if (!editing) {
    let id = slug(name), i = 2;
    while (data.bills.some((b) => b.id === id)) id = slug(name) + i++;
    const bill = { id, name, cat, start: cur, end: null, amounts: [{ from: cur, value }], updatedAt: now() };
    if (rows.length) { bill.items = []; applyItems(bill, rows); }
    data.bills.push(bill);
  } else if (rows.length || activeItems(editing, cur).length) {
    if (editing.name !== name || editing.cat !== cat) { editing.name = name; editing.cat = cat; }
    applyItems(editing, rows);
    if (!rows.length) {
      // tirou todos os itens: volta a ser um valor único, a partir deste mês
      editing.amounts = editing.amounts.filter((a) => a.from < cur);
      editing.amounts.push({ from: cur, value });
    }
    editing.updatedAt = now();
  } else {
    if (editing.name !== name || editing.cat !== cat) {
      editing.name = name;
      editing.cat = cat;
      editing.updatedAt = now();
    }
    if (value !== amountFor(editing, cur) || $('fDefault').checked) {
      if ($('fDefault').checked) {
        // novo valor padrão a partir deste mês; meses anteriores mantêm o valor antigo
        editing.amounts = editing.amounts.filter((a) => a.from < cur);
        editing.amounts.push({ from: cur, value });
        editing.updatedAt = now();
        for (const [mk, m] of Object.entries(data.months)) {
          if (mk >= cur && m[editing.id] && 'amount' in m[editing.id]) {
            delete m[editing.id].amount;
            m[editing.id].updatedAt = now();
          }
        }
      } else {
        setEntry(cur, editing.id, { amount: value });
      }
    }
  }
  persist();
  render();
});

$('dlgCancel').addEventListener('click', () => $('dlg').close());
$('dlgRemove').addEventListener('click', () => {
  const editing = editingId && billById(editingId);
  if (!editing) return;
  if (!confirm(`Remover "${editing.name}" a partir de ${monthLabel(cur)}? Os meses anteriores continuam com o histórico.`)) return;
  const end = shiftMonth(cur, -1);
  if (end < editing.start) editing.deleted = true;
  else editing.end = end;
  editing.updatedAt = now();
  $('dlg').close();
  persist();
  render();
});

// ---------- navegação ----------
$('prev').addEventListener('click', () => { cur = shiftMonth(cur, -1); render(); });
$('next').addEventListener('click', () => { cur = shiftMonth(cur, 1); render(); });
$('today').addEventListener('click', () => { cur = monthKey(new Date()); render(); });
$('addBtn').addEventListener('click', () => openDialog(null));
$('folderBtn').hidden = !window.api;
$('folderBtn').addEventListener('click', () => store.openFolder());
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
});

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
    persist();
    render();
  } catch (e) {
    alert('Não foi possível importar: ' + e.message);
  }
});

// ---------- sincronização (arquivo contas.json num repositório privado do GitHub) ----------
const SYNC_KEY = 'contas-sync';
const SYNC_FILE = 'contas.json';
let syncCfg = readSyncCfg();
let syncTimer = null, syncBusy = false, syncAgain = false;

function readSyncCfg() {
  try { return JSON.parse(localStorage.getItem(SYNC_KEY)); } catch { return null; }
}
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
        render();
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
    ? `Conectado a ${c.owner}/${c.repo}. As mudanças são enviadas sozinhas e o app busca as do outro aparelho ao abrir e a cada minuto.`
    : 'Conecte este aparelho ao mesmo repositório privado do GitHub nos dois lados (PC e celular) para manter tudo igual.';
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

document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(200); });
window.addEventListener('online', () => scheduleSync(200));
setInterval(() => { if (!document.hidden) syncNow(); }, 60000);

// ---------- início ----------
(async () => {
  $('fCat').replaceChildren(...GRUPOS.map((g) => new Option(g, g)));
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
