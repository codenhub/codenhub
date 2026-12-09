---
title: Astro
description: CSS simple y Tailwind v4 funcionan sin configuración; frisket necesita un import en un layout, y el SVG en línea omite Markdown.
order: 1
source: 97ffdabbd3cd8e099c1726b7e7d531915d393d84
---

# Astro

Astro corre sobre Vite, así que los cuatro [métodos de entrega](../delivery/index.md) están sobre la mesa. Dos de ellos funcionan sin ninguna configuración específica de Astro; `frisket` lleva una línea extra porque Astro renderiza su HTML fuera del propio pipeline HTML de Vite.

## CSS simple (sin configuración)

Importa las reglas base y una hoja de estilos de familia desde un layout o una hoja de estilos global:

```css
/* src/styles/icons.css */
@import "@codenhub/icons";
@import "@codenhub/icons/lucide";
```

```astro
---
import "../styles/icons.css";
---
<i class="ic-lucide-heart" aria-hidden="true"></i>
```

Astro resuelve directamente las exportaciones CSS del paquete. Este es el camino de menor esfuerzo — un import CSS y cero configuración — a cambio del tamaño de la hoja de estilos y sin modificador de grosor de trazo. Consulta [CSS simple](../delivery/plain-css.md).

Carga las reglas base con un `@import` de CSS, como arriba, o por su propia ruta desde el frontmatter: `import "@codenhub/icons/style.css";`. Un `import "@codenhub/icons";` en el frontmatter no carga ningún CSS, aunque `import "@codenhub/styles";` sí lo hace para ese paquete: en JavaScript, el nombre a secas de este paquete es su [API de JavaScript](../javascript-api.md). Nada avisa: el build termina bien mientras `ic-lg` y `--ic-size` no hacen nada.

## Tailwind CSS v4 (sin configuración)

Con `@tailwindcss/vite` configurado, añade un import a tu entrada de Tailwind:

```css
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Se emiten únicamente los iconos que usa tu marcado. Consulta [Tailwind CSS](../delivery/tailwind.md).

## frisket

Añade [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) con la fuente de iconos en `astro.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import { defineConfig } from "astro/config";
import frisket from "frisket/vite";

export default defineConfig({
  vite: {
    plugins: [frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
  },
});
```

Después importa la hoja de estilos generada una sola vez, desde un layout que usen todas las páginas:

```astro
---
import "../styles/global.css"; // tu hoja de estilos con @import "@codenhub/icons"
import "virtual:icons.css";
---
```

La primera línea corresponde a la hoja de estilos que ya lleve `@import "@codenhub/icons";`; las reglas base pueden vivir en cualquier hoja de estilos que cargue la página. La segunda línea es obligatoria y específica de Astro. `frisket/vite` enlaza la hoja de estilos desde las páginas HTML que Vite sirve o compila, y Astro renderiza sus páginas mediante su propio pipeline, así que este import explícito es lo que pone las reglas de máscara en la página. Sin él, el build termina bien, `@import "@codenhub/icons"` sigue aportando las reglas base y cada icono se renderiza como un cuadrado sólido de su color.

`frisket` lee cada archivo del proyecto desde disco, incluidos `.astro`, `.md` y `.mdx`, antes de que Vite transforme ninguno, así que no hace falta una entrada `content` para los archivos dentro de la raíz del proyecto. Consulta [frisket](../delivery/frisket.md).

Comprueba que cada clase que escribas se resuelva en una familia que hayas registrado. Un nombre de icono que la fuente no pueda resolver se queda sin regla y se renderiza como un cuadrado sólido. Nada lo reporta, en ningún entorno, no solo en Astro, así que el build queda en verde y la ausencia solo se ve en la página. El SVG en línea sí avisa, nombrando la clase y el archivo.

## SVG en línea

El [plugin de Vite](../delivery/vite.md), con `mode: "svg"`, funciona en Astro y reescribe etiquetas `<i class="ic-...">` dentro de archivos `.astro` — en la plantilla, en el frontmatter y en bloques `<script>`, cada uno escapado según su contexto. Una etiqueta de icono escrita dentro de una _cadena_ en una expresión de plantilla, como `{cond ? '<i class="ic-x"></i>' : ''}`, es el único lugar donde sale mal: se reescribe como marcado, sin escapar las comillas que la rodean, porque distinguirla de marcado como `{cond && <i class="ic-x" />}` requiere un parser. El SVG en línea puede entonces cerrar la cadena antes de tiempo. Mueve esa etiqueta al frontmatter o a un componente. Todo lo anterior sobre cómo entregar la hoja de estilos de máscaras deja de aplicar aquí: el plugin no emite reglas por icono, su `virtual:icons.css` está vacío, y una clase en cualquier elemento distinto de una etiqueta `<i>` no renderiza nada porque no hay hoja de estilos detrás.

Aun así, mantén `@import "@codenhub/icons"`. Un `<svg>` en línea se renderiza a `1em` por su cuenta, pero esa hoja de estilos base es lo que permite que `--ic-size` y las clases de tamaño `ic-xs`–`ic-xl` le lleguen. Consulta [SVG en línea](../delivery/vite.md).

`.md` y `.mdx` no se reescriben. Una clase de icono escrita en uno de esos archivos llega a la página como un elemento `<i>` pelado sin ninguna regla de máscara detrás, así que se renderiza como un cuadrado sólido con las reglas base cargadas, o como nada sin ellas. Tampoco nada lo reporta: la advertencia de clase sin resolver cubre únicamente los archivos que el plugin reescribe, así que una página así compila en verde y publica iconos rotos.

Hay dos salidas para esto:

- **En `.mdx`**, envuelve el icono en un componente y renderiza ese componente desde tu markdown: el componente vive en un archivo `.astro`, `.jsx` o `.tsx`, todos los cuales sí se reescriben.
- **En `.md` normal**, que no puede importar componentes, usa `frisket` en su lugar, que lee los archivos `.md` y `.mdx` como cualquier otra plantilla.

## Ver también

- [frisket](../delivery/frisket.md) y [SVG en línea](../delivery/vite.md) — los dos métodos con paso de build que conecta esta guía.
- [Métodos de entrega](../delivery/index.md) — cómo se comparan los métodos.
- [Next.js](nextjs.md) y [SvelteKit](sveltekit.md) — las otras guías de frameworks.
- [API de JavaScript](../javascript-api.md) — lo siguiente en el orden de lectura, para generación programática de CSS o SVG.
