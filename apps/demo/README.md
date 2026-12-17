# demo

The demo site, at <https://demo.codenhub.dev>: every package's `demo/` build, each mounted at its own path, such as `/icons/` and `/styles/`, inside a small Astro shell served by a Cloudflare Worker. The root `/` redirects to the package list at <https://codenhub.dev/packages/>, since the site has no index of its own.

```sh
pnpm hub dev demo
```

`dev` starts each package demo's own dev server and proxies `/<slug>/` to it. [Package demos](../../docs/specs/packages-demo.md) is the contract every demo and this site follow, and [the architecture](docs/internal/architecture.md) records how this app meets it.

| Path                          | Holds                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/pages/`                  | The shell's own pages: the 404, `robots.txt`, and `/.well-known/security.txt`.                 |
| `src/layouts/`                | The layout around the shared shell from `@codenhub/site`.                                      |
| `src/lib/demo-integration.ts` | Copies each built demo into `dist/<slug>/` and writes `sitemap.xml` from the pages they built. |
| `src/lib/dev-proxy-*.ts`      | Starts each demo's dev server under `dev` and proxies its path to it.                          |
| `src/styles/`                 | The shell's own styling.                                                                       |
| `public/_headers`             | The security and cache headers for every response.                                             |
| `public/_redirects`           | The redirect from `/` to the package list.                                                     |
| `wrangler.jsonc`              | The Worker that serves `dist/`, with its 404 page.                                             |

A package adds a demo by adding `demo/` with its own `package.json`, and a `workspace:*` line for it in this app's `package.json`, so `hub` builds the demo before this app.

## Scripts

| Script           | Does                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- |
| `dev`            | Serves the shell with reloads, proxying each demo's own dev server. No `_headers`. |
| `build`          | Writes the site to `dist/`, after `hub` has built every demo it depends on.        |
| `preview`        | Serves `dist/` through the Worker locally, headers and 404 page included.          |
| `preview:deploy` | Uploads a preview version to Cloudflare with your own `wrangler` login.            |
| `test`           | Runs the unit tests.                                                               |
| `typecheck`      | Checks the Astro and TypeScript sources.                                           |
