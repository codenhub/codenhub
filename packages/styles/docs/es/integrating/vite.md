---
title: Vite
description: Incluir solo las clases que usan tus páginas desde un proyecto Vite que no usa Tailwind, con el plugin de Vite de frisket y el preset del paquete.
order: 6
source: 2c10fa71dfaff6b5bf9aa0bb6c268b23c373f451
---

# Vite

La hoja de estilos compilada contiene todas las clases del paquete, así que una página de ajustes que usa unos botones, una tarjeta y un formulario también se lleva las tablas, los tooltips y las alertas, por si cambia de idea. En un proyecto Vite que no usa Tailwind CSS, el plugin de Vite de [frisket](https://docs.codenhub.dev/frisket/) lo resuelve sin tocar tus imports. frisket es un paquete aparte que escribe solo el CSS que usa un proyecto, y este paquete le da un _preset_: `styles()` de `@codenhub/styles/frisket`, que le dice a frisket qué palabras son clases de StyleKit y escribe sus reglas. Cuando Vite arranca, el plugin lee los archivos de tu proyecto en busca de nombres de clase y cambia la hoja de estilos que importas por una con solo las clases de StyleKit que usan esos archivos, y las [utilidades de Tailwind](./without-a-bundler.md#utilidades-de-tailwind) que nombran, como `flex` y `mt-4`. No hay comando que ejecutar ni archivo de salida que nombrar: añades el plugin a `vite.config.ts` y el resto del proyecto queda como estaba.

Un proyecto que ya usa Tailwind CSS v4 no necesita el plugin. Su propio build recorta el [punto de entrada de código fuente](./tailwind.md) de la misma manera. Un proyecto sin Vite, con otro bundler o sin ninguno, escribe la hoja de estilos recortada con el [comando `frisket build`](./without-a-bundler.md#generar-solo-las-clases-que-usas).

## Añadir el plugin

Con el paquete instalado como en [Configuración inicial](../setup.md#instalación), instala frisket como dependencia de desarrollo:

```sh
npm install --save-dev frisket
```

Después añade su plugin a tu configuración de Vite, con el preset de este paquete:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ presets: [styles()] })],
});
```

`styles` también se exporta con ese nombre, como en `import { styles } from "@codenhub/styles/frisket"`. Un proyecto que también genera con el comando `frisket build` guarda el objeto en un archivo `frisket.config.mjs`, y el plugin lee ese archivo cuando no recibe ningún argumento, para que los dos nunca discrepen:

```js
// frisket.config.mjs
import styles from "@codenhub/styles/frisket";

