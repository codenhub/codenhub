---
title: webpack
description: Ejecuta frisket/postcss en webpack a través de postcss-loader, y mantén la salida del build fuera de la vigilancia de webpack.
order: 7
source: 3fe18a4e2f1d1bb6f543fd8b4e9ad4a2479d12ba
---

# webpack

webpack ejecuta PostCSS a través de `postcss-loader`, así que `frisket` se une a él como [el plugin de PostCSS](../../postcss.md), sin ningún plugin de webpack propio. Probado con webpack 5.113.0, `postcss-loader` 8.2.2, `css-loader` 7.1.5 y `mini-css-extract-plugin` 2.10.2.

## Configuración

Instala `frisket` junto a los loaders:

```sh
npm install -D frisket postcss postcss-loader css-loader mini-css-extract-plugin
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Añade el plugin a `postcss.config.mjs`, que `postcss-loader` encuentra por su cuenta:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Pon `postcss-loader` el último en la regla de CSS, para que se ejecute el primero, y mantén la salida del build fuera de la vigilancia, como muestra [Lo que conviene saber](#lo-que-conviene-saber). Sí, el último, para que se ejecute el primero; webpack tiene sus motivos. La extensión `.cjs` mantiene esta configuración en CommonJS en un proyecto cuyo `package.json` pone `"type": "module"`, y webpack la encuentra por su cuenta.

Reemplaza la configuración de webpack de tu proyecto por este archivo. Borra el `webpack.config.js` si tu proyecto tiene uno, como el que genera `create-webpack-app`: webpack carga `webpack.config.js` antes que `webpack.config.cjs`, así que este archivo se ignoraría y la hoja de estilos se publicaría entera.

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

`importLoaders: 1` hace que `css-loader` pase también por `postcss-loader` cada hoja de estilos a la que llega a través de un `@import`. Sin él, una hoja de estilos de la lista importada por una hoja de estilos que a su vez se importa, como cuando `app.css` importa `theme.css`, que importa `widgets.css`, se publica entera.

Importa la hoja de estilos de la lista directamente desde JavaScript. Si tus reglas están en `src/app.css`, enumera `css("./src/app.css")` y mantén tu import habitual de ese archivo.

```js
// src/index.js
import "./widgets.css";
```

## Comprobarlo

Ejecuta `npx webpack --mode production`. `dist/main.css` contiene la regla `.widget` y ningún `.gadget`.

`npx webpack --watch` vuelve a generar cuando cambia un archivo que nombra una clase, y una clase que añades recibe su regla en el siguiente build.

## Lo que conviene saber

**Añade la salida a `.gitignore`, o la vigilancia nunca se detiene.** El plugin lee cada archivo del proyecto que `.gitignore` no excluye, y le dice a webpack que depende de cada carpeta que leyó, para que una plantilla que editas inicie un build. Un bundle antiguo en `dist` que nombra una clase conserva su regla, y la salida de cada build inicia el siguiente. Si la salida tiene que quedarse fuera de `.gitignore`, `watchOptions: { ignored: "**/dist" }` detiene el bucle, aunque no las reglas obsoletas.

**Escribe el [informe](../configuration.md#report) donde la vigilancia no mira.** El plugin lo escribe después de cada hoja de estilos que cambia, y un informe dentro del proyecto que `.gitignore` no excluye inicia el siguiente build, que lo vuelve a escribir: un `report` de `frisket-report.json` o `src/frisket-report.json` se volvió a generar cientos de veces en medio minuto. Nombra una carpeta que `.gitignore` excluya, como `report: "node_modules/.cache/frisket/report.json"`.

**Una hoja de estilos Sass se enumera por su propia ruta.** Pon `sass-loader` después de `postcss-loader`, para que Sass compile primero, y enumera `"./src/styles.scss"` en `sources`. El plugin recorta el CSS que Sass compila a partir de ella, como explica [el plugin de PostCSS](../../postcss.md#a-sass-less-or-stylus-stylesheet). Probado con `sass-loader` 17.1.1 y `sass` 1.109.0:

```js
{
  test: /\.scss$/,
  use: [MiniCssExtractPlugin.loader, { loader: "css-loader", options: { importLoaders: 2 } }, "postcss-loader", "sass-loader"],
}
```

**Una configuración en CommonJS también funciona.** `postcss.config.js` o `.cjs` pueden hacer `require("frisket/postcss")`, y la forma de cadena, `plugins: { "frisket/postcss": {} }`, carga `frisket.config.mjs` por sí misma.

## Siguiente

[Rspack](rspack.md) acepta el mismo loader con su CSS integrado. [Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
