---
title: Nuxt
description: Add frisket/vite to a Nuxt project through the vite key of nuxt.config.ts, import the stylesheet from a component, and name files outside app/ in content.
order: 3
---

# Nuxt

Nuxt builds with Vite, so `frisket` joins it as [the Vite plugin](../vite.md), passed through the `vite` key of `nuxt.config.ts`. Tried with Nuxt 4.7.1, which ran Vite 8.4.2, on the `minimal` template of `create-nuxt`.

## Setup

Install `frisket`:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root. The path is read from the folder you run Nuxt in, the project root, so it includes `app/`:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./app/assets/widgets.css")],
};
```

Add the plugin to Nuxt's Vite config:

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

Import the stylesheet from a component, such as `app.vue` or a layout:

```vue
<!-- app/app.vue -->
<script setup lang="ts">
import "~/assets/widgets.css";
</script>

<template>
  <p class="widget">Hello</p>
</template>
```

## Check it

Run `npm run build`. The stylesheet under `.output/public/_nuxt/`, named `entry.<hash>.css`, holds the `.widget` rule and no `.gadget`.

## What to know

**Import the stylesheet from a component, not from the `css` option.** A stylesheet listed in `nuxt.config.ts` as `css: ["~/assets/widgets.css"]` is trimmed in a build, but in dev Nuxt links the file itself, without asking Vite, so the dev server serves it whole beside the trimmed copy.

**Files outside `app/` are not read.** Nuxt gives Vite the `app/` folder as its root, and the plugin reads the files under the Vite root. A class named only in `shared/` or `server/` loses its rule, so name those folders in `content`, which is read from `app/` too:

```js
export default {
  sources: [css("./app/assets/widgets.css")],
  content: ["../shared/**/*.ts"],
};
```

**In dev, restart the server after you start using a class.** Nuxt runs the client and the server through two Vite builds, each with its own cache, and while the server runs, only the server's copy of the stylesheet is rewritten, so a class you add may not get its rule on the page until you restart `npm run dev`. The build is not affected.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
