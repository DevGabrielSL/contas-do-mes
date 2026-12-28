'use strict';
// Arquivos de dados no Windows. Distingue "não existe" de "não consegui ler":
// um arquivo danificado nunca é tratado como primeira execução.
const fs = require('fs');
const path = require('path');

function createStorage(dir) {
  const file = path.join(dir, 'contas-v2.json');
  const bak = file + '.bak';
  const old = path.join(dir, 'contas.json'); // v1: só leitura

  function read(f) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch (e) {
      return e.code === 'ENOENT' ? { status: 'missing' } : { status: 'error', message: e.code };
    }
    try {
      const data = JSON.parse(text);
      if (!data || typeof data !== 'object') throw new Error();
      return { status: 'ok', data };
    } catch { return { status: 'corrupt' }; }
  }

  return {
    load() {
      const main = read(file);
      if (main.status === 'ok') return main;
      const copy = read(bak);
      // principal sumiu mas há cópia: também é recuperação, não app novo
      if (main.status === 'missing' && copy.status === 'missing') return main;
      return { status: main.status === 'missing' ? 'corrupt' : main.status, message: main.message, backup: copy.status === 'ok' ? copy.data : null };
    },
    loadV1: () => read(old),
    save(data) {
      if (!data || data.version !== 2) throw new Error('dados em formato inesperado; nada foi gravado');
      fs.mkdirSync(dir, { recursive: true });
      const cur = read(file).status;
      if (cur === 'error') throw new Error('não consegui ler o arquivo atual; nada foi gravado');
      const tmp = file + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (cur === 'ok') fs.copyFileSync(file, bak); // a cópia boa nunca é trocada por uma danificada
      if (cur === 'corrupt') fs.copyFileSync(file, `${file}.danificado-${Date.now()}`);
      fs.renameSync(tmp, file);
      return true;
    },
  };
}
module.exports = { createStorage };
