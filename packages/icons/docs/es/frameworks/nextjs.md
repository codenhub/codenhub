---
title: Next.js
description: Next.js no tiene pipeline de Vite, así que usa Tailwind v4, frisket mediante PostCSS o imports de familias en CSS simple.
order: 2
source: be26024c772b652c8b25a1926b16a232612766bf
---

# Next.js

Next.js compila con webpack o Turbopack en lugar de Vite, así que `@codenhub/icons/vite` y el SVG en línea se toman el día libre aquí. Los otros tres métodos de entrega funcionan tal como cabría esperar — y como los tres producen CSS plano, el App Router, los React Server Components y el streaming no se ven afectados en absoluto.

## Tailwind CSS v4

Si tu aplicación Next.js ya usa Tailwind v4 a través de `@tailwindcss/postcss`, un import en tu hoja de estilos global cubre todas las familias salvo las de marcas:

```css
/* app/globals.css */
@import "tailwindcss";
@import "@codenhub/icons/tw";
```

Se emiten únicamente los iconos que usa tu marcado. `/tw` nunca resuelve las familias de marcas `simple-icons` y `logos`; para usar una, declara el plugin con `families` nombrándola, como se indica en [Tailwind CSS § Configurar el plugin](../delivery/tailwind.md#configurar-el-plugin).

## frisket

Sin Tailwind, registra [`frisket/postcss`](https://docs.codenhub.dev/frisket/postcss/) con la fuente de iconos en `postcss.config.mjs`:

```js
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/postcss";

export default {
  plugins: [frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
};
```

Después añade el import del paquete a tu hoja de estilos global. El plugin añade las reglas de los iconos, reglas base incluidas, a la hoja de estilos que contiene este import:

```css
/* app/globals.css */
@import "@codenhub/icons";
```

`frisket/postcss` lee cada archivo dentro de la carpeta en la que corre el build, así que `app/`, `components/` y las páginas `.mdx` no necesitan ninguna entrada en `content`. Turbopack, el bundler por defecto desde Next.js 16, no carga ese import por sí mismo, así que deja `injectBase` en su valor por defecto: el plugin escribe las reglas base, y se distribuyen una sola vez. Esta configuración necesita Turbopack, ya que `next build --webpack` rechaza un plugin de PostCSS dado como función. Consulta [frisket](../delivery/frisket.md).

## CSS simple

Cero configuración y sin plugin, intercambiando tamaño de hoja de estilos por simplicidad:

```css
/* app/globals.css */
@import "@codenhub/icons/style.css";
@import "@codenhub/icons/lucide";
```

Importa las reglas base por su archivo, `@codenhub/icons/style.css`. Turbopack, el bundler por defecto desde Next.js 16, no resuelve el `@import "@codenhub/icons"` sin ruta a nada, así que las reglas de la familia llegarían sin las reglas base y ningún icono se renderizaría.

Consulta [CSS simple](../delivery/plain-css.md).

## Ver también

- [Métodos de entrega](../delivery/index.md) — cómo se comparan los métodos.
- [Conceptos](../concepts.md) — resolución de nombres y formas del marcado.
- [SvelteKit](sveltekit.md) — la contraparte basada en Vite, si quieres comparar configuraciones.
- [API de JavaScript](../javascript-api.md) — lo siguiente en el orden de lectura, para generación programática de CSS o SVG.
