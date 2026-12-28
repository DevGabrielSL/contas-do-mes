'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const C = require('../docs/finance-core.js');
const M = require('../docs/merge.js');
const S = require('../docs/schema.js');
const Y = require('../docs/sync.js');
const { createStorage } = require('../storage.js');
const { bill, item, data } = require('./ajuda.js');
const eq = assert.equal;
const clone = (x) => JSON.parse(JSON.stringify(x));

const v1 = () => ({
  version: 1,
  bills: [
    { id: 'luz', name: 'Luz', cat: 'Moradia e serviços', start: '2030-01', end: null, amounts: [{ from: '2030-01', value: 100.1 }, { from: '2030-03', value: 120 }], due: 10, updatedAt: 5 },
    { id: 'grupo', name: 'Grupo', cat: 'Compromissos fixos', start: '2030-01', end: '2030-02', amounts: [{ from: '2030-01', value: 999 }], updatedAt: 6,
      items: [{ id: 'i1', name: 'A', start: '2030-01', end: null, amounts: [{ from: '2030-01', value: 29.7 }] }, { id: 'i2', name: 'B', start: '2030-01', end: '2030-01', amounts: [{ from: '2030-01', value: 0.1 }] }] },
    { id: 'tv', name: 'TV', cat: 'Compras e manutenção', start: '2030-01', end: '2030-03', inst: { total: 3, first: '2030-01' }, amounts: [{ from: '2030-01', value: 50 }], updatedAt: 7 },
    { id: 'fora', name: 'Fora', cat: 'Assinaturas', start: '2030-01', end: null, amounts: [{ from: '2030-01', value: 10 }], deleted: true, updatedAt: 8 },
    { id: 'vazia', name: 'Vazia', cat: 'Assinaturas', start: '2030-01', end: null, amounts: [{ from: '2030-01', value: null }] },
    { id: 'sal', name: 'Salário', cat: 'Receitas', start: '2030-01', end: null, amounts: [{ from: '2030-01', value: 1500 }], updatedAt: 9 },
  ],
  months: { '2030-01': { luz: { paid: true, paidAt: '2030-01-11T01:30:00.000Z', paidValue: 101.55, note: 'n', updatedAt: 20 }, tv: { amount: 55, updatedAt: 21 } } },
});

test('migração preserva tudo, confere mês a mês e é determinística', () => {
  const src = v1(), before = JSON.stringify(src);
  const { data: d } = S.migrate(src);
  eq(JSON.stringify(src), before);
  const r = S.reconcile(src, d);
  assert.ok(r.ok && r.rows.length > 20, JSON.stringify(r.rows.find((x) => !x.ok)));
  eq(M.canon(S.migrate(v1()).data), M.canon(d));
  eq(S.read(d).data, d); // já é v2: não converte de novo
  assert.throws(() => S.migrate(d));
  const e = d.months['2030-01'].luz;
  assert.deepEqual([e.paid, e.paidCents, e.note, e.paidAt], [true, 10155, 'n', '2030-01-10']);
  assert.ok(d.bills.find((b) => b.id === 'fora').deleted);
  assert.deepEqual(d.bills.find((b) => b.id === 'tv').inst, { total: 3, first: '2030-01' });
  assert.ok(C.monthLines(d, '2030-01').every((l) => l.catId === C.NONE));
  eq(d.bills.filter(C.isIncome).length, 1);
});

test('juntar um backup da v1 mais novo não apaga a classificação feita na v2', () => {
  const d = edit(S.migrate(v1()).data, (x) => { x.bills.find((b) => b.id === 'luz').cats = [{ from: '2030-01', catId: 'servicos.energia' }]; }, 50);
  const later = v1(); Object.assign(later.bills[0], { name: 'Luz nova', updatedAt: 99 });
  const luz = both(d, S.read(later).data).bills.find((b) => b.id === 'luz');
  assert.deepEqual([luz.name, luz.cats?.[0].catId], ['Luz nova', 'servicos.energia']);
});

test('conferência acusa diferença quando existe', () => {
  const d = S.migrate(v1()).data;
  d.bills.find((b) => b.id === 'luz').amounts[0].cents++;
  assert.ok(!S.reconcile(v1(), d).ok);
});

test('dados antigos inválidos não migram', () => {
  for (const bad of [null, {}, { bills: [], months: null }, { ...v1(), version: 9 }]) assert.throws(() => S.read(bad));
  const dup = v1(); dup.bills.push(dup.bills[0]);
  assert.throws(() => S.migrate(dup), /repetida/);
});

test('v2: versão futura e estrutura inválida são recusadas', () => {
  assert.ok(S.validate({ ...S.empty(), version: 3 }).future);
  eq(S.validate(S.empty()).errors.length, 0);
  assert.ok(S.validate({ ...S.empty(), bills: [bill('a', 1.5)] }).errors.length);
  assert.ok(S.validate({ ...S.empty(), bills: [bill('a', 1), bill('a', 1)] }).errors.length);
});

