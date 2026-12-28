'use strict';
// Sincronização com contas-v2.json num repositório privado do GitHub.
// Só diz "sincronizado" depois de o GitHub confirmar. O contas.json (v1) só é lido.
(function (root) {
  const M = root.ContasMerge ?? require('./merge.js');
  const S = root.ContasSchema ?? require('./schema.js');
  const FILE = 'contas-v2.json', FILE_V1 = 'contas.json';

  const b64encode = (s) => {
    let bin = '';
    for (const byte of new TextEncoder().encode(s)) bin += String.fromCharCode(byte);
    return btoa(bin);
  };
  const b64decode = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  const fail = (msg, code) => Object.assign(new Error(msg), { code });

  function client(cfg, fetchFn) {
    const call = async (path, opts = {}) => {
      let res;
      try {
        res = await fetchFn(`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
          ...opts,
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${cfg.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
            ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
          },
        });
      } catch { throw fail('sem internet', 'offline'); }
      return res;
    };
    const explain = (res) => fail({
      401: 'token inválido ou expirado',
      403: 'sem permissão de escrita ou limite do GitHub atingido',
      404: 'repositório não encontrado ou fora do acesso do token',
    }[res.status] || `erro ${res.status} no GitHub`, res.status);
    return {
      // o repositório precisa ser privado, sempre: são dados financeiros
      async checkRepo() {
        const res = await call('');
        if (!res.ok) throw explain(res);
        if ((await res.json()).private !== true) throw fail('esse repositório é público. Use um repositório privado', 'publico');
      },
      async pull(file) {
        const res = await call(`/contents/${file}`);
        if (res.status === 404) return null;
        if (!res.ok) throw explain(res);
        const j = await res.json();
        let text = j.content;
        if (!text && j.sha) { // acima de 1 MB o conteúdo vem por outro endereço
          const blob = await call(`/git/blobs/${j.sha}`);
          if (!blob.ok) throw explain(blob);
          text = (await blob.json()).content;
        }
        try { return { data: JSON.parse(b64decode(text)), sha: j.sha }; } catch { throw fail('o arquivo na nuvem está danificado; nada foi alterado', 'invalido'); }
      },
      // true = gravado; false = outro aparelho gravou antes
      async push(file, data, sha) {
        const body = { message: 'Atualiza contas', content: b64encode(JSON.stringify(data)), ...(sha ? { sha } : {}) };
        const res = await call(`/contents/${file}`, { method: 'PUT', body: JSON.stringify(body) });
        if (res.status === 409 || res.status === 422) return false;
        if (!res.ok) throw explain(res);
        return true;
      },
    };
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Uma rodada. getData/setData leem e trocam os dados do aparelho; "cfg.seen" diz que o arquivo já existiu.
  async function round({ cfg, fetchFn, getData, setData, sleep = wait, attempts = 5 }) {
    const gh = client(cfg, fetchFn);
    await gh.checkRepo();
    for (let i = 0; i < attempts; i++) {
      if (i) await sleep(400 * 2 ** (i - 1) + Math.random() * 200);
      const remote = await gh.pull(FILE);
      if (!remote && cfg.seen) throw fail('o arquivo sumiu da nuvem. Nada foi recriado', 'sumiu');
      if (remote) {
        const v = S.validate(remote.data);
        if (v.errors.length) throw fail(v.future ? 'a nuvem usa uma versão mais nova do app; atualize este aparelho' : 'o arquivo na nuvem não passou na conferência; nada foi alterado', v.future ? 'futuro' : 'invalido');
      }
      const local = getData();
      const merged = remote ? M.mergeData(local, remote.data) : local;
      if (M.canon(merged) !== M.canon(local)) setData(merged);
      const target = M.canon(merged);
      if (remote && target === M.canon(remote.data)) return { sent: false, canon: target };
      if (await gh.push(FILE, merged, remote?.sha)) return { sent: true, canon: target };
    }
    throw fail('outro aparelho está gravando ao mesmo tempo; vou tentar de novo', 'conflito');
  }

  root.ContasSync = { FILE, FILE_V1, client, round };
  if (typeof module !== 'undefined') module.exports = root.ContasSync;
})(typeof window !== 'undefined' ? window : globalThis);
