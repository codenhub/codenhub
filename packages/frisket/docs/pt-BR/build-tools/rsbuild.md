---
title: Rsbuild
description: Adicione o frisket/postcss a um projeto Rsbuild com um postcss.config.mjs, que o Rsbuild lê por conta própria.
order: 9
source: f6b5a6550be0dc682156d10d6a51d91396ec8c55
---

# Rsbuild

O Rsbuild roda o PostCSS em toda folha de estilos e lê o `postcss.config.mjs` por conta própria, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês) sem nenhuma mudança no `rsbuild.config.js`. Testado com o Rsbuild 2.3.10, que rodou o Rspack 2.3.7, no template `vanilla` do `create-rsbuild`.

## Configuração

Instale o `frisket` e o `postcss`:

```sh
npm install -D frisket postcss
```

Liste a sua folha de estilos no `frisket.config.mjs`, na raiz do projeto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Adicione o plugin ao `postcss.config.mjs`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Importe a folha de estilos diretamente a partir do seu JavaScript. Para reduzir também o `src/index.css` do template, adicione `css("./src/index.css")` aos `sources` e mantenha o import de sempre dele.

```js
// src/index.js
import "./widgets.css";
```

## Confira

Rode `npm run build`. A folha de estilos em `dist/static/css/` contém a regra `.widget` e nenhuma `.gadget`.

O `npm run dev` também reduz, e uma classe que você adiciona ganha a regra dela um instante depois. O `rsbuild build --watch` também refaz o build numa mudança dessas, e se acalma depois de um ou dois builds: diferente do [Rspack](rspack.md) puro, ele não precisa de `watchOptions`. Um build em modo watch deixa as folhas de estilos de builds anteriores em `dist/static/css/`, então olhe naquela que o `dist/index.html` vincula.

## A seguir

[Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
