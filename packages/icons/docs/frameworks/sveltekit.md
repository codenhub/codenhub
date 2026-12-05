---
title: SvelteKit
description: SvelteKit builds on Vite and frisket reads .svelte files, so the setup is one plugin and one layout import.
order: 3
---

# SvelteKit

SvelteKit builds on Vite, and `frisket/vite` reads every `.svelte` file in the project. The one extra step is the same one Astro needs: SvelteKit renders pages itself rather than as Vite HTML entries, so the generated stylesheet has to be imported by hand.

## frisket

Add [`frisket/vite`](https://docs.codenhub.dev/frisket/vite/) with the icons source in `vite.config.ts`, alongside `sveltekit()`:

```ts
import { sveltekit } from "@sveltejs/kit/vite";
import lucide from "@codenhub/icons/data/lucide";
import icons from "@codenhub/icons/frisket";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [sveltekit(), frisket({ sources: [icons({ families: [lucide], defaultPrefix: "lucide" })] })],
});
```

```css
/* src/app.css */
@import "@codenhub/icons";
```

Then import both stylesheets from the root layout, so every page loads them:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import "../app.css";
  import "virtual:icons.css";

  let { children } = $props();
</script>

{@render children()}
```

`frisket/vite` links its stylesheet from the HTML pages Vite serves or builds, and SvelteKit renders its pages itself, so the `virtual:icons.css` import is what puts the mask rules on the page. Without it, the base rules still apply and every icon renders as a solid square in its color.

`frisket` reads every file in the project from disk before Vite transforms any of them, so no `content` entry is needed for files under the project root. [Inline SVG](../delivery/vite.md) also works directly on `.svelte` files.

## Other methods

[Tailwind CSS v4](../delivery/tailwind.md) and [plain CSS](../delivery/plain-css.md) work in SvelteKit the same way they do everywhere else. A Vite single-page app with an `index.html`, such as one built with Vue or Solid, gets the stylesheet linked and needs no layout import; a framework that renders its own HTML, such as Nuxt or SolidStart, needs the import as SvelteKit does.

## See also

- [frisket](../delivery/frisket.md) — the source's options and where its CSS lands.
- [Delivery methods](../delivery/index.md) — how the methods compare.
- [JavaScript API](../javascript-api.md) — next on the reading path, for programmatic CSS or SVG generation.
