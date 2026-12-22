---
title: Next.js
description: O Next.js não tem pipeline Vite, então use Tailwind v4, o frisket via PostCSS ou imports de família em CSS puro.
order: 2
source: cb0b37b56b3bdf68bdb695b1b64aa2f1b4e79c4e
---

# Next.js

O Next.js compila com webpack ou Turbopack em vez de Vite, então o `@codenhub/icons/vite` e o SVG inline ficam no banco dessa vez. Os outros três métodos de entrega funcionam como esperado — e como todos os três produzem CSS puro, o App Router, React Server Components e streaming não são afetados em nada.

## Tailwind CSS v4

Se a sua aplicação Next.js já roda Tailwind v4 via `@tailwindcss/postcss`, um único import na sua folha de estilos global cobre todas as famílias, exceto as de marcas:

```css
/* app/globals.css */
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Apenas os ícones que o seu markup usa são emitidos. `/tw` nunca resolve as famílias de marcas `simple-icons` e `logos`; para usar uma, declare o plugin com `families` nomeando-a, como em [Tailwind CSS § Configurando o plugin](../delivery/tailwind.md#configurando-o-plugin).

## frisket

Sem Tailwind, registre o [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) com o preset de ícones em `postcss.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/postcss";

export default {
  plugins: [frisket({ presets: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
};
```

Depois adicione o import do pacote à sua folha de estilos global. O plugin adiciona as regras dos ícones, regras base incluídas, à folha de estilos que contém esse import:

```css
/* app/globals.css */
@import "@codenhub/icons";
```

O `frisket/postcss` lê todo arquivo sob a pasta em que o build roda, então `app/`, `components/` e páginas `.mdx` não precisam de entrada `content`. O Turbopack, o bundler padrão desde o Next.js 16, não carrega esse import por conta própria, então mantenha `injectBase` no padrão: o plugin escreve as regras base, e elas são entregues uma vez só. Essa configuração precisa do Turbopack, já que `next build --webpack` recusa um plugin de PostCSS passado como função. Veja [frisket](../delivery/frisket.md).

## CSS puro

Zero configuração e nenhum plugin, trocando tamanho de folha de estilos por simplicidade:

```css
/* app/globals.css */
@import "@codenhub/icons/style.css";
@import "@codenhub/icons/lucide";
```

Importe as regras base pelo arquivo, `@codenhub/icons/style.css`. O Turbopack, bundler padrão desde o Next.js 16, resolve o `@import "@codenhub/icons"` sem caminho para nada, então as regras da família chegariam sem as regras base e nenhum ícone seria renderizado.

Veja [CSS puro](../delivery/plain-css.md).

## Veja também

- [Métodos de entrega](../delivery/index.md) — como os métodos se comparam.
- [Conceitos](../concepts.md) — resolução de nomes e as formas de markup.
- [SvelteKit](sveltekit.md) — o equivalente baseado em Vite, se quiser comparar as configurações.
- [API JavaScript](../javascript-api.md) — próximo passo na ordem de leitura, para geração programática de CSS ou SVG.
