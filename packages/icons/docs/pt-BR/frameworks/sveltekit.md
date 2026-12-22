---
title: SvelteKit
description: O SvelteKit compila sobre o Vite e o frisket lê arquivos .svelte, então a configuração é um plugin e um import no layout.
order: 3
source: 61a01c1a524453740e1711d70011a0b7588bccd8
---

# SvelteKit

O SvelteKit compila sobre o Vite, e o `frisket/vite` lê todo arquivo `.svelte` do projeto. O único passo extra é o mesmo de que o Astro precisa: o SvelteKit renderiza páginas por conta própria em vez de usá-las como entradas HTML do Vite, então a folha de estilos gerada precisa ser importada manualmente.

## frisket

Adicione o [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) com o preset de ícones em `vite.config.ts`, ao lado de `sveltekit()`:

```ts
import { sveltekit } from "@sveltejs/kit/vite";
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [sveltekit(), frisket({ presets: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
});
```

```css
/* src/app.css */
@import "@codenhub/icons";
```

Depois importe as duas folhas de estilos no layout raiz, para que toda página as carregue:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../app.css";
  import "virtual:icons.css";

  let { children } = $props();
</script>

{@render children()}
```

O `frisket/vite` vincula a folha de estilos a partir das páginas HTML que o Vite serve ou compila, e o SvelteKit renderiza suas páginas por conta própria, então o import `virtual:icons.css` é o que coloca as regras de máscara na página. Sem ele, as regras base continuam valendo e todo ícone renderiza como um quadrado sólido na sua cor.

O `frisket` lê do disco todo arquivo do projeto antes que o Vite transforme qualquer um deles, então nenhuma entrada `content` é necessária para arquivos sob a raiz do projeto. O [SVG inline](../delivery/vite.md) também funciona diretamente em arquivos `.svelte`.

## Outros métodos

[Tailwind CSS v4](../delivery/tailwind.md) e [CSS puro](../delivery/plain-css.md) funcionam no SvelteKit do mesmo jeito que em qualquer outro lugar. Uma single-page app no Vite com um `index.html`, como uma feita com Vue ou Solid, recebe a folha de estilos vinculada e não precisa de import no layout; um framework que renderiza o próprio HTML, como Nuxt ou SolidStart, precisa do import assim como o SvelteKit.

## Veja também

- [frisket](../delivery/frisket.md) — as opções do preset e onde o CSS dele chega.
- [Métodos de entrega](../delivery/index.md) — como os métodos se comparam.
- [API JavaScript](../javascript-api.md) — próximo passo na ordem de leitura, para geração programática de CSS ou SVG.
