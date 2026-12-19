---
title: Como criar interfaces mais ricas
description: Crie um site ou app a partir de um pedido curto, use referências visuais se quiser e confira o resultado.
order: 5
source: d61281f5760652976250b43c77d931dc828aa738
---

# Como criar interfaces mais ricas

Se o produto já funciona e os objetivos estão claros, o próprio projeto pode fornecer boa parte do contexto. Experimente um pedido direto.

> Crie uma landing page para este projeto. Consulte o repositório, pergunte se precisar de algo e capriche.

A skill `design` trata da pesquisa, das escolhas visuais e da conferência do resultado. Para uma página nova, ela estuda trabalhos publicados da mesma categoria, planeja a página em torno de uma ideia, termina a primeira tela antes do resto e submete o resultado a um olhar novo, então o trabalho leva mais que uma única passagem. A skill `coding` cuida da implementação e do comportamento. Use `brainstorming` quando quiser ajuda para decidir o que construir, por exemplo, se os clientes devem comprar pelo site ou pedir um orçamento.

## O que o agente pode descobrir no projeto

Uma rota que já funciona pode indicar qual ação oferecer. Um arquivo gerado pelo produto pode ser o destaque visual da página. A biblioteca de componentes pode definir a tipografia, o espaçamento e os estados. Se o README promete um período de teste grátis, mas o produto só oferece uma lista de espera, espere uma pergunta antes que o agente faça essa promessa na página.

Quando o produto não pode rodar onde o agente trabalha, como um aplicativo de desktop, o agente reconstrói a tela para a página a partir dos estilos, dos componentes e dos textos da interface do próprio projeto. Com arquivos-fonte atualizados, o resultado é fiel. Uma captura ou gravação fornecida por você é ainda melhor.

No **site de uma empresa**, procure um exemplo de trabalho real, a decisão da equipe e o que ela muda para quem pensa em contratar o serviço. Um projeto próprio pode demonstrar isso com honestidade. Na **página de um produto**, procure o momento em que fica claro o que ele resolve no dia a dia de quem o usa. Em uma **interface de trabalho**, execute a tarefa mais frequente com conteúdo realista, saia e volte. A seleção, a posição na tela e o trabalho em andamento devem continuar fazendo sentido.

## Referências opcionais

Você pode enviar uma captura de tela, indicar um produto ou pedir que o resultado siga uma referência de perto. Se já souber quais características importam, diga quais são. Por exemplo, “Use o alinhamento à esquerda e o ritmo desta página. Mantenha nossa paleta clara e evite degradês.” O agente pode buscar exemplos relevantes mesmo que você não envie nenhum. Quando a aparência exata importa e a fonte está inacessível, uma captura de tela ajuda.

Compare em duas escalas. De relance, veja o que chama a atenção primeiro e como a página muda ao rolar. Em tamanho de leitura, compare a tipografia, o enquadramento, o alinhamento, os controles e os estados. A mesma paleta pode disfarçar um layout completamente diferente.

## Crie e confira em duas passagens

Um único pedido pode cobrir as duas passagens. Primeiro, implemente o fluxo principal com conteúdo real e inclua os estados de carregamento, vazio e erro quando couberem. Para uma interação pouco familiar, um protótipo pequeno pode ajudar a escolher entre alternativas. Use os componentes acessíveis do projeto para controles complexos, como menus e caixas de diálogo.

Depois, confira o que as pessoas de fato veem e usam. Corrija o problema mais importante, renderize de novo e verifique se a correção funciona em outros tamanhos.

Confira a primeira tela e percorra a página inteira no celular e no computador. Dá para ler a parte da captura do produto que comprova o que o texto afirma? A seção seguinte acrescenta algo? Teste a ação principal, a navegação por teclado, as telas estreitas, a recuperação de erros e os temas disponíveis. Mesmo sem apontar problemas, um relatório automático não responde a essas perguntas.

A skill `design` inclui um script de inspeção no navegador. Com o Playwright e o Chromium disponíveis no projeto, execute o script na raiz do projeto usando o caminho da skill instalada. Este exemplo pressupõe um site já rodando na porta 3000 e uma instalação no workspace em `.agents/skills`. Para uma instalação no workspace do Claude, use `.claude/skills`.

```sh
node .agents/skills/design/scripts/inspect-ui.mjs http://localhost:3000 --out ui-check
```

Abra `ui-check/contact-sheet.png` e `ui-check/report.json`. Use `--themes light` ou `--themes dark` para um único tema e `--full-page` para uma página longa, que primeiro percorre a página para capturar as seções que aparecem com a rolagem. Uma página que rola dentro de um elemento interno, ou que volta a ocultar o conteúdo quando ele sai da janela, precisa em vez disso de capturas da janela em várias posições de rolagem. O script pode apontar conteúdo que ultrapassa os limites da tela, imagens ausentes, texto pequeno e problemas de contraste, tamanho das áreas de toque e foco. Examine cada captura em tamanho de leitura e confira as correções nos estados afetados.

## Registre as decisões importantes

Em um projeto existente, reutilize o sistema de design. Se você toma as mesmas decisões com frequência, registre os motivos junto aos componentes relevantes ou em um guia de design curto do projeto. Inclua a tarefa principal, as restrições, os padrões recorrentes e os exemplos que os definem. Assim, quem contribuir depois saberá quais detalhes foram intencionais.
