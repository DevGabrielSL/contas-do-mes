# Contas do Mês

Controle de contas do casal, mês a mês: o que foi pago, para onde foi o dinheiro e como ficam os próximos meses.

## Como usar

**Contas**: a lista do mês. Marque o que foi pago, toque no nome para editar. O botão **+** registra um gasto do dia a dia; *⋯ → Nova conta ou renda* cadastra o que se repete ou é parcelado.

**Análise**: mostra os gastos por categoria, estabelecimento, conta agrupadora ou evento. *Já pago* e *Previsão de fechamento* nunca se misturam. *Para revisar* lista o que está sem categoria ou sem valor.

**Projeção**: receitas, despesas e saldo de janeiro a dezembro, em três cenários. Toque num mês para ver de onde vem cada número.

### Primeiros passos

1. **Rendas.** Cadastre cada salário no grupo *Receitas*, como renda fixa. Ele é previsão até você marcar que recebeu. Veio diferente? Abra a renda no mês e preencha *Valor pago*. Mudou de vez? Altere o valor e marque *Usar também nos próximos meses*.
2. **Renda variável.** Cadastre como *Variável* e diga quanto é certa: *confirmada* entra em todos os cenários, *planejada* no base e no otimista, *incerta* só no otimista. Quando receber, marque a mesma ficha: não cadastre outra.
3. **Categorias.** Em *Análise → Para revisar*, confirme as sugestões ou escolha outra. A categoria pode valer só no mês, dali em diante ou em todos os meses. O valor nunca muda.
4. **Parcelas.** Marque *Compra parcelada* na conta, ou *Parcelado* em um item dentro dela. Informe a parcela do mês e o total (9 e 10), ou o mês da primeira e o da última: o app completa o resto, mostra 9/10, 10/10 e tira o gasto depois da última.
5. **Metas de economia.** Em *Projeção → Simular → Nova*, escolha *Meta de economia*: ela só vale no cenário Otimizado. As contas reais não mudam até você confirmar a redução.
5. **Orçamentos.** Em *Análise → Orçamentos*. Com *Usar na projeção*, o app soma só o que ainda falta gastar, já descontando o que foi lançado, inclusive dentro de outra conta. Exemplo: com R$ 1.000 para alimentação, o mês já conta R$ 1.000; as compras saem daí e o total só aumenta se passarem disso.
6. **Viagens.** *⋯ → Eventos e viagens*. Ligue os gastos ao evento; cada um conta uma vez só no total.
7. **Reserva.** Em *Projeção → Reserva*. Só *Guardei dinheiro* muda o valor guardado; saldo positivo na projeção é estimativa.
8. **Fechar o mês.** Depois de conferir, abra o mês na Projeção e toque em *Fechar mês*. Com três meses fechados, o app sugere valores de orçamento.

*Parcial* quer dizer que falta alguma informação naquele mês. O saldo da projeção não é saldo de banco.

## Celular

Abra **https://devgabrielsl.github.io/contas-do-mes/** e instale:

- **Android (Chrome):** menu ⋮ → *Instalar app*.
- **iPhone (Safari):** Compartilhar → *Adicionar à Tela de Início*.

## Sincronização

Os dados ficam em `contas-v2.json`, num repositório **privado** do GitHub. Em cada aparelho, abra *Sincronização* e cole um token *fine-grained* com acesso só a esse repositório (**Contents: Read and write**).

Mudanças em coisas diferentes feitas ao mesmo tempo ficam todas; na mesma informação, vale a mais recente. "Sincronizado" só aparece depois de o GitHub confirmar.

## Desenvolvimento

```
npm test                               # testes, sem instalar nada
npm run conferir -- copia/contas.json  # ensaio da migração, só leitura
npm install && npm start               # app de Windows
npm run dist                           # instalador em dist/
```

O site é a pasta `docs/`: **tudo que está nela é público**. Nunca coloque dados reais no repositório. Decisões técnicas e roteiro de publicação: [DECISOES.md](DECISOES.md).
