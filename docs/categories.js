'use strict';
// Categorias econômicas (para que o dinheiro foi usado), independentes do grupo de pagamento.
(function (root) {
  const C = root.ContasCore ?? require('./finance-core.js');
  const T = [
    ['moradia', 'Moradia', ['Aluguel', 'Condomínio', 'Manutenção']],
    ['servicos', 'Serviços essenciais', ['Água', 'Energia', 'Gás', 'Internet', 'Telefone']],
    ['alimentacao', 'Alimentação', ['Supermercado', 'Refeições fora', 'Delivery e lanches', 'Outras']],
    ['transporte', 'Transporte', ['Combustível', 'Financiamento do veículo', 'Manutenção', 'Estacionamento', 'Transporte público e aplicativo']],
    ['dividas', 'Dívidas e compromissos', ['Empréstimos', 'Acordos', 'Juros e tarifas']],
    ['saude', 'Saúde e esporte', ['Academia', 'Consultas', 'Medicamentos', 'Outros']],
    ['lazer', 'Lazer', ['Eventos', 'Passeios', 'Entretenimento']],
    ['viagem', 'Viagem', ['Passagens', 'Hospedagem', 'Ingressos']],
    ['assinaturas', 'Assinaturas', ['Streaming', 'Software', 'Serviços digitais']],
    ['educacao', 'Educação', ['Faculdade', 'Cursos', 'Materiais', 'Certificações']],
    ['casa', 'Casa e compras', ['Eletrodomésticos', 'Utensílios', 'Limpeza', 'Outros']],
    ['pet', 'Pet', ['Ração', 'Veterinário', 'Outros']],
    ['pessoal', 'Compras pessoais e presentes', ['Vestuário', 'Presentes', 'Demais', 'Higiene e cuidados pessoais']],
    ['tributos', 'Tributos e taxas', ['DAS', 'Outras taxas']],
    ['outros', 'Outros', ['Imprevistos']],
    [C.NONE, 'Não classificado', []],
  ];
  const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const slug = (s) => plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

  // IDs estáveis: iguais em qualquer aparelho, para a sincronização não duplicar
  function defaults() {
    const out = [];
    T.forEach(([id, name, subs], i) => {
      out.push({ id, name, parentId: null, order: i * 100 });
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
  // categoria contém a outra? (ela mesma ou a mãe dela; null = todas)
  const contains = (data, outer, id) => outer == null || outer === id || rootOf(data, id) === outer;

  // o que costuma vir junto na compra do mês; um orçamento pode cobrir tudo com um limite só
  const HOUSEHOLD = ['alimentacao', 'casa.limpeza', 'pessoal.higiene-e-cuidados-pessoais'];

  const RULES = [
    [/desodorante|shampoo|sabonete|creme dental|pasta de dente|papel higienico|absorvente|cuidados pessoais/, 'pessoal.higiene-e-cuidados-pessoais'],
    [/detergente|amaciante|desinfetante|sabao|produtos? de limpeza/, 'casa.limpeza'], [/imprevisto/, 'outros.imprevistos'],
    [/atacad|supermerc|mercad|hortifruti|assai|carrefour|sacolao|acougue/, 'alimentacao.supermercado'],
    [/ifood|delivery|lanche|pizza|hamburg/, 'alimentacao.delivery-e-lanches'],
    [/restaurante|almoco|jantar|padaria|churrascaria/, 'alimentacao.refeicoes-fora'],
    [/posto|gasolina|combustivel|etanol/, 'transporte.combustivel'],
    [/uber|\b99\b|onibus|metro\b/, 'transporte.transporte-publico-e-aplicativo'],
    [/spotify|netflix|youtube|ytb|disney|hbo|prime video|globoplay/, 'assinaturas.streaming'],
    [/chatgpt|claude|icloud|google (one|pay|play)|microsoft|office/, 'assinaturas.software'], [/pedagio/, 'transporte'], [/recarga/, 'servicos.telefone'],
    [/academia|crossfit/, 'saude.academia'], [/farmacia|drogaria|remedio/, 'saude.medicamentos'],
    [/emprestimo/, 'dividas.emprestimos'], [/acordo/, 'dividas.acordos'],
    [/aluguel/, 'moradia.aluguel'], [/condominio/, 'moradia.condominio'],
    [/energia|\bluz\b/, 'servicos.energia'], [/\bagua\b/, 'servicos.agua'], [/internet|fibra/, 'servicos.internet'],
    [/celular|telefone/, 'servicos.telefone'], [/\bgas\b/, 'servicos.gas'],
    [/faculdade|mensalidade/, 'educacao.faculdade'], [/\bcurso/, 'educacao.cursos'],
    [/racao/, 'pet.racao'], [/veterinari|petshop|pet shop/, 'pet.veterinario'], [/\bdas\b/, 'tributos.das'],
  ];
  // Só uma sugestão: nada é classificado sem confirmação. O histórico confirmado vale mais que as regras.
  // Nome da conta agrupadora vem antes: em "Gasolina", o item "Show" é combustível.
  function suggest(data, name, store, parentName) {
    const active = byId(data);
    const byRule = (keys) => {
      for (const [re, id] of RULES) {
        const c = active.get(id);
        if (keys.some((k) => re.test(k)) && c && !c.archived && !c.deleted) return id;
      }
      return null;
    };
    const fromParent = parentName && byRule([plain(parentName)]);
    if (fromParent) return { catId: fromParent, why: `pela conta “${parentName}”` };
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
    const id = byRule(keys);
    return id ? { catId: id, why: 'pelo nome' } : null;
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

  // mercado e combustível nunca são iguais aos do mês anterior: valem só no mês em que foram lançados
  const MONTH_ONLY = { 'alimentacao.supermercado': 'Compra de mercado', 'transporte.combustivel': 'Abastecimento' };
  const monthOnly = (catId) => MONTH_ONLY[catId] ?? null;

  const api = { HOUSEHOLD, monthOnly, defaults, byId, rootOf, label, contains, suggest, tree, classify, slug, plain };
  root.ContasCategories = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
