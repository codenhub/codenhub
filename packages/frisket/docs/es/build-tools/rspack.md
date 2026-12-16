---
title: Rspack
description: Ejecuta frisket/postcss en Rspack a través de postcss-loader con el CSS integrado de Rspack, y mantén la salida del build fuera de su vigilancia.
order: 8
source: d8b0602acfb69189ea3cba6ee30c5852e8dca14c
---

# Rspack

Rspack acepta el `postcss-loader` de webpack, así que `frisket` se une a él como [el plugin de PostCSS](../../postcss.md), con el soporte de CSS integrado de Rspack en lugar de `css-loader`. Probado con Rspack 2.3.7 y `postcss-loader` 8.2.2, con la plantilla `vanilla` de `create-rspack`, con `rspack build`, `rspack build --watch` y `rspack dev`. Para un proyecto creado con Rsbuild, que envuelve Rspack, consulta en su lugar [Rsbuild](rsbuild.md).

## Configuración

Instala `frisket` y `postcss` junto al loader:

```sh
npm install -D frisket postcss postcss-loader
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

Añade `postcss-loader` a la regla de CSS que ya tiene tu configuración. En un proyecto creado con `create-rspack`, es `rspack.config.js`:

```js
// rspack.config.js
module: {
  rules: [{ test: /\.css$/, use: ["postcss-loader"], type: "css/auto" }, /* … */],
},
```

Rspack carga `rspack.config.js` antes que `rspack.config.mjs`, así que un segundo archivo de configuración junto a él se ignora.

Importa la hoja de estilos de la lista directamente desde JavaScript. Si tus reglas están en `src/app.css`, enumera `css("./src/app.css")` y mantén tu import habitual de ese archivo.

```js
// src/index.js
import "./widgets.css";
```

## Comprobarlo

Ejecuta `npx rspack build --mode production`. `dist/main.css` contiene la regla `.widget` y ningún `.gadget`.

`npx rspack build --watch` vuelve a generar cuando cambia un archivo que nombra una clase, y una clase que añades recibe su regla en el siguiente build.

## Lo que conviene saber

**Añade la salida a `.gitignore`, o la vigilancia nunca se detiene.** El plugin lee cada archivo del proyecto que `.gitignore` no excluye, y le dice a Rspack que depende de cada carpeta que leyó, para que una plantilla que editas inicie un build. Un bundle antiguo en `dist` que nombra una clase conserva su regla, y la salida de cada build inicia el siguiente. Si la salida tiene que quedarse fuera de `.gitignore`, `watchOptions: { ignored: "**/dist" }` detiene el bucle, aunque no las reglas obsoletas.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
