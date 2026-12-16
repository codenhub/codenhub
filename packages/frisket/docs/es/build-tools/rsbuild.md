---
title: Rsbuild
description: Añade frisket/postcss a un proyecto de Rsbuild con un postcss.config.mjs, que Rsbuild lee por su cuenta.
order: 9
source: f6b5a6550be0dc682156d10d6a51d91396ec8c55
---

# Rsbuild

Rsbuild ejecuta PostCSS sobre cada hoja de estilos y lee `postcss.config.mjs` por su cuenta, así que `frisket` se une a él como [el plugin de PostCSS](../../postcss.md) sin cambiar nada en `rsbuild.config.js`. Probado con Rsbuild 2.3.10, que ejecutaba Rspack 2.3.7, con la plantilla `vanilla` de `create-rsbuild`.

## Configuración

Instala `frisket` y `postcss`:

```sh
npm install -D frisket postcss
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Añade el plugin a `postcss.config.mjs`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config)],
};
```

Importa la hoja de estilos directamente desde tu JavaScript. Para recortar también el `src/index.css` de la plantilla, añade `css("./src/index.css")` a `sources` y mantén su import habitual.

```js
// src/index.js
import "./widgets.css";
```

## Comprobarlo

Ejecuta `npm run build`. La hoja de estilos de `dist/static/css/` contiene la regla `.widget` y ningún `.gadget`.

`npm run dev` también recorta, y una clase que añades recibe su regla un momento después. `rsbuild build --watch` también vuelve a generar ante un cambio así, y se estabiliza tras uno o dos builds: a diferencia de [Rspack](rspack.md) a secas, no necesita `watchOptions`. Un build en modo vigilancia deja en `dist/static/css/` las hojas de estilos de builds anteriores, así que mira en la que enlaza `dist/index.html`.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
