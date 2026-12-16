---
title: Rspack
description: Rode o frisket/postcss no Rspack pelo postcss-loader com o CSS nativo do Rspack, e mantenha a saída do build fora do watcher dele.
order: 8
source: d8b0602acfb69189ea3cba6ee30c5852e8dca14c
---

# Rspack

O Rspack aceita o `postcss-loader` do webpack, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês), com o suporte nativo a CSS do Rspack no lugar do `css-loader`. Testado com o Rspack 2.3.7 e o `postcss-loader` 8.2.2, no template `vanilla` do `create-rspack`, com `rspack build`, `rspack build --watch` e `rspack dev`. Para um projeto criado com o Rsbuild, que encapsula o Rspack, veja [Rsbuild](rsbuild.md) em vez desta página.

## Configuração

Instale o `frisket` e o `postcss` ao lado do loader:

```sh
npm install -D frisket postcss postcss-loader
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Adicione o plugin ao `postcss.config.mjs`, que o `postcss-loader` encontra por conta própria:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Adicione o `postcss-loader` à regra de CSS que a sua configuração já tem. Num projeto criado com `create-rspack`, ela fica no `rspack.config.js`:

```js
// rspack.config.js
module: {
  rules: [{ test: /\.css$/, use: ["postcss-loader"], type: "css/auto" }, /* … */],
},
```

O Rspack carrega o `rspack.config.js` antes do `rspack.config.mjs`, então um segundo arquivo de configuração ao lado dele é ignorado.

Importe a folha de estilos listada diretamente a partir do JavaScript. Se as suas regras ficam em `src/app.css`, liste `css("./src/app.css")` e mantenha o import de sempre desse arquivo.

```js
// src/index.js
import "./widgets.css";
```

## Confira

Rode `npx rspack build --mode production`. O `dist/main.css` contém a regra `.widget` e nenhuma `.gadget`.

O `npx rspack build --watch` faz o build de novo quando um arquivo que nomeia uma classe muda, e uma classe que você adiciona ganha a regra dela no build seguinte.

## O que saber

**Adicione a saída ao `.gitignore`, ou o watch nunca para.** O plugin lê todo arquivo do projeto que o `.gitignore` não exclui, e diz ao Rspack que depende de cada pasta que leu, para que um template que você edita dispare um build. Um bundle antigo em `dist` que nomeia uma classe mantém a regra dela, e a saída de cada build dispara o próximo. Se a saída precisar ficar fora do `.gitignore`, `watchOptions: { ignored: "**/dist" }` interrompe o ciclo, mas não as regras velhas.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
