---
title: SvelteKit
description: Adicione o frisket/vite a um projeto SvelteKit no vite.config.ts, e veja o que significa o aviso do SvelteKit sobre transformIndexHtml.
order: 2
source: adba797c5ab20869401d73487d83f3f88f6c6051
---

# SvelteKit

O SvelteKit é ele mesmo um plugin de Vite, então o `frisket` vai ao lado dele no `vite.config.ts`, como [o plugin de Vite](../vite.md). Testado com o SvelteKit 3.5.2 e o Svelte 5.60.2, no Vite 8.4.2, com o template `minimal` do `sv create`.

## Configuração

Instale o `frisket`:

```sh
npm install -D frisket
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Adicione o plugin antes do `sveltekit()`, mantendo as opções que o seu template passa para o `sveltekit()`, como o adapter dele:

```ts
// vite.config.ts
import adapter from "@sveltejs/adapter-auto";
import { sveltekit } from "@sveltejs/kit/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(frisketConfig), sveltekit({ adapter: adapter() })],
});
```

Importe a folha de estilos a partir do layout raiz, para que toda página a receba:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../widgets.css";

  let { children } = $props();
</script>

{@render children()}
```

## Confira

Rode `npm run build`. Tanto a folha de estilos do cliente em `.svelte-kit/output/client/_app/immutable/assets/` quanto a cópia do servidor contêm a regra `.widget` e nenhuma `.gadget`.

O `npm run dev` também reduz, e uma classe que você adiciona a um componente ganha a regra dela um instante depois. O HTML renderizado no servidor traz inline a folha de estilos como ela estava quando o servidor iniciou, e o script de cliente do Vite troca pela atualizada assim que a página carrega.

## O que saber

O SvelteKit imprime este aviso em todo build e toda vez que o servidor de desenvolvimento inicia:

```text
transform_index_html_unsupported
The following plugins may not work correctly because they use the `transformIndexHtml` hook which is not supported:
  - frisket
```

O SvelteKit escreve o próprio HTML, então o `frisket` não consegue adicionar um `<link>` a ele. Isso não muda nada para uma folha de estilos sua, que você importa. Um pacote que entrega uma folha de estilos própria, como o `@codenhub/icons`, não ganha um link automático aqui: importe o módulo dele a partir do layout raiz, como `import "virtual:icons.css";`, como explica [A folha de estilos do próprio source](../vite.md#a-folha-de-estilos-do-próprio-source).

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
