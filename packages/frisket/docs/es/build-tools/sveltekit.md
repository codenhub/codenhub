---
title: SvelteKit
description: Añade frisket/vite a un proyecto de SvelteKit en vite.config.ts, y lo que significa la advertencia de SvelteKit sobre transformIndexHtml.
order: 2
source: adba797c5ab20869401d73487d83f3f88f6c6051
---

# SvelteKit

SvelteKit es en sí mismo un plugin de Vite, así que `frisket` va junto a él en `vite.config.ts`, como [el plugin de Vite](../vite.md). Probado con SvelteKit 3.5.2 y Svelte 5.60.2, sobre Vite 8.4.2, con la plantilla `minimal` de `sv create`.

## Configuración

Instala `frisket`:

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

Añade el plugin antes de `sveltekit()`, manteniendo las opciones que tu plantilla le pasa a `sveltekit()`, como su adaptador:

```ts
// vite.config.ts
import adapter from "@sveltejs/adapter-auto";
import { sveltekit } from "@sveltejs/kit/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(frisketConfig), sveltekit({ adapter: adapter() })],
});
```

Importa la hoja de estilos desde el layout raíz, para que cada página la reciba:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../widgets.css";

  let { children } = $props();
</script>

{@render children()}
```

## Comprobarlo

Ejecuta `npm run build`. Tanto la hoja de estilos del cliente en `.svelte-kit/output/client/_app/immutable/assets/` como la copia del servidor contienen la regla `.widget` y ningún `.gadget`.

`npm run dev` también recorta, y una clase que añades a un componente recibe su regla un momento después. El HTML renderizado en el servidor incrusta la hoja de estilos tal como estaba cuando arrancó el servidor, y el script de cliente de Vite la cambia por la actualizada en cuanto se carga la página.

## Lo que conviene saber

SvelteKit imprime esta advertencia en cada build y cada vez que arranca el servidor de desarrollo:

```text
transform_index_html_unsupported
The following plugins may not work correctly because they use the `transformIndexHtml` hook which is not supported:
  - frisket
```

SvelteKit escribe su propio HTML, así que `frisket` no puede añadirle un `<link>`. Eso no cambia nada para una hoja de estilos propia, que importas tú. Un paquete que publica una hoja de estilos propia, como `@codenhub/icons`, aquí no recibe ningún enlace automático: importa su módulo desde el layout raíz, como `import "virtual:icons.css";`, tal como explica [La hoja de estilos propia de un source](../vite.md#la-hoja-de-estilos-propia-de-un-source).

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
