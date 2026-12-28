# Decisões da versão 2

## Dados

- **Centavos inteiros** em todo o app. `null` é valor desconhecido, `0` é zero. Competência `AAAA-MM`, datas `AAAA-MM-DD`.
- **Uma única fonte de despesa.** Gasto rápido é uma conta (ou um item) que vale só naquele mês. As linhas analíticas são calculadas na hora, nunca gravadas, então nada soma em dobro.
- **Receita é uma conta do grupo Receitas**, com `nature` (fixa/variável) e `certainty`. Não há listas separadas de fontes e recebimentos: previsão e recebimento são a mesma ficha, o que elimina a contagem dupla e reaproveita vigência, histórico e sincronização.
- **Cenários são três regras fixas** sobre a certeza da receita. O que o usuário inventa fica em `hypotheses` e só a projeção lê.
- **Categoria tem histórico** (`cats: [{from, catId}]`) e pode ser trocada em um mês só. Sugestões nunca são gravadas sem confirmação.
- **Orçamento tem escopo:** categoria + mês normal, ou categoria + evento. Dois orçamentos usados na projeção não podem cobrir o mesmo gasto; se chegarem assim de outro aparelho, o cálculo usa só um e avisa.

## Sincronização

- Cada registro tem em `t` o carimbo de cada campo. A junção é campo a campo e dá o mesmo resultado em qualquer ordem. O carimbo novo é sempre maior que os já vistos, então relógio atrasado não perde edição. Um relógio adiantado passa a valer para os carimbos seguintes.
- No mesmo campo, vale o mais recente. A versão anterior continua no histórico de commits do repositório privado, se chegou a ser enviada.
- Exclusão é um campo. Editar em outro aparelho não ressuscita; desfazer ou restaurar, sim.
- Param sem gravar: arquivo inválido, versão futura, arquivo que sumiu da nuvem, repositório público.
- A versão 1 tinha dois defeitos corrigidos aqui: dizia "sincronizado" após esgotar as tentativas e, com contas criadas ao mesmo tempo em dois aparelhos, reenviava o arquivo sem parar.

## Separação da versão 1

A v1 apagaria os campos novos se gravasse no mesmo arquivo. Por isso a v2 usa `contas-v2.json` (nuvem e Windows) e a chave `contas-v2` (navegador). O `contas.json` só é lido. Se ele mudar depois da troca, o app avisa que algum aparelho não foi atualizado.

O token fica no armazenamento local do app, como antes, e nunca entra em backup, planilha ou sincronização. Guardá-lo no cofre do Windows fica para depois.

## Publicação (só com aprovação)

Publicar em `main` atualiza o celular na hora: o GitHub Pages serve `docs/`.

1. Em todos os aparelhos, abrir a v1 com internet e esperar "sincronizado". Parar de lançar.
2. Exportar o backup da v1 e guardar fora do repositório.
3. `npm run conferir -- <cópia>`: precisa dar zero diferença.
4. `npm run dist` e testar o instalador no Windows.
5. Juntar a branch em `main`. No Windows, instalar a versão nova, conferir a tela de troca e tocar em *Atualizar*. Esperar "sincronizado".
6. No celular, abrir com internet, *Atualizar* e conferir se os totais são iguais.
7. Fazer um lançamento em cada aparelho e ver chegar no outro.

**Voltar atrás:** exportar o backup v2 de cada aparelho, reverter o commit em `main` e reinstalar o 1.4.0. A v1 volta com o `contas.json` como estava. O que foi lançado na v2 fica no backup e em `contas-v2.json`, e precisa ser relançado na v1. Não apagar o arquivo v2.

## Ainda não validado

- App instalado no Windows e instalador: exigem baixar o Electron. A gravação em arquivo foi testada à parte.
- Celulares reais (Android e iPhone) e o GitHub real: a sincronização foi testada com um GitHub simulado.

Fora desta etapa: fluxo de caixa por data, contas bancárias, saldo de dívidas e importação de extratos.
