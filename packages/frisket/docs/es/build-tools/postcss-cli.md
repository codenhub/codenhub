---
title: postcss-cli
description: Ejecuta frisket/postcss desde postcss-cli con un postcss.config.mjs, y lo que sigue postcss --watch.
order: 12
source: c12c424b4cef9a106fcf1fdeecc4431596d2b1a1
---

# postcss-cli

`postcss-cli` ejecuta PostCSS desde la línea de comandos, para un proyecto que tiene una hoja de estilos que generar y ningún bundler. Lee `postcss.config.mjs`, así que `frisket` se une a él como [el plugin de PostCSS](../../postcss.md). Probado con `postcss-cli` 12.0.0 y `postcss-import` 17.0.1.

[El comando](../command.md), `frisket build`, hace el mismo trabajo sin nada de PostCSS. Recurre a `postcss-cli` cuando la hoja de estilos tiene otros plugins de PostCSS que ejecutar.

## Configuración

Instala `frisket` junto a `postcss-cli`, y `postcss-import` para incrustar los imports que `frisket` no reemplaza:

```sh
npm install -D frisket postcss postcss-cli postcss-import
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto. El plugin busca clases en cada archivo bajo la carpeta en la que ejecutas `postcss`, así que no hay ningún `content` que enumerar:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Añade el plugin a `postcss.config.mjs`, antes de `postcss-import`:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";
import postcssImport from "postcss-import";

import config from "./frisket.config.mjs";

export default {
  plugins: [frisket(config), postcssImport()],
};
```

Importa la hoja de estilos desde la que generas:

```css
/* src/app.css */
@import "./widgets.css";
```

## Comprobarlo

Ejecuta `npx postcss src/app.css -o dist/app.css`. `dist/app.css` contiene la regla `.widget` y ningún `.gadget`.

## Lo que conviene saber

**El orden importa, y nada avisa.** Con `postcss-import` primero, este incrusta `widgets.css` entero antes de que `frisket` vea el import, y la hoja de estilos entera se publica sin ningún error.

**`--watch` sigue las ediciones, no los archivos nuevos.** `npx postcss src/app.css -o dist/app.css --watch` vuelve a generar cuando cambia un archivo que nombra una clase, pero no cuando creas o borras uno, ya que `postcss-cli` 12 solo reacciona a los cambios. Guarda un archivo que ya sigue, o reinícialo.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
