---
status: APPROVED
last_updated: 2026-12-17
scope: apps/demo's own architecture — this app's implementation of the contract in docs/specs/packages-demo.md.
---

# Architecture

`apps/demo` is the current implementation of the demo aggregator described in `docs/specs/packages-demo.md`. That document owns the general contract; this one owns how this specific app satisfies it.

## Shell

`apps/demo` is an Astro app, matching `apps/docs` and `apps/www` rather than introducing a second meta-framework. Its own surface is small — a 404 page and `sitemap.xml`, with no index of its own — so this is about reusing tooling already paid for in this repository, not about needing Astro's features specifically.

The root `/` is not served by this app. `apps/demo/public/_redirects` sends it with a 301 to `https://codenhub.dev/packages/`, the package list on the main site, which Cloudflare Workers static assets apply to asset responses and which accepts an absolute external target. Each demo stays at `/<slug>/`.

The header, footer, theme toggle, skip link, and `robots.txt` / `sitemap.xml` bodies come from `@codenhub/site`, the private package the three deploy surfaces share so their chrome reads identically. `apps/demo/src/layouts/base-layout.astro` is a thin wrapper that supplies this surface's `SiteConfig` and passes its page through, adding nothing to the header: the demo site has no root of its own, so it sets no Documentation link; everything else in `src/styles/global.css` is this app's own styling. `@codenhub/components` is still not stable enough to build the shell on; revisit that once the package settles.

## Icons

Styles and icons build through `frisket/vite`, with the `@codenhub/styles` and `@codenhub/icons` sources. `@codenhub/styles/native` is replaced with the rules the app's classes use, and the icon masks arrive through `virtual:icons.css`, imported by the shell's base layout; `src/styles/global.css` imports `@codenhub/icons` for the base rules. The shell's `<i class="ic-…">` markup resolves under `node_modules`, which `frisket` does not read, so a `content` glob names the shell's sources. Icons use masks rather than `@codenhub/icons/vite`'s SVG mode, which would leave the shell's markup unrendered. The aggregated package demos are built on their own and are untouched by this.

## Build

`src/lib/demo-integration.ts` discovers every `packages/*/demo/package.json` with `readdirSync` at `astro:build:done`, as plain Node outside Vite's bundle, and copies each one's `dist/` into `apps/demo/dist/<slug>/`. It fails the build if a discovered demo has no built `dist/` yet, rather than silently mounting a stale or missing one, and if a slug names a file or directory the app wrote itself, such as `assets`, `_astro`, `.well-known`, or `robots.txt`, rather than merging the demo into it.

The same hook then writes `sitemap.xml`, listing every `index.html` each demo built, such as each page of the styles demo, as its directory. A page under `src/pages/` cannot: Astro renders pages before `astro:build:done`, when no demo has been copied yet. An earlier version listed only `/<slug>/`, from a second discovery through `import.meta.glob` in `src/lib/catalog.ts`; generating the file in the hook removed that second discovery.

Discovery stays in sync automatically as demos are added or removed, with no hand-maintained list. The one thing that is not automatic is the `workspace:*` dependency itself: pnpm has no wildcard dependency syntax, so `apps/demo/package.json` declares each discovered demo package by name (`@codenhub/frisket-demo`, `@codenhub/icons-demo`, `@codenhub/styles-demo`, `@codenhub/theme-demo`, and `@codenhub/toaster-demo` today). Adding a package's `demo/` therefore still means adding one line to `apps/demo/package.json`, which is what lets `hub`'s dependency-level build ordering (`docs/tooling.md`, "Execution order") build that demo, and the package it demonstrates, before `apps/demo` builds.

## Dev mode

`astro:build:done` only fires on `astro build`, so the copy step above has no dev-mode equivalent — `astro dev` cannot serve output that does not exist yet. `src/lib/demo-dev-server.ts` and `src/lib/dev-proxy-integration.ts` give `pnpm dev` its own path to the same result: at `astro:config:setup`, when the Astro command is `dev`, the integration discovers the same `packages/*/demo` directories, starts each one's own `dev` script with its Vite `--base` flag set to `/<slug>/`, reads the port it reports listening on from its stdout, and registers a Vite dev-server proxy from `/<slug>` to that port. A demo keeps its own dev server's hot reload; the aggregator only routes to it. A demo whose dev server fails to start is skipped with a warning rather than failing `apps/demo`'s own dev server — that demo's path serves a 404 until its dev server can start.

## CI and deployment

Pull request verification needs no new configuration: `packages/*/demo` and `apps/demo` are both already `pnpm-workspace.yaml` globs, so `--changed` already covers them.

Deployment is a second Cloudflare Workers Builds project, `codenhub-demo`, connected to the repository from the dashboard exactly like `apps/docs`'s, with its own `apps/demo/wrangler.jsonc`. `docs/ci.md` explains why that split keeps delivery plumbing out of the repository; the same reasoning applies here.

`docs/ci.md`, "Deployments", owns what triggers the build. `.github/workflows/deploy.yml` starts it when `hub deploy:affected` selects this site, which it does for a change to this app, to a package it depends on through the `workspace:*` lines above, or to any `packages/*/demo/package.json`, since `src/lib/demo-integration.ts` discovers demos by those manifests. A new demo whose dependency line was forgotten therefore still starts a build, which fails on the demo's missing `dist/` instead of shipping without it.

Previews reuse the existing mechanism: `apps/demo` registers `preview` and `preview:deploy` scripts the same way `apps/docs` does, so `pnpm hub preview:deploy demo` already works once a maintainer has their own `wrangler` login (`docs/tooling.md`, "Hosted previews"). No new `hub` capability was needed.
