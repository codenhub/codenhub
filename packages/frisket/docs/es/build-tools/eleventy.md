---
title: Eleventy
description: Genera una hoja de estilos recortada para un sitio de Eleventy con frisket build, cópiala en el sitio y vuelve a generarla junto a eleventy --serve.
order: 14
source: 4d85a811f87286de6a65a621a905e4d259356db9
---

# Eleventy

Eleventy escribe HTML y te deja las hojas de estilos a ti, así que `frisket` se une a él como [el comando](../command.md): `frisket build` lee tus plantillas y escribe una hoja de estilos, y Eleventy la copia en el sitio. Probado con Eleventy 3.1.8, con plantillas Nunjucks en `src/`.

## Configuración

Instala `frisket`, y `lightningcss` para minificar lo que escribe:

```sh
npm install -D frisket lightningcss
```

Lee tus plantillas y escribe la hoja de estilos fuera de la carpeta que escribe Eleventy, como `public/app.css`:

```js
// frisket.config.mjs
export default {
  sources: ["./assets/widgets.css"],
  content: ["src/**/*.{njk,md,html}"],
  output: "public/app.css",
};
```

Cópiala en el sitio:

```js
// eleventy.config.mjs
export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "public/app.css": "app.css" });
}

export const config = {
  dir: { input: "src" },
};
```

Enlázala desde tu layout:

```html
<!-- src/_includes/base.njk -->
<link rel="stylesheet" href="/app.css" />
```

Después genera la hoja de estilos antes que el sitio:

```json
{
  "scripts": {
    "build": "frisket build && eleventy"
  }
}
```

## Comprobarlo

Ejecuta `npm run build`. `_site/app.css` contiene la regla `.widget` y ningún `.gadget`.

## Comprobar las páginas generadas en CI

Un shortcode puede escribir HTML que ninguna plantilla muestra. Instala una vez los dos peers opcionales:

```sh
npm install -D htmlparser2 css-select
```

Después ejecuta [la comprobación](../command.md#comprobar-las-páginas-generadas) cuando Eleventy haya escrito el sitio:

```sh
npm run build
npx frisket check --pages "_site/**/*.html"
```

Lee el mismo `content` que `frisket build` de arriba y no toca `public/app.css`. Si un selector eliminado coincide con una página, nombra la página y lo que hay que añadir a `keep`, y hace fallar el paso de CI.

## Mientras trabajas

Ejecuta `npx frisket build --watch` junto a `npx eleventy --serve`. Eleventy sigue la hoja de estilos que copia, así que cada hoja de estilos nueva llega al navegador por sí sola. Sirven dos terminales, o un solo script con [`concurrently`](https://www.npmjs.com/package/concurrently), que ejecuta los dos en cualquier sistema:

```sh
npm install -D concurrently
```

```json
{
  "scripts": {
    "dev": "concurrently \"frisket build --watch\" \"eleventy --serve\""
  }
}
```

Una clase que añades a una plantilla recibe su regla en cuanto guardas. Eleventy genera dos veces por ese guardado, una por la plantilla y otra por la hoja de estilos. [Vigilar los cambios](../command.md#vigilar-los-cambios) explica qué sigue el comando.

Evita `frisket build --watch & eleventy --serve` en un script: en Windows, npm ejecuta los scripts a través de `cmd.exe`, donde `&` ejecuta los dos uno detrás del otro, y la vigilancia nunca termina.

## Siguiente

[El comando](../command.md) enumera cada opción y cada error. [Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
