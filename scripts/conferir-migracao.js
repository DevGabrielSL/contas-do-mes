'use strict';
// Ensaio da migração: lê uma cópia do contas.json (v1), converte na memória e compara
// todos os meses. Não grava nem envia nada. Uso: npm run conferir -- caminho/contas.json [--valores]
// Sem --valores, não mostra nenhum valor nem nome. Não coloque a cópia dentro deste repositório.
const fs = require('fs');
const crypto = require('crypto');
const S = require('../docs/schema.js');
const M = require('../docs/merge.js');

const [file, flag] = process.argv.slice(2);
if (!file) { console.error('Informe o caminho da cópia do contas.json.'); process.exit(2); }
const text = fs.readFileSync(file);
const v1 = JSON.parse(text);
console.log('Impressão do arquivo (sha256):', crypto.createHash('sha256').update(text).digest('hex').slice(0, 16));
const check = S.validateV1(v1);
if (check.errors.length) { console.error('Problemas:', check.errors.length); if (flag) console.error(check.errors.join('\n')); process.exit(1); }
const { data, warnings } = S.migrate(v1);
const r = S.reconcile(v1, data);
const same = M.canon(S.migrate(JSON.parse(text)).data) === M.canon(data);
console.log(`Contas: ${v1.bills.length} antes, ${data.bills.length} depois (${data.bills.filter((b) => b.deleted).length} removidas)`);
console.log(`Itens: ${v1.bills.flatMap((b) => b.items || []).length} antes, ${data.bills.flatMap((b) => b.items || []).length} depois`);
console.log(`Meses conferidos: ${r.rows.length}, com diferença: ${r.rows.filter((x) => !x.ok).length}`);
console.log(`Repetir dá o mesmo resultado: ${same ? 'sim' : 'NÃO'}`);
console.log(`Avisos: ${warnings.length}`);
if (flag === '--valores') {
  for (const x of r.rows) console.log(x.mk, x.ok ? 'ok ' : 'DIF', (x.before.total / 100).toFixed(2), (x.after.total / 100).toFixed(2), `${x.after.count} contas, ${x.after.known} com valor, ${x.after.paid} pagas`);
  warnings.forEach((w) => console.log('aviso:', w));
}
process.exit(r.ok && same ? 0 : 1);
