---
title: frisket
description: El preset de iconos para frisket, que escribe solo los iconos que usan tus archivos, desde Vite, PostCSS o un comando.
order: 3
source: 01fd8491dea9d5d36d65a079cfdc2a01bcf55b16
---

# frisket

Sin Tailwind CSS, los iconos que usa tu marcado llegan a un build mediante [`frisket`](https://docs.codenhub.dev/frisket/), un paquete aparte que lee los archivos de tu proyecto, encuentra las clases que nombran y le pide a cada paquete que enumera, llamado _preset_, las reglas que necesitan esas clases. `@codenhub/icons/frisket` es el preset de este paquete: a partir de las clases de icono encontradas, escribe las reglas base `.ic` y una regla de máscara por icono, así que una página con tres iconos recibe unos 10 KB de CSS en lugar de una familia entera. De las clases de tamaño, movimiento y hover de las reglas base, como `ic-lg`, `ic-anim-spin` e `ic-on-hover`, escribe solo las que nombran tus archivos, así que escribe cada una entera, como escribes una clase de icono, en lugar de armarla por partes en un script. El preset aporta los cinco keyframes de movimiento. Por defecto, `frisket` elimina los que no se usan. Por ejemplo, `ic-lg` por sí sola no conserva ninguno e `ic-anim-spin` conserva la animación de giro.

`frisket` se ejecuta de tres formas, todas a partir de la misma configuración:

| Si tu proyecto…                                                                | Ruta                                                            |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Compila con Vite (o un framework basado en Vite)                               | [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/)       |
| Ejecuta un pipeline de PostCSS pero no Vite (Next.js, otros)                   | [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) |
| No ejecuta ninguno de ellos, pero puede ejecutar un comando antes de desplegar | [`frisket build`](https://docs.codenhub.dev/frisket/command/)   |

Esta página cubre lo que es propio de los iconos: las opciones del preset y dónde queda su CSS. Cómo lee archivos cada ruta, las actualizaciones en vivo y sus errores corresponden a la documentación de `frisket`, enlazada arriba.

## Configuración

Instala `frisket` junto a este paquete. Es una herramienta de build, así que va en `devDependencies`:

```sh
pnpm add -D frisket
```

Luego enumera el preset en un archivo de configuración, con las familias contra las que resuelve:

```js
// frisket.config.mjs
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";

export default {
  presets: [icons({ defaultPrefix: "lucide", families: [lucide] })],
};
```

Cada ruta recibe esa configuración. Con Vite:

```js
// vite.config.mjs
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import config from "./frisket.config.mjs";

export default defineConfig({ plugins: [frisket(config)] });
```

Con PostCSS, antes de `postcss-import` cuando lo uses:

```js
// postcss.config.mjs
import frisket from "frisket/postcss";

import config from "./frisket.config.mjs";

export default { plugins: [frisket(config)] };
```

O con el comando, que lee los archivos del proyecto, y además los que nombres, y escribe una hoja de estilos:

```sh
npx frisket build --content "templates/**/*.html" --output static/app.css
```

[Configuración](https://docs.codenhub.dev/frisket/configuration/) cubre el archivo de configuración, su opción `content`, para archivos fuera del proyecto, y `scan: false`, que lee solo los archivos que nombra `content`.

## Opciones

| Opción          | Propósito                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `families`      | Familias contra las que resolver, como la exportación por defecto de `@codenhub/icons/data/lucide`. No se incluye ninguna por defecto, tampoco las de marcas. |
| `defaultPrefix` | Familia contra la que se resuelve un nombre sin calificar, como `ic-heart`. No hay valor por defecto.                                                         |
| `prefix`        | Prefijo de clase. Por defecto `ic`.                                                                                                                           |
| `strokeWidth`   | Valor por defecto para familias de trazos cuyas clases no llevan modificador.                                                                                 |
| `injectBase`    | Si se escriben las reglas base `.ic`. Por defecto `true`.                                                                                                     |
| `attribution`   | `auto` u `off`. Consulta [Licencias](../licensing.md).                                                                                                        |

Una familia es un valor de JavaScript, así que un conjunto adoptado con [`adoptIconifySet`](../javascript-api.md#conjuntos-de-iconos-de-terceros) va en `families` igual que uno incluido en el paquete.

## Dónde queda el CSS

El preset escribe sus reglas como una hoja de estilos propia, entregada junto al import de `@codenhub/icons` y no en su lugar. Ese import sigue significando una sola cosa en todas partes: las reglas base.

- **Vite** sirve las reglas como el módulo `virtual:icons.css` y lo enlaza desde cada página HTML que sirve o compila. Un build sin página HTML propia, como un framework que escribe su propio HTML, importa el módulo desde su entrada de JavaScript: `import "virtual:icons.css";`. [Frameworks](../frameworks/index.md) muestra dónde para cada uno.
- **PostCSS** añade las reglas al final de cada hoja de estilos que tiene `@import "@codenhub/icons";`. Impórtalo desde una única hoja de estilos global, y las reglas llegan una sola vez.
- **El comando** escribe las reglas en su archivo de salida, después de cualquier preset enumerado antes que este. Enlaza ese archivo; ya contiene las reglas base, así que no hay nada más que importar.

```css
/* With Vite or PostCSS */
@import "@codenhub/icons";
```

Ese import trae las reglas base, y el preset también las escribe salvo que `injectBase` sea `false`. Con Vite o PostCSS, `injectBase: false` las distribuye una sola vez, salvo en Next.js con Turbopack, que descarta ese import: ahí mantén el valor por defecto, como muestra [Next.js](../frameworks/nextjs.md). Mantén el valor por defecto con el comando, cuya salida es la única hoja de estilos que enlazas.

## Cómo se encuentran las clases

`frisket` reclama cada palabra con forma de clase de icono, como `ic-heart`, `md:ic-lg` o `ic-lucide-heart/1.5`, en los archivos que lee: el proyecto entero, en cada ruta, y además los archivos que nombres. [Búsqueda de clases](https://docs.codenhub.dev/frisket/finding-classes/) indica cuáles son esos archivos.

Escribe cada clase de icono completa: una clase armada en tiempo de ejecución, como `` `ic-${name}` ``, no está en ningún archivo, así que su icono no recibe regla. Cuando el nombre viene de datos, enumera completa cada clase que puede tomar en un archivo que `frisket` lea, o usa [un módulo por icono](vite.md#un-módulo-por-icono) con Vite.

Una clase que no se resuelve a ningún icono, como un `ic-lucide-hart` mal escrito, no recibe regla y no detiene nada: de lo contrario, una palabra que solo parece una clase, como un texto `ic-` en un comentario, detendría un build.

## Ver también

- [Métodos de entrega](index.md) — cómo se comparan los métodos.
- [SVG en línea](vite.md) — el siguiente método de entrega, para iconos como elementos `<svg>` sin hoja de estilos.
- [`frisket`](https://docs.codenhub.dev/frisket/) — las rutas, su configuración y sus errores.
