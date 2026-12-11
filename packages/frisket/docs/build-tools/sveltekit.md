---
title: SvelteKit
description: Add frisket/vite to a SvelteKit project in vite.config.ts, and what SvelteKit's warning about transformIndexHtml means.
order: 2
---

# SvelteKit

SvelteKit is a Vite plugin itself, so `frisket` goes next to it in `vite.config.ts`, as [the Vite plugin](../vite.md). Tried with SvelteKit 3.5.2 and Svelte 5.60.2, on Vite 8.4.2, with the `minimal` template of `sv create`.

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

Add the plugin before `sveltekit()`, keeping the options your template passes to `sveltekit()`, such as its adapter:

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

Import the stylesheet from the root layout, so every page gets it:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../widgets.css";

  let { children } = $props();
</script>

{@render children()}
```

## Check it

Run `npm run build`. Both the client stylesheet under `.svelte-kit/output/client/_app/immutable/assets/` and the server's copy hold the `.widget` rule and no `.gadget`.

`npm run dev` trims too, and a class you add to a component gets its rule a moment later. The server-rendered HTML inlines the stylesheet as it was when the server started, and Vite's client script swaps in the updated one once the page loads.

## What to know

SvelteKit prints this warning on every build and every start of the dev server:

```text
transform_index_html_unsupported
The following plugins may not work correctly because they use the `transformIndexHtml` hook which is not supported:
  - frisket
```

SvelteKit writes its own HTML, so `frisket` cannot add a `<link>` to it. That changes nothing for a stylesheet of your own, which you import. A package that ships a stylesheet of its own, such as `@codenhub/icons`, gets no automatic link here: import its module from the root layout, as `import "virtual:icons.css";`, as [A source's own stylesheet](../vite.md#a-sources-own-stylesheet) explains.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
