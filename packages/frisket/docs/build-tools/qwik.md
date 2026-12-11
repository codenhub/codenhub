---
title: Qwik City
description: Add frisket/vite to a Qwik City app in vite.config.ts, before qwikCity() and qwikVite().
order: 5
---

# Qwik City

Qwik City builds with Vite, so `frisket` goes next to its plugins in `vite.config.ts`, as [the Vite plugin](../vite.md). Tried with Qwik and Qwik City 1.20.5, on Vite 7.3.7, with the `empty` starter of `create-qwik`.

## Setup

Install `frisket`:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
import { css } from "frisket";

export default {
  sources: [css("./src/widgets.css")],
};
```

Add the plugin first in the `plugins` of `vite.config.ts`, and leave the rest of the starter's file as it is:

```ts
// vite.config.ts
import frisket from "frisket/vite";

import frisketConfig from "./frisket.config.mjs";

// …the starter's imports and checks…

export default defineConfig(({ command, mode }): UserConfig => {
  return {
    plugins: [frisket(frisketConfig), qwikCity(), qwikVite(), tsconfigPaths({ root: "." })],
    // …the starter's other options…
  };
});
```

Import the stylesheet from `src/root.tsx`, or from a layout:

```tsx
// src/root.tsx
import "./global.css";
import "./widgets.css";
```

## Check it

Run `npm run build`. The stylesheet under `dist/assets/` holds the `.widget` rule and no `.gadget`, and so does the server build an adapter writes, as `npm run build.preview` does into `server/`.

`npm run dev` trims too. A class you add to a route gets its rule a moment later, with no restart.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
