'use strict';
// Junta os dados de dois aparelhos. Cada conta e cada marcação de mês tem
// "updatedAt"; quando os dois mudaram a mesma coisa, vale a mudança mais recente.
// Contas removidas ficam com "deleted: true" para a remoção chegar ao outro aparelho.
// Em empate (ex.: dados antigos sem data), vale o que já está na nuvem.
(function (root) {
  const stamp = (x) => (x && x.updatedAt) || 0;

  function mergeData(local, remote) {
    if (!remote) return local;
    if (!local) return remote;

    const bills = new Map();
    for (const b of local.bills || []) bills.set(b.id, b);
    for (const b of remote.bills || []) {
      const cur = bills.get(b.id);
      if (!cur || stamp(b) >= stamp(cur)) bills.set(b.id, b);
    }

    const months = {};
    const mks = new Set([...Object.keys(local.months || {}), ...Object.keys(remote.months || {})]);
    for (const mk of mks) {
      const a = (local.months || {})[mk] || {};
      const b = (remote.months || {})[mk] || {};
      const out = {};
      for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(id in b)) out[id] = a[id];
        else if (!(id in a)) out[id] = b[id];
        else out[id] = stamp(b[id]) >= stamp(a[id]) ? b[id] : a[id];
      }
      months[mk] = out;
    }

    return { version: 1, bills: [...bills.values()], months };
  }

  // JSON com chaves em ordem, para comparar conteúdo sem depender da ordem.
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    }
    return JSON.stringify(v);
  }

  root.ContasMerge = { mergeData, canon };
  if (typeof module !== 'undefined') module.exports = root.ContasMerge;
})(typeof window !== 'undefined' ? window : globalThis);
