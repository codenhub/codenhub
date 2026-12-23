---
title: Nuxt
description: Add frisket/vite to a Nuxt project through the vite key of nuxt.config.ts, import the stylesheet from a component, and name files outside app/, such as nuxt.config.ts with its page transitions, in content.
order: 3
---

# Nuxt

Nuxt builds with Vite, so `frisket` joins it as [the Vite plugin](../vite.md), passed through the `vite` key of `nuxt.config.ts`. Tried with Nuxt 4.7.1, which ran Vite 8.4.4, on the `minimal` template of `create-nuxt`.

## Setup

Install `frisket`:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root. The path is read from the folder you run Nuxt in, the project root, so it includes `app/`:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./app/assets/widgets.css"],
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
  stylesheets: ["./app/assets/widgets.css"],
  content: ["../shared/**/*.ts"],
};
```

**A page transition named in `nuxt.config.ts` needs that file in `content`.** `app: { pageTransition: { name: "page" } }` makes Vue add `page-enter-active` and the rest of its set. `frisket` reads the name wherever it is written, but `nuxt.config.ts` stands outside `app/`, so its rules are dropped until `content` names the file:

```js
export default {
  stylesheets: ["./app/assets/widgets.css"],
  content: ["../nuxt.config.ts"],
};
```

A transition named in `app/`, by `definePageMeta({ pageTransition: { name: "page" } })` or by `<NuxtPage :transition="{ name: 'page' }" />`, needs nothing.

**In dev, a class you start using gets its rule without a restart.** Nuxt runs the client and the server through two Vite servers, each with its own cache, and a change rewrites the stylesheet in both, so the page updates in place and the next page the server renders has the rule too.

**Name the link classes in `keep` if you style them.** `<NuxtLink>` adds `router-link-active` and `router-link-exact-active` to a link to the current page from Nuxt's own code, which the plugin does not read, so a rule for either is dropped. Add `keep: [".router-link-{active,exact-active}"]`, or give the link `active-class="active"`, which your file then writes; [Classes a framework adds](../finding-classes.md#classes-a-framework-adds) lists others.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
