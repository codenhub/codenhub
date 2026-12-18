# www

The main CodenHub site, at <https://codenhub.dev>: the landing page, the package list, and a page for each published package, in English, Portuguese, and Spanish. It is a static Astro site styled with `@codenhub/styles` through `frisket`, with icons from `@codenhub/icons` inlined as SVG, and served by a Cloudflare Worker from its static assets. Each package page shows what the package's newest stable release tag holds, not the working tree.

```sh
pnpm hub dev www
```

The header, footer, theme, language menu, and documentation search come from [`@codenhub/site`](../../packages/site/README.md), which the documentation and demo sites share. [Website guidelines](../../docs/guidelines/website.md) are the standards all three follow, and [CI](../../docs/ci.md#deployments) describes how the site is deployed.

| Path                                         | Holds                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `src/pages/[...locale]/`                     | The landing page, the package list, and the package pages, each built once per language.                                |
| `src/pages/404.astro`, `src/pages/[locale]/` | The not-found page in each language, which Cloudflare serves for a missing address under that language's prefix.        |
| `src/pages/*.ts`, `src/pages/.well-known/`   | The files crawlers and agents look for: `robots.txt`, `sitemap.xml`, `llms.txt`, and `security.txt`.                    |
| `src/components/`                            | Sections and widgets the pages share, such as the package card, the install tabs, and the landing page's glyph field.   |
| `src/layouts/`                               | The shared shell with this site's search, language menu, alternates, and header links.                                  |
| `src/i18n/`                                  | One dictionary per language, typed against English, so a missing key fails the type check, and the localized routes.    |
| `src/lib/`                                   | Logic with tests: the package catalog read from release tags, package facts, README rendering, and the generated files. |
| `src/styles/`                                | The brand's theme for `@codenhub/styles`, and the rules no package class covers.                                        |
| `src/build.test.ts`                          | Builds the site and checks what only the build shows: icons, links, canonical addresses, and the not-found pages.       |
| `public/_headers`                            | The security and cache headers for every response.                                                                      |
| `wrangler.jsonc`                             | The Worker that serves `dist/`.                                                                                         |

`public/assets/`, `public/favicon.ico`, `public/apple-touch-icon.png`, and `public/logos/` are not in the repository: `hub` copies the brand's files there from the `codenhub.assets` list in `package.json` before a build, and the build copies each package's logo from its release tag.

## Scripts

Run each through `pnpm hub <script> www` from the repository root, as [tooling](../../docs/tooling.md#targets) describes.

| Script           | Does                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `dev`            | Serves the site with reloads. It does not apply `public/_headers`.                       |
| `build`          | Writes the site to `dist/`.                                                              |
| `preview`        | Serves `dist/` through the Worker locally, with the headers and the not-found pages.     |
| `preview:deploy` | Uploads the build as a Worker version, without deploying it, and prints its preview URL. |
| `test`           | Runs the unit tests and the build test.                                                  |
| `typecheck`      | Checks the pages and modules with `astro check`.                                         |

## Adding a page

1. Add its file under `src/pages/[...locale]/`, with `getStaticPaths` from `localeStaticPaths()`, so it is built in every language.
2. Add its title, description, and text to every dictionary in `src/i18n/locales/`.
3. Add its path to `src/pages/sitemap.xml.ts`, which lists it in every language with its alternates.
