# docs

The documentation site at <https://docs.codenhub.dev>: every public package's README, its public `docs/`, its generated API reference, and its translations, built from each package's newest stable release. It is a static Astro site served by a Cloudflare Worker from `dist/`. The root `/` redirects to the package list on <https://codenhub.dev/packages/>.

```sh
pnpm hub dev apps/docs
```

The header, footer, theme, search, and language menu come from [`@codenhub/site`](../../packages/site), the private package the three public sites share. The site is styled with Tailwind through `@codenhub/styles/tw`, unlike `apps/www` and `apps/demo`, by the maintainer's decision recorded in the [roadmap](../../docs/roadmap.md#notes), so that adapter stays exercised by a first-party app.

What it publishes is defined by these specifications:

- [Package documentation](../../docs/specs/packages-documentation.md): the surfaces and `llms.txt`.
- [Documentation versions](../../docs/specs/packages-docs-versions.md): which past versions are kept, and their URLs.
- [Package translations](../../docs/specs/packages-translations.md): which documents are translated.
- [API reference](../../docs/specs/packages-reference.md): the generated reference pages.
- [Package content on the site](docs/internal/package-content.md): how the site publishes the LLM files, page Markdown, `catalog.json`, locales, archived versions, and reference pages.

| Path              | Holds                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/pages/`      | The routes: every document in every locale, the 404 pages, and the generated files, such as the sitemap and indexes. |
| `src/components/` | The parts of a documentation page, such as the package navigation, the outline, and the version menu.                |
| `src/layouts/`    | The shared shell with this site's header actions and head tags, and the documentation page around it.                |
| `src/lib/`        | Logic with tests: the catalog of packages and versions, the Markdown pipeline, search, and link previews.            |
| `src/i18n/`       | The interface text, one dictionary per language, typed against English.                                              |
| `src/styles/`     | Tailwind and the site's own rules, for the shell, the catalog, and rendered Markdown.                                |
| `public/_headers` | The security, cache, and CORS headers, and the Markdown charset.                                                     |
| `tests/browser/`  | Playwright suites that run against the built site.                                                                   |
| `wrangler.jsonc`  | The Worker that serves `dist/`, with each language's 404 page.                                                       |

## Scripts

Run each through `hub` from the repository root, as in `pnpm hub build apps/docs`.

| Script           | Does                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `dev`            | Serves the site with reloads. It does not apply `public/_headers` or `_redirects`.       |
| `build`          | Writes the site to `dist/`.                                                              |
| `preview`        | Serves `dist/` through the Worker locally, headers and 404 pages included.               |
| `preview:deploy` | Uploads a version for a preview URL, without deploying it ([CI](../../docs/ci.md)).      |
| `test`           | The unit tests. Some build the whole site, which takes minutes and about 4 GB of memory. |
| `test:browser`   | The Playwright suites, against a fresh build.                                            |
| `typecheck`      | `astro check`.                                                                           |

A merge to `main` that changes the site deploys it, as [CI](../../docs/ci.md#deployments) describes; [`AGENTS.md`](AGENTS.md) records the traps.
