---
status: APPROVED
last_updated: 2026-11-16
scope: apps/demo's own architecture — this app's implementation of the contract in docs/specs/packages-demo.md.
---

# Architecture

`apps/demo` is the current implementation of the demo aggregator described in `docs/specs/packages-demo.md`. That document owns the general contract; this one owns how this specific app satisfies it.

## Shell

`apps/demo` is an Astro app, matching `apps/docs` and `apps/www` rather than introducing a second meta-framework. Its own surface is small — a 404 page and `sitemap.xml`, with no index of its own — so this is about reusing tooling already paid for in this repository, not about needing Astro's features specifically.

The root `/` is not served by this app. `apps/demo/public/_redirects` sends it with a 301 to `https://codenhub.dev/packages/`, the package list on the main site, which Cloudflare Workers static assets apply to asset responses and which accepts an absolute external target. Each demo stays at `/<slug>/`.

The header, footer, theme toggle, skip link, and `robots.txt` / `sitemap.xml` bodies come from `@codenhub/app-shell`, the private package the three deploy surfaces share so their chrome reads identically. `apps/demo/src/layouts/base-layout.astro` is a thin wrapper that supplies this surface's `SiteConfig` and passes its page through, adding nothing to the header: the demo site has no root of its own, so it sets no Documentation link; everything else in `src/styles/global.css` is this app's own styling. `@codenhub/components` is still not stable enough to build the shell on; revisit that once the package settles.

## Icons

Styles and icons build through `frisket/vite`, with the `@codenhub/styles` and `@codenhub/icons` sources. `@codenhub/styles/native` is replaced with the rules the app's classes use, and the icon masks arrive through `virtual:icons.css`, imported by the shell's base layout; `src/styles/global.css` imports `@codenhub/icons` for the base rules. The shell's `<i class="ic-…">` markup resolves under `node_modules`, which `frisket` does not read, so a `content` glob names the shell's sources. Icons use masks rather than `@codenhub/icons/vite`'s SVG mode, which would leave the shell's markup unrendered. The aggregated package demos are built on their own and are untouched by this.

## Build

Discovering every `packages/*/demo/package.json` happens twice, in two independent implementations, the same way `apps/docs` splits page content (`src/lib/catalog.ts`, `import.meta.glob`) from build-time file copying (`src/lib/documentation-integration.ts` and `resource-publisher.ts`, plain Node `fs`). Sharing one implementation between them is not possible: a page's frontmatter is bundled by Vite, so a discovery function it calls must resolve paths through `import.meta.glob` rather than `import.meta.url` arithmetic, which breaks once Vite moves the module into a build chunk. The `astro:build:done` hook that copies each demo's output runs as plain Node instead, outside that bundle, so it uses `readdirSync` directly.

- `src/lib/catalog.ts` globs `packages/*/demo/package.json` for the sitemap (`sitemap.xml.ts`), producing each demo's `slug`.
- `src/lib/demo-integration.ts` re-discovers the same directories with `readdirSync`, at `astro:build:done`, and copies each one's `dist/` into `apps/demo/dist/<slug>/`. It fails the build if a discovered demo has no built `dist/` yet, rather than silently mounting a stale or missing one.

Both stay in sync automatically as demos are added or removed — neither hand-maintains a list. The one thing that is not automatic is the `workspace:*` dependency itself: pnpm has no wildcard dependency syntax, so `apps/demo/package.json` declares each discovered demo package by name (`@codenhub/icons-demo`, `@codenhub/styles-demo`, `@codenhub/theme-demo`, and `@codenhub/toaster-demo` today). Adding a package's `demo/` therefore still means adding one line to `apps/demo/package.json`, which is what lets `hub`'s dependency-level build ordering (`docs/tooling.md`, "Execution order") build that demo, and the package it demonstrates, before `apps/demo` builds.

## Dev mode

`astro:build:done` only fires on `astro build`, so the copy step above has no dev-mode equivalent — `astro dev` cannot serve output that does not exist yet. `src/lib/demo-dev-server.ts` and `src/lib/dev-proxy-integration.ts` give `pnpm dev` its own path to the same result: at `astro:config:setup`, when the Astro command is `dev`, the integration discovers the same `packages/*/demo` directories, starts each one's own `dev` script with its Vite `--base` flag set to `/<slug>/`, reads the port it reports listening on from its stdout, and registers a Vite dev-server proxy from `/<slug>` to that port. A demo keeps its own dev server's hot reload; the aggregator only routes to it. A demo whose dev server fails to start is skipped with a warning rather than failing `apps/demo`'s own dev server — that demo's path serves a 404 until its dev server can start.

## CI and deployment

Pull request verification needs no new configuration: `packages/*/demo` and `apps/demo` are both already `pnpm-workspace.yaml` globs, so `--changed` already covers them.

Deployment is a second Cloudflare Workers Builds project, `codenhub-demo`, connected to the repository from the dashboard exactly like `apps/docs`'s, with its own `apps/demo/wrangler.jsonc`. `docs/ci.md` explains why that split keeps delivery plumbing out of the repository; the same reasoning applies here.

`docs/ci.md`, "Deployments", owns what triggers the build. `.github/workflows/deploy.yml` starts it when `hub deploy:affected` selects this site, which it does for a change to this app, to a package it depends on through the `workspace:*` lines above, or to any `packages/*/demo/package.json`, since `src/lib/catalog.ts` and `src/lib/demo-integration.ts` discover demos by those manifests. A new demo whose dependency line was forgotten therefore still starts a build, which fails on the demo's missing `dist/` instead of shipping without it.

Previews reuse the existing mechanism: `apps/demo` registers `preview` and `preview:deploy` scripts the same way `apps/docs` does, so `pnpm hub preview:deploy demo` already works once a maintainer has their own `wrangler` login (`docs/tooling.md`, "Hosted previews"). No new `hub` capability was needed.
