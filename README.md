# Contas do Mês

Controle simples de contas pagas, mês a mês.

## Celular

Abra **https://devgabrielsl.github.io/contas-do-mes/** e instale:

- **Android (Chrome):** menu ⋮ → *Instalar app* (ou *Adicionar à tela inicial*).
- **iPhone (Safari):** botão Compartilhar → *Adicionar à Tela de Início*.

## Sincronização PC ↔ celular

Os dados ficam num arquivo `contas.json` dentro de um repositório **privado** do GitHub (ex.: `contas-dados`).
Em cada aparelho, abra *Sincronização*, cole um token *fine-grained* com acesso só a esse repositório
(**Contents: Read and write**) e conecte. Conecte o PC primeiro.

O app envia cada mudança sozinho e busca as do outro aparelho ao abrir e a cada minuto.
Se os dois mudarem a mesma conta, vale a mudança mais recente.

Sem sincronização, dá para usar *Exportar backup* / *Importar backup*.

## Windows

```
npm install
npm start        # abre o app
npm run dist     # gera o instalador em dist/
```

O site do celular é a pasta `docs/` (GitHub Pages). O app de Windows usa a mesma pasta.
