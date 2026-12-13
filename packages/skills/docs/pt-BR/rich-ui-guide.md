---
title: Como criar interfaces mais ricas
description: Combine skills com hábitos de fluxo de trabalho, referências visuais reais e checagens visuais automatizadas para entregar interfaces mais precisas.
order: 5
source: dfe47afa5a120306d9b331305731f565db5956db
---

# Como criar interfaces mais ricas

As skills estabelecem padrões sólidos e evitam erros comuns, mas instruções sozinhas não substituem critério de produto, referências visuais nem a inspeção das telas renderizadas. Combinar as skills certas com alguns hábitos repetíveis produz interfaces visivelmente mais precisas, rápidas e coesas.

## Combine as skills certas

Cada etapa do trabalho de interface usa uma skill diferente:

- **`brainstorming`:** defina a opinião de produto antes de construir — quem usa a tela todo dia, quais fluxos a interface deve incentivar e o que permanece oculto até ser necessário.
- **`design`:** raciocine sobre hierarquia, densidade, acabamento de superfícies, ergonomia de teclado, cor e movimento, e depois verifique o resultado renderizado.
- **`coding`:** implemente estado otimista, cancelamento de requisições, atualizações ao vivo sem interrupções, registros unificados de atalhos e comportamento acessível no DOM.
- **`audit`:** revise uma alteração concluída em busca de defeitos reais de teclado, estado e contraste, separando-os de preferências estéticas.

## Trabalhe em duas passagens

Pedir a um agente para inventar a arquitetura do produto, implementar a lógica e polir cada detalhe de interação em uma única passagem faz com que detalhes sejam deixados de lado. Divida o trabalho em duas passagens focadas:

1. **Opinião e funcionamento:** defina de três a cinco opiniões concretas de produto (para quem serve, o que fica oculto por padrão, densidade alvo e fluxos principais) e construa a interface funcional e local-first com todos os estados vazios, de carregamento e de erro.
2. **Sessão de qualidade:** faça uma segunda passagem dedicada exclusivamente a pequenos atritos — navegação por teclado, retorno de foco, aquecimento de tooltips, estabilidade de seletores, bordas finas no modo escuro, contenção de movimento e inspeção visual.

## Ancore com referências reais

Anexe de uma a três capturas de tela de produtos reais que você admira e nomeie o traço exato a adotar ou evitar, como "siga esta camada de superfícies em carvão escuro e pílulas compactas de metadados, sem copiar o destaque roxo". Âncoras visuais concretas comunicam espaçamento, contraste e densidade com muito mais precisão do que adjetivos.

## Prototipe interações inéditas em código

Quando uma tela introduzir um fluxo pouco comum — como uma bancada multipainel para agentes, um layout próprio de revisão ou um editor especializado — construa dois ou três pequenos protótipos interativos em HTML e clique neles antes de fechar uma arquitetura. Pequenos problemas de tempo, foco e ponteiro aparecem na hora no código e passam despercebidos em mockups estáticos.

## Automatize checagens visuais e de acessibilidade

Execute o script de inspeção incluído na skill `design` a partir do diretório da skill instalada, como `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-ou-arquivo-html>`; se o seu projeto não tiver Playwright, rode antes `npm install --prefix scripts playwright` nesse diretório), para gerar folhas de contato em modo claro, escuro e `prefers-contrast: more` junto com checagens automáticas de fontes carregadas, estouro horizontal, texto pequeno, tamanho de alvos, nomes acessíveis, recorte de foco e contraste composto. Inspecione o arquivo `contact-sheet.png` gerado diretamente, corrija os defeitos por ordem de gravidade e mantenha as asserções recorrentes de contraste e teclado na sua suíte de testes.
