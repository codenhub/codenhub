---
status: APPROVED
last_updated: 2026-12-19
scope: The standards the public sites in `apps/www`, `apps/docs`, and `apps/demo` follow: stack, structure, assets, pages, languages, generated files, headers, privacy, accessibility, performance, delivery, and tests.
---

# Website guidelines

These are the standards the three public sites follow: the main site at `codenhub.dev` (`apps/www`), the documentation site (`apps/docs`), and the demo site (`apps/demo`). What each site holds, and how it is built, is in its own README and `docs/internal/`; this guideline is how any of them is made.

The standards come from the `www` add-on of the project template, codenhub/template, which drew them from sites that grew apart: each had something the others lacked, such as a README, a sitemap, or security headers. Where a site here departs from a rule, the departure is recorded next to the rule, with its reason and whether it is meant to last.

## Stack

- **Astro, with static output.** Every page is an HTML file built ahead of time, and Astro's routing gives each language its own address. Rejected: a server-rendered framework, which adds a runtime to run and pay for to serve pages that change only when the code or a release does.
- **The codenhub packages.** `@codenhub/styles` for layout, type, and controls, themed through its tokens; `frisket` to ship only the classes the pages use; and `@codenhub/icons`, inlined as SVG at build time. Hand-written CSS is for what no package class covers.
  - Exception, permanent while it stands: `apps/docs` builds `@codenhub/styles` through its Tailwind adapter rather than `frisket`, by the maintainer's decision of 2026-12-06 recorded in the [roadmap](../roadmap.md#notes), so a first-party app keeps that supported route exercised.
