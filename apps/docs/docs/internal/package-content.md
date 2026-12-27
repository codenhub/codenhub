---
status: IMPLEMENTED
last_updated: 2026-12-27
scope: What the documentation site at docs.codenhub.dev serves and shows from package content.
---

# Package content on the documentation site

This document defines what `apps/docs` does with the content packages publish: the LLM files and page Markdown it serves, `catalog.json`, locale routes, archived versions, and the presentation of reference pages. What a package publishes is defined by the package specs: [documentation](../../../../docs/specs/packages-documentation.md), [translations](../../../../docs/specs/packages-translations.md), [documentation versions](../../../../docs/specs/packages-docs-versions.md), and [API reference](../../../../docs/specs/packages-reference.md). Every file comes from the release-tag snapshot (`docs/ci.md`, "Publish-scoped content").

## LLM files

The site serves each package's `llms.txt` and `llms-full.txt` as plain text at `https://docs.codenhub.dev/<slug>/llms.txt` and `https://docs.codenhub.dev/<slug>/llms-full.txt`, so an LLM reads a package's purpose and docs in one request, without installing it or crawling HTML.

Each package-relative link or image target the site publishes becomes an absolute site URL: `docs/concepts.md#errors` becomes `https://docs.codenhub.dev/<slug>/concepts/#errors`, and `LICENSE` becomes `https://docs.codenhub.dev/<slug>/LICENSE`, because these files are often read without their URL, such as pasted into a prompt. Targets the site does not publish, such as `README.md`, stay as authored, and code is left alone. The package files keep package-relative links, so the tarball stays self-contained.

The site root serves `https://docs.codenhub.dev/llms.txt`, generated from the catalog: each package's `llms.txt` under `Packages`, each `llms-full.txt` under `Optional`, and a link to `catalog.json`.

Rejected: hosting the files on `codenhub.dev`, which would add a second consumer of the snapshot's link layout. Rejected: linking them on GitHub, which serves them inside HTML and resolves their links to source files.

## Page Markdown

Each hosted public document's Markdown is served at `index.md` inside its route: `docs/guides/setup.md`, at `https://docs.codenhub.dev/<slug>/guides/setup/`, has its Markdown at `https://docs.codenhub.dev/<slug>/guides/setup/index.md`, and each page offers to copy, view, or download it. The file is the body without frontmatter, with targets rewritten as in the LLM files. A generated reference page's Markdown carries no `description`/`since` deck and no generated-file notice, which address the rendered page and maintainers. A page shown untranslated under a locale starts its Markdown with a blockquote carrying the page's notice in the locale's language and the English page's URL, so a copy does not pass English off as the translation.

## Catalog

`https://docs.codenhub.dev/catalog.json` is the one place a program finds what the site serves without reading HTML:

