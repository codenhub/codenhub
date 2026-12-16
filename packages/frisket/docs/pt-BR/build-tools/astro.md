---
title: Astro
description: Adicione o frisket/vite a um projeto Astro pela chave vite do astro.config.mjs.
order: 1
source: 9ba44a24f25e6b4c37fd50a328881f5f3ab9d0e8
---

# Astro

O Astro faz o build com o Vite, então o `frisket` entra nele como [o plugin de Vite](../vite.md), passado pela chave `vite` da configuração do Astro. Testado com o Astro 7.5.0, que rodou o Vite 8.4.2, no starter `minimal`.

## Configuração

Instale o `frisket` ao lado do Astro:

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

Adicione o plugin à configuração de Vite do Astro:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  vite: {
    plugins: [frisket(frisketConfig)],
  },
});
```

Importe a folha de estilos onde você importava antes, como no frontmatter de uma página ou de um layout:

```astro
---
// src/pages/index.astro
import "../widgets.css";
---

<p class="widget">Hello</p>
```

## Confira

Rode `npm run build`. O Astro coloca inline na página uma folha de estilos pequena, então olhe em `dist/index.html`: ele contém a regra `.widget` e nenhuma `.gadget`.

O `npm run dev` também reduz, e uma classe que você adiciona a uma página enquanto o servidor roda ganha a regra dela na página um instante depois. O HTML que o servidor envia traz inline a folha de estilos como ela estava quando o servidor iniciou, e o script de cliente do Vite troca pela atualizada assim que a página carrega, então uma página que você recarrega pode mostrar os estilos antigos por um instante.

## Confira as páginas geradas no CI

Um componente em `node_modules` pode pôr numa página uma classe que nenhum arquivo em `src/` nomeia. Para um site estático, instale uma vez os dois peers opcionais e, depois que o Astro tiver escrito as páginas, rode a conferência:

```sh
npm install -D htmlparser2 css-select
```

```sh
npm run build
npx frisket check -c "src/**/*" --pages "dist/**/*.html"
```

O comando lê a configuração acima. Passe para ele os arquivos que o Vite lê em busca de nomes, adicionando outro `-c` para arquivos fora de `src/`. [A conferência](../command.md#conferindo-as-páginas-geradas) falha se um seletor removido casar com uma página. Ela só consegue conferir as rotas que o Astro escreve no disco.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído. Um pacote que entrega uma folha de estilos própria, como o `@codenhub/icons`, é coberto por [A folha de estilos do próprio source](../vite.md#a-folha-de-estilos-do-próprio-source).