// ---------- junção ----------
const edit = (d, fn, now) => { const n = clone(d); fn(n); return M.stampChanges(d, n, now); };
const start = () => M.stampChanges(S.empty(), data({ bills: [bill('p', 0, { items: [item('a', 100), item('b', 200)] })] }), 1000);
const both = (a, b) => { const x = M.mergeData(a, b), y = M.mergeData(b, a); eq(M.canon(x), M.canon(y)); eq(M.canon(M.mergeData(x, b)), M.canon(x)); return x; };

test('edições simultâneas em coisas diferentes ficam todas', () => {
  const s = start();
  const a = edit(s, (d) => { d.bills[0].items[0].amounts = [{ from: '2030-01', cents: 111 }]; d.bills[0].name = 'novo'; }, 2000);
  const b = edit(s, (d) => { d.bills[0].items[1].cats = [{ from: '2030-01', catId: 'pet' }]; d.bills[0].due = 5; d.months['2030-01'] = { p: { paid: true } }; d.bills[0].items.push(item('c', 5)); }, 1999);
  const m = both(a, b), p = m.bills[0];
  assert.deepEqual([p.name, p.due, p.items.length, p.items[0].amounts[0].cents, p.items[1].cats[0].catId, m.months['2030-01'].p.paid], ['novo', 5, 3, 111, 'pet', true]);
});

test('mesmo campo: vale o mais recente; exclusão não ressuscita por edição', () => {
  const s = start();
  const a = edit(s, (d) => { d.bills[0].name = 'x'; }, 2000), b = edit(s, (d) => { d.bills[0].name = 'y'; }, 3000);
  eq(both(a, b).bills[0].name, 'y');
  const del = edit(s, (d) => { d.bills[0].items = d.bills[0].items.filter((i) => i.id !== 'a'); }, 2000);
  eq(del.bills[0].items.length, 2);
  const m = both(del, edit(s, (d) => { d.bills[0].items[0].name = 'editado'; }, 3000));
  assert.ok(m.bills[0].items[0].deleted);
  const back = edit(m, (d) => { delete d.bills[0].items[0].deleted; }, 4000);
  assert.ok(!both(back, m).bills[0].items[0].deleted);
});

test('desmarcar um campo também sincroniza; relógio atrasado não perde a edição', () => {
  const paid = edit(start(), (d) => { d.months['2030-01'] = { p: { paid: true, note: 'x' } }; }, 9000);
  const un = edit(paid, (d) => { d.months['2030-01'] = {}; }, 10); // relógio atrasado
  const m = both(paid, un);
  eq(m.months['2030-01'].p.paid, undefined);
  eq(m.months['2030-01'].p.note, undefined);
});

test('campos desconhecidos são preservados e v1 nunca mistura com v2', () => {
  const s = start();
  eq(M.mergeData({ ...s, futuro: { a: 1 } }, s).futuro.a, 1);
  assert.throws(() => M.mergeData(s, v1()));
});

test('junção aleatória converge para o mesmo resultado', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let k = 0; k < 60; k++) {
    const s = start();
    const devs = [s, s, s].map((d) => {
      let x = clone(d);
      for (let i = 0; i < 6; i++) x = edit(x, (y) => {
        const p = y.bills[0], it = p.items[rnd(p.items.length)];
        [() => { it.name = 'n' + rnd(9); }, () => { it.deleted = true; }, () => { delete it.deleted; }, () => { p.items.push(item('z' + rnd(4) + '-' + k + rnd(99999), rnd(50))); },
          () => { p.due = 1 + rnd(28); }, () => { (y.months['2030-0' + (1 + rnd(3))] ??= {}).p = { paid: !!rnd(2), cents: rnd(9) }; }][rnd(6)]();
      }, 1000 + rnd(5));
      return x;
    });
    const [a, b, c] = devs;
    eq(M.canon(M.mergeData(M.mergeData(a, b), c)), M.canon(M.mergeData(a, M.mergeData(c, b))));
  }
});

// ---------- sincronização com um GitHub de mentira ----------
function hub({ priv = true } = {}) {
  const files = {}; let n = 0;
  const h = { files, puts: 0, conflicts: 0, down: false, raw: null };
  const res = (status, body) => ({ status, ok: status < 300, json: async () => body });
  h.fetch = async (url, o = {}) => {
    if (h.down) throw new Error('rede');
    const f = url.split('/contents/')[1];
    if (!f) return res(200, { private: priv });
    if (o.method === 'PUT') {
      const b = JSON.parse(o.body);
      if (h.conflicts > 0) { h.conflicts--; return res(409, {}); }
      if ((files[f]?.sha) !== b.sha) return res(files[f] ? 409 : 422, {});
      files[f] = { content: b.content, sha: 's' + ++n }; h.puts++;
      return res(200, {});
    }
    return files[f] ? res(200, files[f]) : res(404, {});
  };
  h.read = () => JSON.parse(Buffer.from(files[Y.FILE].content, 'base64').toString());
  return h;
}
function device(h, d) {
  const dev = { d: clone(d), cfg: { owner: 'o', repo: 'r', token: 'segredo' } };
  dev.sync = async () => { const r = await Y.round({ cfg: dev.cfg, fetchFn: h.fetch, getData: () => dev.d, setData: (x) => { dev.d = x; }, sleep: async () => {} }); dev.cfg.seen = true; return r; };
  dev.edit = (fn) => { dev.d = edit(dev.d, fn); };
  return dev;
}

