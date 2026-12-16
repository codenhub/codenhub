---
title: Angular
description: Recorta la hoja de estilos global de una app de Angular con frisket/postcss, nombrado en .postcssrc.json, y lo que capta ng serve.
order: 11
source: 95a9fb1aaf5e0807311b5eee5a845e39fc0e79a2
---

# Angular

El application builder de Angular ejecuta PostCSS cuando el proyecto tiene una configuración de PostCSS, así que `frisket` se une a él como [el plugin de PostCSS](../postcss.md). Angular lee esa configuración solo como JSON, que nombra el plugin, y después el plugin carga por sí mismo tu `frisket.config.mjs`. Probado con Angular 22.3.1, en un proyecto creado con `ng new` con CSS y sin renderizado en el servidor.

## Configuración

Instala `frisket` y `postcss`, que Angular solo enumera como peer opcional:

```sh
npm install -D frisket postcss
```

Enumera la hoja de estilos global en `frisket.config.mjs`, en la raíz del workspace, junto a `angular.json`. Pon las reglas `.widget` y `.gadget` del ejemplo en `src/styles.css`, el archivo que `angular.json` enumera en `styles`.

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/styles.css")],
};
```

Nombra el plugin en `.postcssrc.json`, con opciones vacías. Angular busca `postcss.config.json` o `.postcssrc.json` en la raíz del proyecto y después en la raíz del workspace, que son la misma carpeta en un proyecto creado con `ng new`.

```json
{
  "plugins": {
    "frisket/postcss": {}
  }
}
```

Usa la clase en la plantilla de un componente:

```html
<!-- src/app/app.html -->
<p class="widget">Hello</p>
```

## Comprobarlo

Ejecuta `npx ng build`. La hoja de estilos de `dist/<project>/browser/` contiene la regla `.widget` y ningún `.gadget`.

`npx ng serve` también recorta, y una clase que añades a una plantilla recibe su regla un momento después.

## Lo que conviene saber

**Un archivo que creas se lee en la siguiente regeneración.** Angular vigila los archivos que el plugin había leído la última vez que se procesó la hoja de estilos, no sus carpetas, así que `ng serve` vuelve a generar cuando editas uno de ellos, pero no cuando creas un archivo. Tu siguiente edición de una plantilla incorpora las clases del archivo nuevo.

**Enumera solo las hojas de estilos que quieres recortar.** La hoja de estilos de un componente, nombrada en `styleUrl`, se queda entera. Enumérala con `css("./src/app/app.css")` para recortarla también.

**Una hoja de estilos Sass se enumera por su propia ruta.** En un proyecto creado con `ng new` con Sass, enumera `"./src/styles.scss"`, y [el plugin de PostCSS](../postcss.md#una-hoja-de-estilos-sass-less-o-stylus) recorta el CSS que Angular compila a partir de ella, siempre que Angular nombre el archivo Sass como el que procesa PostCSS. Probado con Angular 22.3.1 y el `sass` 1.108.2 que instala, en un proyecto creado con `ng new` con SCSS, con `ng build` y `ng serve`.

**Ejecuta `ng` desde la raíz del workspace.** El plugin lee `frisket.config.mjs` y tus archivos desde el directorio de trabajo. Los scripts de `npm` de `ng new` se ejecutan ahí.

**Mantén `dist` y `.angular/cache` en `.gitignore`.** El plugin lee cada archivo del proyecto que `.gitignore` no excluye. El `.gitignore` de `ng new` ya enumera `/dist` y `/.angular/cache`; déjalos ahí.

**Nombra las clases de formulario en `keep` si les das estilos.** Los formularios de Angular añaden `ng-valid`, `ng-invalid`, `ng-touched` y las demás a cada control desde el propio código de Angular, que el plugin no lee, así que una regla como `input.ng-invalid.ng-touched` se elimina. Añade `keep: [".ng-{valid,invalid,pending,pristine,dirty,touched,untouched,submitted}"]`; [Clases que añade un framework](../finding-classes.md#clases-que-añade-un-framework) dice qué elemento recibe cada una.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