- `locales`: every page language, `en` first. Every other locale is a URL prefix: a page at `/<slug>/<path>/` is at `/<locale>/<slug>/<path>/`, its Markdown included.
- `packages`: each package in catalog order, with its `name`, `slug`, `label`, `status`, `description` when set, and:
  - `current`: the version served at the unversioned URL.
  - `versions`: the current version first, then each archived version that built, newest first. Each has its `version`, the `url` of its documentation index, its `llms` and `llmsFull` URLs when it publishes those files, and its `pages` in site order, `index.md` first. A page has its route `path` inside the version (`""` for the index), `title`, `description` when set, `section` (`guides`, `reference`, or `changelog`, as the site's tabs divide them), the `url` and `markdown` URLs of its English page, and `translations`, the locales that translate it.
  - `redirects`: each other stable release, mapped to the served version its URLs redirect to, so a program that runs no script resolves them.

Every URL is absolute, and the catalog lists only what the site serves. A field can be added without breaking a reader; removing or renaming one is a breaking change to the site, recorded here with its reason.

Rejected: versions and locales in the root `llms.txt`, whose readers follow links and would lose the package list under them.

## Locales

The site follows the main site's URL scheme (`apps/www/src/i18n/index.ts`): English at `https://docs.codenhub.dev/<slug>/<path>/`, and a translation at `https://docs.codenhub.dev/<locale>/<slug>/<path>/`. The locale is the outermost segment, so the version segment sits inside the package route without moving a locale URL.

- **Every page has a route in every locale,** reference and changelog included, so a reader keeps their language on every page. The interface is translated for every supported locale, and a missing path under a locale gets that locale's not-found page.
- **An untranslated page** shows its English body, marked `lang="en"`, in the locale's interface under a notice that it is not translated yet; the navigation marks it as English. It MUST name the English page as canonical, MUST NOT name alternates, and is left out of the sitemap, so search engines index the English once.
- **A translated page** and its English counterpart MUST name each other as `hreflang` alternates, and each MUST name the English page as `x-default`, since the English is complete and is what every translation is checked against.
- **Search** is indexed per locale over what each locale's navigation lists, untranslated pages included, at their locale routes.

Rejected: a locale route only for translated documents, which drops a reader onto the English site at every untranslated page, interface and all. The canonical link and the notice answer its case, duplicate content and an honest URL.

### Section links

A heading's id comes from its text, in a translation as in English, matching GitHub, so an English fragment names no element on a translated page. The build pairs each English heading id with the translated heading at the same position, exact because the heading structures match, and the page swaps an English fragment it has no element for with the paired id as it loads. A page whose structure does not match pairs nothing rather than land on the wrong section.

Rejected: English ids on translated headings, which need explicit id syntax GitHub renders as text. Rejected: leaving an English section link at the top of the page, which loses the section. Deferred: the locale redirect rewriting the fragment itself, which repeats the page's work here and has no ids to map on the main site; worth adding once a site using the redirect has section ids and no page script.

### Language choice

Every CodenHub site shares the visitor's language choice: the language menu saves it in the `codenhub-locale` cookie, scoped to `codenhub.dev` so it reaches `docs.codenhub.dev` (`packages/site/src/locale-cookie.ts`). An English page opened from outside CodenHub sends the visitor to the same page in the saved language or, without one, in the first browser language the site offers; where cookies are blocked it does not guess, since a choice of English could not be saved. Navigation between CodenHub pages never redirects, so choosing English sticks. The main site links a package's documentation, changelog, and search in the page's locale, and its package page in a locale shows `README.<locale>.md` when the release carries one, else `README.md`.

Rejected: `localStorage`, which each origin keeps to itself.

## Archived versions

Archived versions are kept and served as [documentation versions](../../../../docs/specs/packages-docs-versions.md) defines. The site shows them this way:

- Each package page offers a version selector listing the current and archived versions, newest first, by exact version. Choosing one opens the same path in it, or its index when it has no such page.
- An archived page carries a notice naming its version and linking the current version.
- An archived version takes the package's identity (label, slug, status, logo) from the current version and never reads its own manifest for metadata, so a manifest at an old tag, which may still declare its identity inside `codenhub.docs`, never has to be parsed.
- Locales follow the translations at that version's tag.
- Search covers the current version only; archived pages are `noindex` and out of the sitemap, so a search engine sends readers to the docs for what they would install today.
- `apps/www` does not version its package pages and links here for older versions.

## Reference pages

- **Sidebar.** A folder's pages are listed under the folder's own subpath, such as `/browser` under `/registries`, and the folder's entry page is labelled "Overview" rather than the empty remainder `/`.
- **Search.** H4–H6 member headings are indexed separately for search and link previews, labelled by their owner-qualified names in code form, such as `Theme.setTokens` for `Theme › setTokens`, each with a heading permalink. A member entry holds only its own section's text, and only prose headings inside a member are prefixed with their owner. The default outline lists H2 and H3 only. A space in a query matches any word separator, so `ArrayOptions min` finds `ArrayOptions.min`, and a query equal to a member's own name gets the exact-match bonus of a whole label, so `toJSON` ranks `AppError.toJSON` above longer symbols that start with it.
- **Heading size.** A reference page's H1 is smaller than a guide's, since an import specifier is scanned and breaks onto a second line beside the page actions at guide size.
- **Outline on narrow screens.** Below the 74rem breakpoint where the desktop outline disappears, every documentation page with outline entries, guides too, offers a closed-by-default "On this page" disclosure above the article. Its button exposes the expanded state, its entries match the desktop outline, and choosing one closes it.
- **Wrapped signatures.** Reference signature blocks soft-wrap, without changing their text, copied declarations, or page Markdown, so a long union does not scroll across a phone-width viewport; other code blocks keep horizontal scroll. Each wrapped line hangs 6ch in from where its line began, which clears an interface body's member indent, so a continuation does not read as the next overload or member. Rejected: horizontal scroll, for that reason. Rejected: formatting signatures in the generator, which makes the page differ from the emitted `.d.ts`.
