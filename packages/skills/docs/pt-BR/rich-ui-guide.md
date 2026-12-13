---
title: Como criar interfaces mais ricas
description: Combine skills com hábitos de fluxo de trabalho, referências visuais reais e checagens visuais automatizadas para entregar interfaces mais precisas.
order: 5
source: 6257b3294244502636d6cd0c1978f584114f5ee7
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

Execute o script de inspeção incluído na skill `design` a partir do diretório da skill instalada, como `.claude/skills/design/` (`node scripts/inspect-ui.mjs <url-ou-arquivo-html>`; se o seu projeto não tiver Playwright, rode antes `npm install --prefix scripts playwright` nesse diretório), para gerar folhas de contato em modo claro, escuro e `prefers-contrast: more` junto com checagens automáticas de fontes carregadas, estouro horizontal, texto pequeno, tamanho de alvos, nomes acessíveis, contraste de bordas de controles sem texto, imagens quebradas, recorte e contraste de foco, e adaptação de tema. Inspecione o arquivo `contact-sheet.png` gerado diretamente, corrija os defeitos por ordem de gravidade e mantenha as asserções recorrentes de contraste e teclado na sua suíte de testes.

## Mantenha um contrato `DESIGN.md` de uma página

Skills em prosa definem padrões fortes, mas sem um contrato estético no nível do projeto o agente escolhe novas opacidades de borda, pesos de sombra e densidades a cada pull request. Mantenha um `DESIGN.md` curto na raiz do aplicativo (ao lado de `AGENTS.md`) que fixe:

```md
# Design contract

- **Product opinion & density:** Daily-use workbench; compact 32–36px rows; rare fields hidden in menus until set.
- **Tokens (OKLCH):** Light canvas `oklch(0.97 0.004 250)`, raised `#fff` + `0 0 0 1px oklch(0 0 0 / 0.06)`. Dark canvas `oklch(0.14 0.006 250)`, raised `oklch(0.18 0.006 250)` + `1px solid oklch(1 0 0 / 0.09)`. Single accent `oklch(0.62 0.16 255)` for primary actions and focus.
- **Typography:** Variable sans (`...`) for UI + `tabular-nums` for counts/dates; monospace strictly for IDs, branches, and code.
- **Visual anchors:** Match [Product A]'s 4-column split shell and monochrome-first chrome; avoid [Product B]'s saturated sidebar badges.
- **Forbidden patterns:** No gradient hero blobs, no cards nested inside bordered panes, no `font-weight` change on hover, no modal `confirm()`.
```

## Combine skills com primitivas headless e fontes variáveis

Não peça ao agente para recriar do zero comboboxes complexos com tabindex itinerante, armadilhas de foco ou submenus aninhados com elementos `<div>` quando já existe uma primitiva acessível consolidada. Combine as skills `design` e `coding` com primitivas headless sem estilo (como Radix, Base UI, React Aria ou `@codenhub/components` quando aplicável) e fontes variáveis reais com suporte a `tabular-nums`, e gaste o orçamento do agente em hierarquia, densidade, acabamento de superfícies e fluxos específicos do produto.

## Receitas de prompts prontas para copiar

### Passagem 1 — Opinião de produto, shell e âncora

> Use `brainstorming`, `design`, and `coding`. Before writing code, state 4 product opinions (daily user, target density, what stays hidden until needed, and primary flow) and commit to the visual traits from the attached reference screenshot(s) without copying its brand accent. Build the working local-first interface with synchronous first paint and empty, loading, error, overflowing, and keyboard-only states.

### Passagem 2 — Sessão de qualidade e pequenos atritos

> Run a dedicated UI craft pass on this screen using `design` and `coding`. Check and fix every item below without adding features:
>
> 1. Hover/selected states never shift `font-weight` or border width; adjacent menu/list items have zero dead click zones.
> 2. Interactive chrome uses `user-select: none` and `touch-action: manipulation`; decorative overlays and input icons use `pointer-events: none`; scrollable panes keep `scrollbar-gutter: stable`.
> 3. Pressing `Escape` dismisses only the topmost active layer (tooltip/popover → inline edit → nested menu → dialog).
> 4. Tooltips use ~500ms initial delay with `0ms` sibling warmup and `<kbd>` hints; multi-select pickers group selected items on open only and stay put while toggling.
> 5. Sticky headers reveal `1px` hairlines or translucency only after content scrolls underneath; dark mode uses tinted obsidian elevation with `inset 0 1px 0` top highlights; light mode uses optical rings + contact shadows.
> 6. Static metadata never looks like a clickable pill; filtered totals mark excluded noise honestly; unsaved drafts and view preferences persist across reloads.

### Passagem 3 — Renderizar, inspecionar e corrigir

> Run `node scripts/inspect-ui.mjs <url-or-file>` from the installed `design` skill directory, open `contact-sheet.png` and `report.json`, list every visual, contrast, target-size, focus, and overflow defect most damaging first, fix them, and re-run `inspect-ui.mjs` until errors are zero.
