---
status: APPROVED
last_updated: 2026-12-20
scope: Recommended changelog documentation for workspace packages.
---

# Package changelog spec

This document defines how a package records its release history. Keeping one is recommended, and required once the documentation site keeps an earlier release of the package.

## Compliance

A changelog is the first thing an upgrading consumer looks for, but one written for nobody costs every release a page, so it is optional while the documentation site keeps no version of the package besides the current one.

A changelog becomes required once the site keeps an earlier release (`docs/specs/packages-docs-versions.md`, "Kept versions"): one that `codenhub.docs.versions` lists, or the newest release of an earlier major from 1.0. Keeping a version is how maintainers say it matters, that people use it or could still be using it, and those are the readers who need to know what changed since. `hub check`'s `changelog` rule reports `changelog/required` for such a package without `docs/changelog/`. It reads the kept versions from local release tags, as the `docs-versions` rule does.

Rejected: requiring one by npm downloads, which `hub check` cannot read offline and which says nothing about whether a version is supported. Rejected: requiring one for every package with an earlier release, since most 0.x releases never had a consumer.

A package starts a changelog by adding a `docs/changelog/` directory as described below, by choice or once the site keeps an earlier release of it. There is no metadata flag to set on the package itself.

Once a package has a changelog, keeping it current stops being optional. `hub check`'s `changelog` rule reports `changelog/missing-index` when `docs/changelog/` has no `index.md`, `changelog/missing-entry` when the version in the manifest has no page, `changelog/unlinked-entry` when it has one `index.md` does not link, `changelog/missing-date` or `changelog/missing-description` when that page lacks the frontmatter required below, and `changelog/unfinished-entry` when a `- TODO` bullet remains in its body. `hub release --cut` writes the page and the link, so the ordinary way to release also produces the entry; `docs/tooling.md` documents each.

## Structure

A changelog lives under the package's public `docs/`, alongside its other public documentation:

```text
docs/
  changelog/
    index.md      # curated: true — an ordered list of links, nothing else
    1.2.0.md
    1.1.0.md
    1.0.0.md
```

### `index.md` decides what is published and lists it

Set `curated: true` in its frontmatter, per `docs/specs/packages-documentation.md`. That flag tells the documentation site that this page's links decide what to publish: only the version pages it links to, in the order it links them, get a route, a nav entry, and a search hit. The index itself is published as the changelog's overview at `/<slug>/changelog/`, where the site shows each linked version with its `date` and `description`. It MAY also set `group` (for example `group: Changelog`) to label its sidebar section.

Rejected: an index with no route of its own, which makes `/<slug>/changelog/` a 404 while the README, the codenhub.dev package page, and `llms.txt` link it. Rejected: redirecting it to the newest version page, which makes a reader click through versions one at a time.

After the required H1, its body is an ordered list of links, newest first, and nothing else. The date and description come from each version page's frontmatter; do not repeat them here:

```markdown
---
title: Changelog
curated: true
---

# Changelog

- [1.2.0](1.2.0.md)
- [1.1.0](1.1.0.md)
- [1.0.0](1.0.0.md)
```

Releasing a new version means adding its file and one link here.

Keep every released version linked: an unlinked page gets no route, navigation entry, search result, or overview line on the site, though it still ships in the tarball. Drop a link only when keeping the version visible would mislead more than help, such as a pre-1.0 entry that describes no supported behavior. Nothing is ever deleted or moved to `docs/internal/`.

### Version pages own only their own content

Each released version gets its own file, named after the exact released version string: `1.2.0.md`, `2.0.0-beta.1.md`, an exception to the kebab-case rule of `docs/specs/packages-documentation.md`, since kebab-casing a version would obscure it.

A version page's frontmatter MUST set `title`, `date`, and `description`: `date` is the release date in ISO `YYYY-MM-DD` form, and `description` is a one-sentence summary of what the release changes for a consumer, which is what a search result or a link preview shows before the page is opened.

`hub check` enforces both fields, and rejects a `- TODO` bullet, on the page for the manifest's current version only, so an older page is brought in line when someone touches it. Rejected: `date` recommended and `description` permitted, which leaves pages of one changelog carrying different metadata.

A version page does not need `order`, and does not need to know whether it is currently linked from `index.md` or not: publication is entirely `index.md`'s concern, not the page's.

A version page exists only for a version that is being released. Do not keep a running "Unreleased" page: the page is written as part of cutting the release, in the same change that raises the manifest version, and the tag that publishes it follows. `docs/specs/packages-releases.md` owns that sequence and `hub release --cut` performs it.

## Entry format

Structure each version page's content with [Keep a Changelog](https://keepachangelog.com/) headings, including only the ones that apply to that release:

- `## Added` — new functionality.
- `## Changed` — changes to existing functionality.
- `## Deprecated` — functionality that still works but is on its way out.
- `## Removed` — functionality that no longer exists.
- `## Fixed` — bug fixes.
- `## Security` — fixes for a vulnerability.

Each heading's content is a short bullet list, written from the consumer's point of view, as `docs/specs/packages-lifecycle.md` expects breaking changes to be documented: what changed and why it matters to someone upgrading, not which files moved.

Each bullet is one or two sentences, saying what changed and, for a break, what to do instead, plus a link to the page that explains it. Longer migration steps go in a guide the bullet links. This applies to entries written from now on; earlier pages are not rewritten.

A bullet for a change that resolves an issue SHOULD end with a link to it. Write the link as a full URL, because the page is also served by the documentation site, where a bare `#123` resolves to nothing. That link is how someone who reported a defect learns which version fixes it.

Putting the frontmatter and headings together, a complete `docs/changelog/1.2.0.md`:

```markdown
---
title: 1.2.0
date: 2026-09-05
description: A strict mode for parseConfig, and resolvePath accepting a trailing separator.
---

# 1.2.0

## Added

- `parseConfig` accepts a `strict` option that rejects unknown keys instead of dropping them silently.

## Fixed

- `resolvePath` no longer throws on a trailing separator; it returns the normalized directory path. ([#123](https://github.com/codenhub/codenhub/issues/123))
```

## Linking from the README

`docs/specs/packages-readme.md` lists a changelog link as an optional README section. When a package has one, that link MUST point to `docs/changelog/index.md`.

## Exceptions

`docs/guidelines/documentation.md` defines exception requirements; `docs/specs/packages-exceptions.md` owns package-specific exceptions and compliance-check waivers.