test('dois aparelhos: criam ao mesmo tempo, convergem e param de enviar', async () => {
  const h = hub(), a = device(h, start()), b = device(h, start());
  await a.sync(); await b.sync();
  a.edit((d) => d.bills.push(bill('novo-a', 1)));
  b.edit((d) => d.bills.push(bill('novo-b', 2)));
  for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); }
  eq(M.canon(a.d), M.canon(b.d));
  eq(a.d.bills.length, 3);
  const puts = h.puts;
  for (let i = 0; i < 10; i++) { await a.sync(); await b.sync(); }
  eq(h.puts, puts); // na v1 isto reenviava para sempre
  assert.ok(!JSON.stringify(h.read()).includes('segredo'));
});

test('conflito repetido: tenta de novo e, se esgotar, avisa em vez de dizer que deu certo', async () => {
  const h = hub(), a = device(h, start());
  h.conflicts = 3;
  eq((await a.sync()).sent, true);
  a.edit((d) => { d.bills[0].name = 'z'; });
  h.conflicts = 99;
  await assert.rejects(a.sync(), { code: 'conflito' });
  h.conflicts = 0;
  await a.sync();
  eq(h.read().bills[0].name, 'z');
});

test('offline guarda e envia uma vez só depois', async () => {
  const h = hub(), a = device(h, start());
  await a.sync();
  h.down = true;
  a.edit((d) => d.bills.push(bill('gasto', 5)));
  await assert.rejects(a.sync(), { code: 'offline' });
  a.d = clone(a.d); // fechou e abriu o app
  a.edit((d) => { d.months['2030-01'] = { gasto: { paid: true } }; });
  h.down = false;
  await a.sync();
  eq(h.read().bills.filter((b) => b.id === 'gasto').length, 1);
  eq(h.read().months['2030-01'].gasto.paid, true);
});

test('edição feita durante a sincronização não se perde', async () => {
  const h = hub(), a = device(h, start());
  await a.sync();
  const f = h.fetch; let once = true;
  a.edit((d) => { d.bills[0].name = 'um'; });
  h.fetch = async (u, o) => { const r = await f(u, o); if (o?.method === 'PUT' && once) { once = false; a.edit((d) => { d.bills[0].due = 9; }); } return r; };
  await a.sync(); await a.sync();
  assert.deepEqual([h.read().bills[0].name, h.read().bills[0].due], ['um', 9]);
});

test('nuvem danificada, futura, sumida ou pública bloqueia sem gravar', async () => {
  const h = hub(), a = device(h, start());
  await a.sync();
  const good = h.files[Y.FILE], put = (x) => { h.files[Y.FILE] = { sha: 'q', content: Buffer.from(x).toString('base64') }; };
  const before = M.canon(a.d), puts = h.puts;
  put('{quebrado'); await assert.rejects(a.sync(), { code: 'invalido' });
  put(JSON.stringify(v1())); await assert.rejects(a.sync(), { code: 'invalido' });
  put(JSON.stringify({ ...a.d, version: 3 })); await assert.rejects(a.sync(), { code: 'futuro' });
  delete h.files[Y.FILE]; await assert.rejects(a.sync(), { code: 'sumiu' });
  eq(h.puts, puts); eq(M.canon(a.d), before);
  h.files[Y.FILE] = good; await a.sync();
  const p = hub({ priv: false });
  await assert.rejects(device(p, start()).sync(), { code: 'publico' });
  eq(p.puts, 0);
});

test('o arquivo da v1 nunca é gravado pela v2', async () => {
  const h = hub(), a = device(h, start());
  h.files[Y.FILE_V1] = { sha: 'antigo', content: 'x' };
  await a.sync();
  assert.deepEqual(h.files[Y.FILE_V1], { sha: 'antigo', content: 'x' });
});

// ---------- arquivo no Windows ----------
test('arquivo local: ausente, danificado, recuperação e cópia preservada', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contas-teste-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const st = createStorage(dir), f = path.join(dir, 'contas-v2.json');
  eq(st.load().status, 'missing');
  fs.writeFileSync(path.join(dir, 'contas.json'), JSON.stringify(v1()));
  eq(st.loadV1().status, 'ok');
  st.save({ version: 2, n: 1 }); st.save({ version: 2, n: 2 });
  eq(st.load().data.n, 2);
  fs.writeFileSync(f, '{"version":2,');
  const r = st.load();
  eq(r.status, 'corrupt'); eq(r.backup.n, 1);
  st.save(r.backup);
  eq(st.load().data.n, 1);
  assert.ok(fs.readdirSync(dir).some((x) => x.includes('danificado')));
  assert.throws(() => st.save(null));
  fs.unlinkSync(f);
  eq(st.load().status, 'corrupt'); // sumiu, mas há cópia: não é app novo
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'contas.json'))), v1());
});
