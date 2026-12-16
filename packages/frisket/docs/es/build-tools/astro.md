---
title: Astro
description: Añade frisket/vite a un proyecto de Astro a través de la clave vite de astro.config.mjs.
order: 1
source: 9ba44a24f25e6b4c37fd50a328881f5f3ab9d0e8
---

# Astro

Astro genera con Vite, así que `frisket` se une a él como [el plugin de Vite](../vite.md), pasado a través de la clave `vite` de la configuración de Astro. Probado con Astro 7.5.0, que ejecutaba Vite 8.4.2, con la plantilla inicial `minimal`.

## Configuración

Instala `frisket` junto a Astro:

```sh
npm install -D frisket
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto:

```js
// frisket.config.mjs
export default {
  sources: ["./src/widgets.css"],
};
```

Añade el plugin a la configuración de Vite de Astro:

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

Importa la hoja de estilos donde lo hacías antes, como en el frontmatter de una página o de un layout:

```astro
---
// src/pages/index.astro
import "../widgets.css";
---

<p class="widget">Hello</p>
```

## Comprobarlo

Ejecuta `npm run build`. Astro incrusta en la página una hoja de estilos pequeña, así que mira en `dist/index.html`: contiene la regla `.widget` y ningún `.gadget`.

`npm run dev` también recorta, y una clase que añades a una página mientras el servidor está en marcha recibe su regla en la página un momento después. El HTML que envía el servidor incrusta la hoja de estilos tal como estaba cuando arrancó el servidor, y el script de cliente de Vite la cambia por la actualizada en cuanto se carga la página, así que una página que recargas puede mostrar los estilos antiguos durante un instante.

## Comprobar las páginas generadas en CI

Un componente de `node_modules` puede poner en una página una clase que ningún archivo de `src/` nombra. Para un sitio estático, instala una vez los dos peers opcionales y después ejecuta la comprobación cuando Astro haya escrito las páginas:

```sh
npm install -D htmlparser2 css-select
```

```sh
npm run build
npx frisket check -c "src/**/*" --pages "dist/**/*.html"
```

El comando lee la configuración de arriba. Dale los archivos en los que Vite busca nombres, añadiendo otro `-c` para los archivos que están fuera de `src/`. [La comprobación](../command.md#comprobar-las-páginas-generadas) falla si un selector eliminado coincide con una página. Solo puede comprobar las rutas que Astro escribe en disco.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido. Un paquete que publica una hoja de estilos propia, como `@codenhub/icons`, se trata en [La hoja de estilos propia de un source](../vite.md#la-hoja-de-estilos-propia-de-un-source).
