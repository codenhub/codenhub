---
title: React Router
description: Add frisket/vite to a React Router app in framework mode, which is where Remix 2 apps moved, in vite.config.ts.
order: 4
---

# React Router

React Router in framework mode builds with Vite, so `frisket` goes next to `reactRouter()` in `vite.config.ts`, as [the Vite plugin](../vite.md). Tried with React Router 8.5.4, on Vite 8.4.2, with the default template of `create-react-router`, which turns on server rendering and Tailwind CSS.

**Coming from Remix?** Remix 2 merged into React Router: `create-remix` now points you to `create-react-router`, and a Remix 2 app upgrades to React Router, then follows this page. Remix 3 is a different framework that does not build with Vite, so this page does not cover it.

## Setup

Install `frisket`:

```sh
npm install -D frisket
```

List your stylesheet in `frisket.config.mjs`, at the project root:

```js
// frisket.config.mjs
export default {
  stylesheets: ["./app/widgets.css"],
};
```

Add the plugin first in `vite.config.ts`, keeping the plugins your template already has:

```ts
// vite.config.ts
import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import frisket from "frisket/vite";
import { defineConfig } from "vite";

import frisketConfig from "./frisket.config.mjs";

export default defineConfig({
  plugins: [frisket(frisketConfig), tailwindcss(), reactRouter()],
  // …the template's other options…
});
```

Import the stylesheet from `app/root.tsx`, beside the template's own:

```tsx
// app/root.tsx
import "./app.css";
import "./widgets.css";
```

A stylesheet linked through `links` with a `?url` import, such as `import widgetsHref from "./widgets.css?url"`, is trimmed the same way. The file a build writes for it keeps Vite's name, such as `widgets-<hash>.css`.

## Check it

Run `npm run build`. The client stylesheet under `build/client/assets/` holds the `.widget` rule and no `.gadget`, and so does the server build: both run through the plugin, with nothing to set up for either.

`npm run dev` trims too. A class you add to a route gets its rule a moment later, with no restart.

Tailwind CSS keeps doing its own work beside `frisket`: it writes the utilities the project uses into `app.css`, and `frisket` trims `widgets.css`.

## What to know

**`<NavLink>`'s classes need nothing.** It adds `active`, `pending`, and `transitioning` to a link by where the user is or is going, and a file that uses `<NavLink>` keeps your rules for all three. With a function as `className`, React Router adds only what the function returns, which `frisket` finds in your file. [Classes a framework adds](../finding-classes.md#classes-a-framework-adds) lists others.

## Next

[Troubleshooting](../troubleshooting.md) starts from a rule that is missing or one that should be gone.
