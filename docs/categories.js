'use strict';
// Categorias econômicas (para que o dinheiro foi usado), independentes do grupo de pagamento.
(function (root) {
  const C = root.ContasCore ?? require('./finance-core.js');
  const T = [
    ['moradia', 'Moradia', '#60a5fa', ['Aluguel', 'Condomínio', 'Manutenção']],
    ['servicos', 'Serviços essenciais', '#38bdf8', ['Água', 'Energia', 'Gás', 'Internet', 'Telefone']],
    ['alimentacao', 'Alimentação', '#fb923c', ['Supermercado', 'Refeições fora', 'Delivery e lanches', 'Outras']],
    ['transporte', 'Transporte', '#a78bfa', ['Combustível', 'Financiamento do veículo', 'Manutenção', 'Estacionamento', 'Transporte público e aplicativo']],
    ['dividas', 'Dívidas e compromissos', '#f87171', ['Empréstimos', 'Acordos', 'Juros e tarifas']],
    ['saude', 'Saúde e esporte', '#34d399', ['Academia', 'Consultas', 'Medicamentos', 'Outros']],
    ['lazer', 'Lazer', '#f472b6', ['Eventos', 'Passeios', 'Entretenimento']],
    ['viagem', 'Viagem', '#22d3ee', ['Passagens', 'Hospedagem', 'Ingressos']],
    ['assinaturas', 'Assinaturas', '#e879f9', ['Streaming', 'Software', 'Serviços digitais']],
    ['educacao', 'Educação', '#818cf8', ['Faculdade', 'Cursos', 'Materiais', 'Certificações']],
    ['casa', 'Casa e compras', '#4ade80', ['Eletrodomésticos', 'Utensílios', 'Limpeza', 'Outros']],
    ['pet', 'Pet', '#fbbf24', ['Ração', 'Veterinário', 'Outros']],
    ['pessoal', 'Compras pessoais e presentes', '#fda4af', ['Vestuário', 'Presentes', 'Demais']],
    ['tributos', 'Tributos e taxas', '#94a3b8', ['DAS', 'Outras taxas']],
    ['outros', 'Outros', '#a8a29e', []],
    [C.NONE, 'Não classificado', '#8a92a3', []],
  ];
  const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const slug = (s) => plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

  // IDs estáveis: iguais em qualquer aparelho, para a sincronização não duplicar
  function defaults() {
    const out = [];
    T.forEach(([id, name, color, subs], i) => {
      out.push({ id, name, color, parentId: null, order: i * 100 });
      subs.forEach((s, j) => out.push({ id: `${id}.${slug(s)}`, name: s, parentId: id, order: i * 100 + j + 1 }));
    });
    return out;
  }

  const byId = (data) => new Map(data.categories.map((c) => [c.id, c]));
  const rootOf = (data, id) => {
    const m = byId(data);
    const c = m.get(id);
    if (!c) return C.NONE;
    return c.parentId && m.has(c.parentId) ? c.parentId : c.id;
  };
  function label(data, id) {
    const m = byId(data);
    const c = m.get(id) ?? m.get(C.NONE);
    const p = c?.parentId && m.get(c.parentId);
    return p ? `${p.name} › ${c.name}` : c?.name ?? 'Não classificado';
  }
  const color = (data, id) => byId(data).get(rootOf(data, id))?.color ?? '#8a92a3';
  // categoria contém a outra? (ela mesma ou a mãe dela; null = todas)
  const contains = (data, outer, id) => outer == null || outer === id || rootOf(data, id) === outer;

  const RULES = [
    [/atacad|supermerc|mercad|hortifruti|assai|carrefour|sacolao|acougue/, 'alimentacao.supermercado'],
    [/ifood|delivery|lanche|pizza|hamburg/, 'alimentacao.delivery-e-lanches'],
    [/restaurante|almoco|jantar|padaria|churrascaria/, 'alimentacao.refeicoes-fora'],
    [/posto|gasolina|combustivel|etanol/, 'transporte.combustivel'],
    [/uber|\b99\b|onibus|metro\b/, 'transporte.transporte-publico-e-aplicativo'],
    [/spotify|netflix|youtube|ytb|disney|hbo|prime video|globoplay/, 'assinaturas.streaming'],
    [/academia|crossfit/, 'saude.academia'], [/farmacia|drogaria|remedio/, 'saude.medicamentos'],
    [/emprestimo/, 'dividas.emprestimos'], [/acordo/, 'dividas.acordos'],
    [/aluguel/, 'moradia.aluguel'], [/condominio/, 'moradia.condominio'],
    [/energia|\bluz\b/, 'servicos.energia'], [/\bagua\b/, 'servicos.agua'], [/internet|fibra/, 'servicos.internet'],
    [/celular|telefone/, 'servicos.telefone'], [/\bgas\b/, 'servicos.gas'],
    [/faculdade|mensalidade/, 'educacao.faculdade'], [/\bcurso/, 'educacao.cursos'],
    [/racao/, 'pet.racao'], [/veterinari|petshop|pet shop/, 'pet.veterinario'], [/\bdas\b/, 'tributos.das'],
  ];
  // Só uma sugestão: nada é classificado sem confirmação. O histórico confirmado vale mais que as regras.
  function suggest(data, name, store) {
    const keys = [store, name].map(plain).filter(Boolean);
    const votes = new Map();
    for (const b of C.alive(data.bills)) {
      if (C.isIncome(b)) continue;
      for (const x of [b, ...C.alive(b.items)]) {
        const cat = x.cats?.at(-1)?.catId;
        if (!cat || cat === C.NONE) continue;
        if (keys.includes(plain(x.name)) || (x.store && keys.includes(plain(x.store)))) votes.set(cat, (votes.get(cat) || 0) + 1);
      }
    }
    if (votes.size === 1) return { catId: [...votes.keys()][0], why: 'mesmo nome já classificado' };
    if (votes.size > 1) return null; // histórico ambíguo: não arrisca
    const active = byId(data);
    for (const [re, id] of RULES) {
      const c = active.get(id);
      if (keys.some((k) => re.test(k)) && c && !c.archived && !c.deleted) return { catId: id, why: 'pelo nome' };
    }
    return null;
  }

  // lista para os seletores: principal seguida das subcategorias
  function tree(data, { archived = false } = {}) {
    const ok = data.categories.filter((c) => !c.deleted && (archived || !c.archived)).sort(C.byOrder);
    return ok.filter((c) => !c.parentId).map((c) => ({ ...c, subs: ok.filter((s) => s.parentId === c.id) }));
  }

  // Muda a classificação. scope: 'mes' (só a ocorrência), 'frente' (deste mês em diante), 'tudo'.
  function classify(data, mk, billId, itemId, catId, scope) {
    const bill = data.bills.find((b) => b.id === billId);
    const x = itemId ? bill?.items?.find((i) => i.id === itemId) : bill;
    if (!x) return;
    const slot = (month, create) => {
      const ms = data.months;
      if (create) { ms[month] ??= {}; ms[month][billId] ??= {}; }
      const e = ms[month]?.[billId];
      if (!e || !itemId) return e;
      if (create) { e.items ??= {}; e.items[itemId] ??= {}; }
      return e.items?.[itemId];
    };
    if (scope === 'mes') { slot(mk, true).catId = catId; return; }
    x.cats = scope === 'tudo' ? [{ from: x.start, catId }] : C.setFrom(x.cats, mk, { catId });
    for (const month of Object.keys(data.months)) {
      if (scope === 'tudo' || month >= mk) { const s = slot(month, false); if (s) delete s.catId; }
    }
  }

  const api = { defaults, byId, rootOf, label, color, contains, suggest, tree, classify, slug, plain };
  root.ContasCategories = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
