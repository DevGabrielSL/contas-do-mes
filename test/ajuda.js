'use strict';
// Dados 100% fictícios. Nunca coloque valores reais aqui: o repositório é público.
const S = require('../docs/schema.js');
const bill = (id, cents, o = {}) => ({ id, name: id, group: 'Compromissos fixos', start: '2030-01', end: null, amounts: cents === undefined ? [] : [{ from: o.start ?? '2030-01', cents }], ...o });
const item = (id, cents, o = {}) => { const { group, ...x } = bill(id, cents, o); return x; };
const data = (o = {}) => Object.assign(S.empty(), o);
const income = (id, cents, o = {}) => bill(id, cents, { group: 'Receitas', nature: 'fixa', ...o });
const budget = (id, catId, cents, o = {}) => ({ id, name: id, catId, from: '2030-01', to: null, limits: [{ from: '2030-01', cents }], project: true, ...o });
module.exports = { bill, item, data, income, budget, asOf: new Date(2030, 0, 10, 12) };
