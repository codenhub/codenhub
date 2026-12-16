---
title: React Router
description: Añade frisket/vite en vite.config.ts a una app de React Router en modo framework, que es adonde se mudaron las apps de Remix 2.
order: 4
source: 499e65f283ed44a6ab92e3132f32c7cdbc8b5458
---

# React Router

React Router en modo framework genera con Vite, así que `frisket` va junto a `reactRouter()` en `vite.config.ts`, como [el plugin de Vite](../vite.md). Probado con React Router 8.5.4, sobre Vite 8.4.2, con la plantilla por defecto de `create-react-router`, que activa el renderizado en el servidor y Tailwind CSS.

**¿Vienes de Remix?** Remix 2 se fusionó con React Router: `create-remix` ahora te remite a `create-react-router`, y una app de Remix 2 se actualiza a React Router y después sigue esta página. Remix 3 es un framework distinto que no genera con Vite, así que esta página no lo cubre.

## Configuración

Instala `frisket`:

```sh
npm install -D frisket
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto:

```js
// frisket.config.mjs
export default {
  sources: ["./app/widgets.css"],
};
```

Añade el plugin el primero en `vite.config.ts`, manteniendo los plugins que ya tiene tu plantilla:

```ts
// vite.config.ts
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(frisketConfig), tailwindcss(), reactRouter()],
  // …las demás opciones de la plantilla…
});
```

Importa la hoja de estilos desde `app/root.tsx`, junto a la propia de la plantilla:

```tsx
// app/root.tsx
import "./app.css";
import "./widgets.css";
```

Una hoja de estilos enlazada a través de `links` con un import `?url`, como `import widgetsHref from "./widgets.css?url"`, se recorta de la misma manera. El archivo que escribe un build para ella lleva el nombre de la copia del plugin, como `0-0-._app_widgets.css-<hash>.css`, en lugar de `widgets-<hash>.css`.

## Comprobarlo

Ejecuta `npm run build`. La hoja de estilos del cliente en `build/client/assets/` contiene la regla `.widget` y ningún `.gadget`, y lo mismo el build del servidor: los dos pasan por el plugin, sin nada que configurar para ninguno.

`npm run dev` también recorta. Una clase que añades a una ruta recibe su regla un momento después, sin reiniciar.

Tailwind CSS sigue haciendo su propio trabajo junto a `frisket`: escribe en `app.css` las utilidades que usa el proyecto, y `frisket` recorta `widgets.css`.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