export default { presets: [styles()] };
```

```ts
// vite.config.ts
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket()],
});
```

[La configuración de frisket](https://docs.codenhub.dev/frisket/configuration/) muestra cómo añadir el preset de otro paquete o una hoja de estilos tuya junto a este.

Mantén el import que ya tienes, desde tu entrada de JavaScript o tu hoja de estilos global:

```ts
// main.ts
import "@codenhub/styles";
```

```css
/* app.css */
@import "@codenhub/styles";
@import "@codenhub/styles/aesthetics/neobrutalism";
```

Esa es toda la configuración. `vite` y `vite build` sirven y publican ahora una hoja de estilos recortada a las clases que nombra la página de ajustes: `section`, `stack`, `text-title`, `btn` y las demás, y ninguno de los componentes que nunca usa. En una página con un botón `btn primary`, la hoja de estilos recortada ocupa unos 34 KB minificada (7 KB con gzip), donde la completa ocupa unos 249 KB (20 KB). El propio minificador de CSS de Vite puede añadir a las dos: para sus navegadores de destino por defecto, Vite 8 escribe una alternativa junto a cada color `light-dark()`.

## Qué imports se recortan

Se recortan la hoja de estilos completa, `/components`, `/native` y las estéticas. `/theme` y `/palette` se cargan enteras, exactamente como sin el plugin:

| Import                                    | Con el plugin                                 |
| ----------------------------------------- | --------------------------------------------- |
| `@codenhub/styles`                        | Recortada a las clases que usan tus archivos. |
| `@codenhub/styles/aesthetics`             | Recortada, cada estética a las clases usadas. |
| `@codenhub/styles/aesthetics/<name>`      | Recortada a las clases usadas.                |
| `@codenhub/styles/components` y `/native` | Recortada a las clases que usan tus archivos. |
| `/theme` y `/palette`                     | Entera.                                       |
| Las rutas `/tw`                           | Sin tocar; son código fuente de Tailwind.     |

Cada una se recorta a partir de su propio archivo, así que `/components` recortada sigue sin reset ni helpers de layout, y `/native` recortada conserva sus mapeos sin clases.

La hoja de estilos recortada contiene lo que [`frisket build`](./without-a-bundler.md#lo-que-contiene-la-hoja-de-estilos) escribe para este paquete: el tema y sus tokens, el reset donde la hoja de estilos lo tiene, que `/components` no tiene, las reglas base de las que depende cada componente, las cuatro clases que se conservan las nombre o no un archivo (`.dark`, `.theme-dark`, `.theme-light` y `.disabled`), cada clase de StyleKit que usan tus archivos, y cada [utilidad de Tailwind](./without-a-bundler.md#utilidades-de-tailwind) que nombran, escrita en la que importes de `@codenhub/styles`, `/components` y `/native`, y nunca en una estética. Siempre va minificada. Una estética que importas se recorta igual, a sus reglas para las clases que usan tus archivos. El import ya dice qué estéticas quieres, así que aquí `styles()` no necesita la opción `aesthetics`; esa opción es para el comando, que no tiene import que leer.

Cómo se reemplaza un import, dónde lo resuelve Vite y qué pasa cuando tu propio `resolve.alias` ya asocia `@codenhub/styles` son cosas del plugin, así que las explica [el plugin de Vite de frisket](https://docs.codenhub.dev/frisket/vite/). Un caso que conviene conocer: una URL `pkg:` de Sass, como en `@use "pkg:@codenhub/styles"`, la resuelve Sass sin preguntar a Vite, así que se publica la hoja de estilos entera. Escribe `@use "@codenhub/styles"` en su lugar.

## Qué archivos se leen

Se lee todo lo que hay bajo la raíz de Vite, como lee un proyecto la detección automática de fuentes de Tailwind, salvo lo que al leerlo solo añadiría clases que tus páginas no usan: lo que excluye tu `.gitignore`, `node_modules`, la salida del build de Vite, las hojas de estilos y los archivos binarios. La página [Finding classes](https://docs.codenhub.dev/frisket/finding-classes/) de frisket enumera cada regla. La opción `content` del plugin añade archivos fuera de la raíz, como una carpeta de componentes compartida en un monorepo, como en `frisket({ presets: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })`.

El preset de este paquete también omite cualquier copia de los propios archivos del paquete, como una hoja de estilos que escribió `chs build` o `frisket build`, una copia de su lista de clases o un archivo copiado de su `dist/`, con las reglas de [Cómo se encuentran las clases](./without-a-bundler.md#cómo-se-encuentran-las-clases). Cada una nombra todas las clases del paquete y conservaría la hoja de estilos entera.

Los nombres de clase se encuentran como palabras: cuenta una clase escrita completa en cualquier archivo, fuera de un comentario o de la prosa de una página, y una clase que tu código arma al renderizar, como en `` `btn ${tone}` ``, nunca se encuentra. [Cómo se encuentran las clases](./without-a-bundler.md#cómo-se-encuentran-las-clases) explica las reglas y las dos salidas. Una de ellas es más fácil aquí: una lista de clases permitidas es cualquier archivo de texto bajo la raíz, como `stylekit-classes.txt` con un nombre de clase por línea, y el plugin lo lee como el resto, sin opción que configurar. Los diez prefijos de variante, como `md:lg` y `hover:primary`, funcionan como describe [Variantes](./without-a-bundler.md#variantes).

frisket también elimina las reglas de elementos y atributos que tus archivos nunca muestran, así que `[data-theme=dark]` desaparece cuando nada en tus archivos escribe `data-theme`, mientras `.theme-dark` se queda. Cuando un script fuera de tus archivos pone uno de esos atributos, como un selector de tema de otro paquete que pone `data-theme`, `data-contrast` o `data-motion` en `<html>`, nómbralo en el [`keep`](https://docs.codenhub.dev/frisket/configuration/#keep) de frisket, como en `frisket({ presets: [styles()], keep: ["[data-theme]"] })`.

Mientras corre el servidor de desarrollo, guardar un archivo que nombra una clase nueva actualiza la hoja de estilos en el sitio, y quitar el último uso de una clase elimina su regla. [El plugin de Vite de frisket](https://docs.codenhub.dev/frisket/vite/#live-update) describe las actualizaciones en vivo, `vite build --watch`, la carpeta de caché en la que se escriben los archivos recortados y cada error con el que el plugin puede detener Vite.

## Requisitos

- **frisket:** 0.8.x. El paquete declara frisket como dependencia peer opcional, `^0.8.0`, así que instalar el paquete nunca instala frisket. Por debajo de 1.0, un rango con caret solo acepta parches, así que npm rechaza otra versión menor de frisket, como 0.7 o 0.9, junto a esta versión con `ERESOLVE`. Hasta su versión 0.16, este paquete aceptaba frisket `^0.3.0 || ^0.4.0 || ^0.5.1`.
- **Vite:** las versiones que soporta el plugin de frisket, 5.0.0 o posterior.
- **Node.js:** 24 o posterior en la máquina que ejecuta Vite.
- **Tailwind:** ninguno. Un proyecto que usa Tailwind CSS v4 recorta con el [punto de entrada de código fuente](./tailwind.md) y no necesita el plugin.

`styles({ aesthetics: ["nope"] })` lanza `unknown aesthetic "nope"; choose from ...` cuando Vite carga la configuración, nombrando las estéticas que trae esta versión, así que una errata detiene Vite en lugar de publicar una hoja de estilos sin su estética.

## Migrar desde `viteStyles`

Hasta 0.12.0, el paquete traía su propio plugin de Vite, `viteStyles` de `@codenhub/styles/vite`. 0.13.0 lo elimina: el plugin de frisket hace el mismo trabajo con el preset de este paquete, y con los presets de otros paquetes a su lado. Instala frisket y después, en `vite.config.ts`, reemplaza el import de `viteStyles` y su plugin por el plugin de frisket y el preset de este paquete, y pasa a él cualquier `content` que le dieras a `viteStyles`:

```ts
// vite.config.ts
import styles from "@codenhub/styles/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [frisket({ presets: [styles()], content: ["../../packages/ui/src/**/*.{vue,ts}"] })],
});
```

Tus imports, los imports que se recortan y la hoja de estilos a la que se recortan siguen igual. Los mensajes que imprime Vite empiezan por `frisket/vite:` en lugar de `@codenhub/styles/vite:`, y los archivos recortados pasan de `node_modules/.vite/codenhub-styles/` a la carpeta propia de frisket en la caché de Vite.

## Comprobar que funciona

Renderiza un elemento con estilo, como en [Integración → Comprobar que funciona](./index.md#comprobar-que-funciona):

```html
<button class="btn primary">Save changes</button>
```

Un botón redondeado relleno del color primario significa que la hoja de estilos se cargó. Para ver el recorte, ejecuta `vite build` y compara el tamaño que imprime para el archivo CSS de `dist/assets/` con el que imprime sin el plugin.

## Siguiente paso

Vuelve al recorrido principal: [Construir una pantalla](../concepts.md) añade la primera tarjeta y el primer formulario a la página de ajustes. Cada clase que añadas ahí llega a la hoja de estilos en cuanto guardas.