- **One shared shell.** The header, footer, theme, language menu, search, and head metadata live in the private package [`@codenhub/site`](../../packages/site/README.md), so a fix to any of them reaches all three sites at once. A site adds to the shell through its slots and props rather than copying it.
- **A Cloudflare Worker serving static assets.** See [Delivery](#delivery).

## Structure

- **Each site has a README** at its root saying what it is, how to run it, and what each directory holds, and keeps what concerns only that site in its own `docs/internal/`, as the [documentation guidelines](documentation.md#layout) say.
- **Logic lives in `.ts` modules with tests,** not in `.astro` frontmatter: the formatter does not read `.astro` files, and a test cannot import one.
- **Prototypes stay out of the repository.** Once a design is approved, the site's documentation records what was approved, and the prototype leaves with the branch that made it.

## Assets

- **Images a page uses are imported,** through `astro:assets` for a raster image, so the build optimizes them and names each after its content, which lets them be cached for good.
- **The brand's own files are read from where the brand keeps them.** `hub assets` copies the logos, the favicon, the Apple touch icon, and fonts listed in each site's `codenhub.assets` into its `public/` before a build; the copies are ignored by git, so there is one source to update.
  - Departure, permanent: those copies keep fixed names, so they are revalidated on every visit instead of kept for good, and they are not optimized. A changed file is never served stale, and the cost is a small `304 Not Modified` response per file and page view. Hashing them through the bundler would need `hub assets` to place them under `src/` and the shared shell to import them, which that cost does not justify (codenhub/codenhub#1119).

## Every page

The shared layout gives every page:

- `lang` on `<html>`, a title and a description in the page's language, `color-scheme`, the favicon, and the brand's `apple-touch-icon.png`, which Apple's devices use on the home screen, since they take no SVG or ICO icon.
- A canonical address, the page's own unless it shows another page's content, such as an untranslated page under a locale prefix, which names the English page. A not-found page has none, and has `noindex`.
- An alternate address for each language the page exists in, with `x-default`, from the site's own layout.
- Open Graph and Twitter tags, and JSON-LD naming the site.
- A skip link to `<main>`, the header, the page, and the footer, as landmarks, and one `<h1>`.

## Languages

- **The default language at the root, every other one under its own prefix,** such as `/pt-BR/`, with `hreflang` alternates on every page and in the sitemap. Every built address ends with `/`, since Cloudflare reaches `/pt-BR` only by redirecting to `/pt-BR/`.
- **A language menu** opens the same page in the chosen language, and is a list of links without JavaScript.
  - Departure, permanent: it sits in the header, not the footer as the template's site has it, since all three sites share one header.
- **An arriving visitor may be sent to their language.** The template rejects a redirect by the browser's language, because it sends a visitor who followed a link to a page they did not ask for, and needs an inline script. Here the redirect is a recorded decision, in [Package translations](../specs/packages-translations.md), that weighs those costs: it never fires on a prefixed address or after a link from another CodenHub site, and one cookie carries the choice across the three sites. Its remaining cost is the inline script under [Security headers](#security-headers).
- **Every language has every text.** The dictionaries are typed against English, so a missing key fails the type check, and a test checks that no text is empty.

## Generated files

The build writes these from the routes and the text, never by hand:

| Address                     | Holds                                                                                                   | Sites         |
| --------------------------- | ------------------------------------------------------------------------------------------------------- | ------------- |
| `/robots.txt`               | Every crawler may read everything, and where the sitemap is.                                            | all           |
| `/sitemap.xml`              | Every page in every language, each with its alternates.                                                 | all           |
| `/llms.txt`                 | What the site is and the links an agent should read ([llmstxt.org](https://llmstxt.org)).               | `www`, `docs` |
| `/.well-known/security.txt` | Where to report a vulnerability, as `SECURITY.md` says, expiring a year after each build (RFC 9116).    | all           |
| `404.html` in each language | Not found, in that language, which Cloudflare serves for a missing address under the language's prefix. | `www`, `docs` |

## Search and sharing

- A title and description per page and language, written for a person reading a search result.
- A social image, 1200 × 630, once the brand has one. Until then the card is `summary`: a generic picture is worse than none.
- Copy states only what is true of what ships today.

## Security headers

`public/_headers` gives every response:

- `Strict-Transport-Security: max-age=31536000`, so a returning visitor's browser goes straight to HTTPS. Rejected: `includeSubDomains` and `preload`, which bind every subdomain, and preload takes months to undo.
- `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin`, and a `Permissions-Policy` that turns off what the sites do not use.
- A content security policy that forbids framing, `<base>` elsewhere, plugins, and forms posting elsewhere.
- In each page Astro builds, a `<meta>` policy, from `security.csp` and [`@codenhub/site/csp`](../../packages/site/src/csp.ts), that runs only the site's own scripts and the inline ones it names by hash, and applies only the site's own stylesheets and the `<style>` elements it names by hash. An inline script stays inline only when it must run before the first paint, and registers its hash; its text is the same on every page, and it takes what differs from `data-` attributes on its own tag. A build test fails on any inline script or style a page's policy does not allow. Rejected: listing the hashes in `_headers`, which applies one policy to every page.
- Caching: files under `/_astro/` are named after their content and kept for a year; pages are revalidated on every visit.

The template's policy also limits scripts, styles, images, and connections to the site's own files, and so forbids anything inline.

- `style` attributes are blocked too. Icons are inlined with `@codenhub/icons`' `colorOverride: false`, so a brand mark or logo keeps its own colors and a stylesheet rule on its `<g color>` recolors it, and highlighted code uses none: [`@codenhub/site/code-theme`](../../packages/site/src/code-theme.ts) turns Shiki's into classes. The build test fails on any `style` attribute. About 40 `logos` and `line-md` icons draw with `style` in their own artwork, and fail it.
- The package demos the demo site serves are built by Vite, not Astro, so the demo site writes the same `<meta>` policy into each page as it copies the demos in, naming their inline scripts and `<style>` elements by hash, and fails the build on anything the policy still blocks. A demo that builds styles at runtime adopts a constructed stylesheet or sets declarations through the CSSOM, which the policy does not limit.
- Exception: images and connections are not limited.

## Privacy

No third parties: no analytics, cookies set without a visitor's choice, embeds, font services, or tracking pixels. The only cookie is the language a visitor picks in the menu. Adding a third party is a decision the site's documentation records, with what it collects.

## Accessibility

- WCAG 2.2 AA: contrast, a visible focus, landmarks, one `<h1>`, and every control usable by keyboard and screen reader.
- Every page works with JavaScript off, except search and copy buttons, which need it. A script adds to a page that is already complete.
- `prefers-reduced-motion` stops every animation.

## Performance

- Lighthouse on a simulated mid-range phone scores at least 95 in every category, Largest Contentful Paint is under 2.5 s, and Cumulative Layout Shift is 0. Checked before a launch and after a change to layout, scripts, fonts, or images.
- Fonts are self-hosted as WOFF2, with `font-display: swap`.

## Delivery

- **Static assets on a Worker.** Each site's `wrangler.jsonc` serves `dist/` with its `404.html` pages. A request for a built file runs no code.
- **One public address.** `workers_dev: false` keeps a site off its `*.workers.dev` address, a second copy without the custom domain; `preview_urls: true` keeps the per-version addresses [hosted previews](../tooling.md#hosted-previews) print.
- **Deploying** is Cloudflare's Workers Builds, started by deploy hooks from `.github/workflows/deploy.yml` and, for the main and documentation sites, after a release, as [CI](../ci.md#deployments) describes.

## Tests

Vitest covers the parts with logic: the dictionaries, the generated files, and the catalogs. A site's build test also follows every link and `src` in the built pages to the site's own addresses, and fails on one with no file, as renaming a page leaves behind, and checks each page's canonical address and the not-found pages. A `#fragment` is not checked: telling an element's `id` from the same text elsewhere takes an HTML parser. Only `apps/www` runs these checks over every built page today: `apps/docs` checks chosen pages of its build, and `apps/demo` checks the sitemap and slugs its integration writes from fixture demos. Extending the whole-site checks to both is a temporary gap. A page's look is checked by building it and looking at it, at 360 px wide and on a desktop, in the light and dark themes.
