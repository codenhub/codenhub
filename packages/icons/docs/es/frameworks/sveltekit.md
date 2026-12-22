---
title: SvelteKit
description: SvelteKit se apoya en Vite y frisket lee los archivos .svelte, así que la configuración es un plugin y un import en el layout.
order: 3
source: 61a01c1a524453740e1711d70011a0b7588bccd8
---

# SvelteKit

SvelteKit se apoya en Vite, y `frisket/vite` lee cada archivo `.svelte` del proyecto. El único paso extra es el mismo que necesita Astro: SvelteKit renderiza las páginas por su cuenta en lugar de hacerlo como entradas HTML de Vite, así que hay que importar a mano la hoja de estilos generada.

## frisket

Añade [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) con el preset de iconos en `vite.config.ts`, junto a `sveltekit()`:

```ts
import { sveltekit } from "@sveltejs/kit/vite";
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [sveltekit(), frisket({ presets: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
});
```

```css
/* src/app.css */
@import "@codenhub/icons";
```

Después importa ambas hojas de estilos desde el layout raíz, para que todas las páginas las carguen:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../app.css";
  import "virtual:icons.css";

  let { children } = $props();
</script>

{@render children()}
```

`frisket/vite` enlaza su hoja de estilos desde las páginas HTML que Vite sirve o compila, y SvelteKit renderiza sus páginas por su cuenta, así que el import de `virtual:icons.css` es lo que pone las reglas de máscara en la página. Sin él, las reglas base siguen aplicando y cada icono se renderiza como un cuadrado sólido de su color.

`frisket` lee cada archivo del proyecto desde disco antes de que Vite transforme ninguno, así que no hace falta una entrada `content` para los archivos dentro de la raíz del proyecto. El [SVG en línea](../delivery/vite.md) también funciona directamente sobre archivos `.svelte`.

## Otros métodos

[Tailwind CSS v4](../delivery/tailwind.md) y [CSS simple](../delivery/plain-css.md) funcionan en SvelteKit de la misma manera que en cualquier otro sitio. Una single-page app de Vite con un `index.html`, como una construida con Vue o Solid, recibe la hoja de estilos enlazada y no necesita import en el layout; un framework que renderiza su propio HTML, como Nuxt o SolidStart, necesita el import igual que SvelteKit.

## Ver también

- [frisket](../delivery/frisket.md) — las opciones del preset y dónde queda su CSS.
- [Métodos de entrega](../delivery/index.md) — cómo se comparan los métodos.
- [API de JavaScript](../javascript-api.md) — lo siguiente en el orden de lectura, para generación programática de CSS o SVG.
