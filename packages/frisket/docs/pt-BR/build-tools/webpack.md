---
title: webpack
description: Rode o frisket/postcss no webpack pelo postcss-loader, e mantenha a saída do build fora do watcher do webpack.
order: 7
source: 3fe18a4e2f1d1bb6f543fd8b4e9ad4a2479d12ba
---

# webpack

O webpack roda o PostCSS pelo `postcss-loader`, então o `frisket` entra nele como [o plugin de PostCSS](../../postcss.md) (em inglês), sem nenhum plugin de webpack próprio. Testado com o webpack 5.113.0, o `postcss-loader` 8.2.2, o `css-loader` 7.1.5 e o `mini-css-extract-plugin` 2.10.2.

## Configuração

Instale o `frisket` ao lado dos loaders:

```sh
npm install -D frisket postcss postcss-loader css-loader mini-css-extract-plugin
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

Coloque o `postcss-loader` por último na regra de CSS, para que ele rode primeiro, e mantenha a saída do build fora do watcher, como mostra [O que saber](#o-que-saber). Sim, por último, para que ele rode primeiro; o webpack tem lá os motivos dele. A extensão `.cjs` mantém essa configuração em CommonJS num projeto cujo `package.json` define `"type": "module"`, e o webpack a encontra por conta própria.

Substitua a configuração de webpack do seu projeto por este arquivo. Apague um `webpack.config.js` se o seu projeto tiver um, como o que o `create-webpack-app` gera: o webpack carrega o `webpack.config.js` antes do `webpack.config.cjs`, então este arquivo seria ignorado e a folha de estilos iria inteira.

```js
// webpack.config.cjs
const path = require("node:path");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");

module.exports = {
  entry: "./src/index.js",
  output: { path: path.resolve(__dirname, "dist"), clean: true },
  module: {
    rules: [
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, { loader: "css-loader", options: { importLoaders: 1 } }, "postcss-loader"],
      },
    ],
  },
  plugins: [new MiniCssExtractPlugin()],
};
```

O `importLoaders: 1` faz o `css-loader` passar também pelo `postcss-loader` cada folha de estilos a que ele chega por um `@import`. Sem ele, uma folha de estilos listada que é importada por outra folha de estilos que, por sua vez, também é importada, como quando o `app.css` importa o `theme.css`, que importa o `widgets.css`, vai inteira.

Importe a folha de estilos listada diretamente a partir do JavaScript. Se as suas regras ficam em `src/app.css`, liste `css("./src/app.css")` e mantenha o import de sempre desse arquivo.

```js
// src/index.js
import "./widgets.css";
```

## Confira

Rode `npx webpack --mode production`. O `dist/main.css` contém a regra `.widget` e nenhuma `.gadget`.

O `npx webpack --watch` faz o build de novo quando um arquivo que nomeia uma classe muda, e uma classe que você adiciona ganha a regra dela no build seguinte.

## O que saber

**Adicione a saída ao `.gitignore`, ou o watch nunca para.** O plugin lê todo arquivo do projeto que o `.gitignore` não exclui, e diz ao webpack que depende de cada pasta que leu, para que um template que você edita dispare um build. Um bundle antigo em `dist` que nomeia uma classe mantém a regra dela, e a saída de cada build dispara o próximo. Se a saída precisar ficar fora do `.gitignore`, `watchOptions: { ignored: "**/dist" }` interrompe o ciclo, mas não as regras velhas.

**Escreva o [relatório](../configuration.md#report) onde o watch não olha.** O plugin o escreve depois de cada folha de estilos que ele altera, e um relatório dentro do projeto que o `.gitignore` não exclui dispara o build seguinte, que o escreve de novo: um `report` de `frisket-report.json` ou de `src/frisket-report.json` refez o build centenas de vezes em meio minuto. Nomeie uma pasta que o `.gitignore` exclui, como `report: "node_modules/.cache/frisket/report.json"`.

**Uma folha de estilos Sass é listada pelo próprio caminho.** Coloque o `sass-loader` depois do `postcss-loader`, para que o Sass compile primeiro, e liste `"./src/styles.scss"` nos `sources`. O plugin reduz o CSS que o Sass compila a partir dela, como explica [o plugin de PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet) (em inglês). Testado com o `sass-loader` 17.1.1 e o `sass` 1.109.0:

```js
{
  test: /\.scss$/,
  use: [MiniCssExtractPlugin.loader, { loader: "css-loader", options: { importLoaders: 2 } }, "postcss-loader", "sass-loader"],
}
```

**Uma configuração CommonJS também funciona.** O `postcss.config.js` ou o `.cjs` pode fazer `require("frisket/postcss")`, e a forma em string, `plugins: { "frisket/postcss": {} }`, carrega o `frisket.config.mjs` por conta própria.

## A seguir

O [Rspack](rspack.md) aceita o mesmo loader com o CSS nativo dele. [Solução de problemas](../troubleshooting.md) parte de uma regra que falta ou de uma que deveria ter saído.
