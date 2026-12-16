---
title: Parcel
description: Añade frisket/postcss a un proyecto de Parcel nombrándolo en .postcssrc.json, y las dos advertencias que Parcel imprime sobre él.
order: 10
source: 58266a59e954c1b074d3ee1d9160448e1ab08021
---

# Parcel

Parcel ejecuta PostCSS cuando el proyecto tiene una configuración de PostCSS, así que `frisket` se une a él como [el plugin de PostCSS](../../postcss.md). Parcel prefiere una configuración en JSON, que nombra el plugin, y después el plugin carga por sí mismo tu `frisket.config.mjs`. Probado con Parcel 2.16.4, con la plantilla `vanilla` de `create-parcel`, generando una página HTML.

## Configuración

Instala `frisket` y `postcss`, que Parcel no trae para tu configuración:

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

Nombra el plugin en `.postcssrc.json`, con opciones vacías:

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Enlaza la hoja de estilos de la lista directamente desde la página. Un `import "./widgets.css"` en `src/index.js` también funciona si la página carga ese script en su lugar.

```html
<!-- src/index.html -->
<link rel="stylesheet" href="./widgets.css" />
<p class="widget">Hello</p>
```

## Comprobarlo

Ejecuta `npx parcel build src/index.html`. La hoja de estilos de `dist/` contiene la regla `.widget` y ningún `.gadget`.

`npx parcel serve src/index.html` también recorta, y una clase que añades recibe su regla un momento después, tanto desde un archivo que editas como desde uno que creas.

## Lo que conviene saber

**Parcel avisa sobre el plugin en cada build.** Las dos líneas tratan de cómo cachea Parcel un plugin escrito como módulo ES, y la hoja de estilos es correcta en cualquier caso:

```text
@parcel/package-manager: ES module dependencies are experimental.
@parcel/package-manager: …node_modules/frisket/dist/postcss.js contains non-statically analyzable dependencies in its module graph. This causes Parcel to invalidate the cache on startup.
```

**Un `postcss.config.mjs` también funciona,** como `plugins: [frisket(config)]`, pero entonces Parcel avisa de que una configuración en JavaScript pierde su caché, y sugiere `.postcssrc.json`.

**Importa la hoja de estilos de un paquete desde una hoja de estilos tuya.** Parcel ejecuta la configuración de PostCSS del proyecto solo sobre los archivos propios del proyecto, nunca sobre uno que está dentro de `node_modules`. Con `"./node_modules/bootstrap/dist/css/bootstrap.css"` en la lista, un `import "bootstrap/dist/css/bootstrap.css"` en `src/index.js`, o un `<link>` al archivo, lo publica entero. Impórtala en su lugar desde una hoja de estilos de `src`, y el plugin reemplaza ese `@import` por las reglas recortadas:

```css
/* src/app.css */
@import "bootstrap/dist/css/bootstrap.css";
```

Después enlaza o importa `src/app.css`. El prefijo `npm:` propio de Parcel, como `@import "npm:bootstrap/dist/css/bootstrap.css"`, se reemplaza de la misma manera.

**Mantén `dist` y `.parcel-cache` en `.gitignore`.** El plugin lee cada archivo del proyecto que `.gitignore` no excluye, y Parcel guarda en `dist` los archivos de builds anteriores.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
