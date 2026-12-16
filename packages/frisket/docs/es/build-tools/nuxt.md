---
title: Nuxt
description: Añade frisket/vite a un proyecto de Nuxt a través de la clave vite de nuxt.config.ts, importa la hoja de estilos desde un componente y nombra en content los archivos que están fuera de app/.
order: 3
source: cb26b7f722390925af9f2616cb5f75edb7deb5a9
---

# Nuxt

Nuxt genera con Vite, así que `frisket` se une a él como [el plugin de Vite](../vite.md), pasado a través de la clave `vite` de `nuxt.config.ts`. Probado con Nuxt 4.7.1, que ejecutaba Vite 8.4.4, con la plantilla `minimal` de `create-nuxt`.

## Configuración

Instala `frisket`:

```sh
npm install -D frisket
```

Enumera tu hoja de estilos en `frisket.config.mjs`, en la raíz del proyecto. La ruta se lee desde la carpeta en la que ejecutas Nuxt, la raíz del proyecto, así que incluye `app/`:

```js
// frisket.config.mjs
export default {
  sources: ["./app/assets/widgets.css"],
};
```

Añade el plugin a la configuración de Vite de Nuxt:

```ts
// nuxt.config.ts
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  vite: {
    plugins: [frisket(frisketConfig)],
  },
});
```

Importa la hoja de estilos desde un componente, como `app.vue` o un layout:

```vue
<!-- app/app.vue -->
<script setup lang="ts">
import "~/assets/widgets.css";
</script>

<template>
  <p class="widget">Hello</p>
</template>
```

## Comprobarlo

Ejecuta `npm run build`. La hoja de estilos de `.output/public/_nuxt/`, llamada `entry.<hash>.css`, contiene la regla `.widget` y ningún `.gadget`.

## Lo que conviene saber

**Importa la hoja de estilos desde un componente, no desde la opción `css`.** Una hoja de estilos enumerada en `nuxt.config.ts` como `css: ["~/assets/widgets.css"]` se recorta en un build, pero en desarrollo Nuxt enlaza el archivo directamente, sin preguntarle a Vite, así que el servidor de desarrollo la sirve entera junto a la copia recortada.

**Los archivos que están fuera de `app/` no se leen.** Nuxt le da a Vite la carpeta `app/` como raíz, y el plugin lee los archivos que están bajo la raíz de Vite. Una clase nombrada solo en `shared/` o `server/` pierde su regla, así que nombra esas carpetas en `content`, que también se lee desde `app/`:

```js
export default {
  sources: [css("./app/assets/widgets.css")],
  content: ["../shared/**/*.ts"],
};
```

**En desarrollo, una clase que empiezas a usar recibe su regla sin reiniciar.** Nuxt ejecuta el cliente y el servidor a través de dos servidores de Vite, cada uno con su propia caché, y un cambio reescribe la hoja de estilos en los dos, así que la página se actualiza en el sitio y la siguiente página que renderiza el servidor también tiene la regla.

**Nombra las clases de enlace en `keep` si les das estilos.** `<NuxtLink>` añade `router-link-active` y `router-link-exact-active` a un enlace a la página actual desde el propio código de Nuxt, que el plugin no lee, así que una regla para cualquiera de las dos se elimina. Añade `keep: [".router-link-{active,exact-active}"]`, o dale al enlace `active-class="active"`, que entonces escribe tu archivo; [Clases que añade un framework](../finding-classes.md#clases-que-añade-un-framework) enumera otras.

## Siguiente

[Solución de problemas](../troubleshooting.md) parte de una regla que falta o de una que debería haberse ido.
