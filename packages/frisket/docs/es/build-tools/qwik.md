---
title: Qwik City
description: Añade frisket/vite a una app de Qwik City en vite.config.ts, antes de qwikCity() y qwikVite().
order: 5
source: 80719fd9c6c6f24cfcbbf7f9edf72bf7941c88ef
---

# Qwik City

Qwik City genera con Vite, así que `frisket` va junto a sus plugins en `vite.config.ts`, como [el plugin de Vite](../vite.md). Probado con Qwik y Qwik City 1.20.5, sobre Vite 7.3.7, con la plantilla inicial `empty` de `create-qwik`.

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

Añade el plugin el primero en los `plugins` de `vite.config.ts`, y deja el resto del archivo de la plantilla inicial como está:

```ts
// vite.config.ts
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

// …los imports y las comprobaciones de la plantilla inicial…

export default defineConfig(({ command, mode }): UserConfig => {
  return {
    plugins: [frisket(frisketConfig), qwikCity(), qwikVite(), tsconfigPaths({ root: "." })],
    // …las demás opciones de la plantilla inicial…
  };
});
```

Importa la hoja de estilos desde `src/root.tsx`, o desde un layout:

```tsx
// src/root.tsx
import "./global.css";
import "./widgets.css";
```

## Comprobarlo

Ejecuta `npm run build`. La hoja de estilos de `dist/assets/` contiene la regla `.widget` y ningún `.gadget`, y lo mismo el build de servidor que escribe un adaptador, como hace `npm run build.preview` en `server/`.

`npm run dev` también recorta. Una clase que añades a una ruta recibe su regla un momento después, sin reiniciar.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
