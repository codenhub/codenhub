---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: Package identity and presentation metadata declared in `package.json#codenhub`.
---

# Package metadata spec

This document defines the metadata a workspace package declares about itself under `codenhub` in its `package.json`: what it is called, how stable it is, and how the sites that present it should list it. The documentation site and the package list and pages on `codenhub.dev` both read it; neither owns it.

The shared reader is `parsePackageMetadata` in `@codenhub/tools/documentation` (`packages/tools/src/documentation/package-metadata.ts`). Tools read metadata through it rather than reading `codenhub` fields directly, so every surface applies the same defaults and rejects the same malformed input.

## Fields

```json
{
  "codenhub": {
    "label": "Example Package",
    "status": "active",
    "description": "Utilities for building example workflows.",
    "logo": "assets/logo.svg",
    "listed": true,
    "slug": "example-package",
    "order": 10,
    "demoUrl": "https://example.coden.agency",
    "docs": {}
  }
}
```

- `label`: REQUIRED human-readable package name, used for navigation, catalogs, and page titles. `docs/guidelines/package-naming.md` says how to choose it.
- `status`: REQUIRED. One of `active`, `experimental`, or `deprecated`, with the meanings below.
- `description`: OPTIONAL catalog description. It defaults to the package `description`.
- `logo`: OPTIONAL package-relative path to an SVG file, such as `assets/logo.svg`. It MUST NOT be absolute, MUST NOT contain `.` or `..` segments or backslashes, and MUST name a file that exists in the package. Sites read it from the package's release tag, so it does not need to be listed in `files`.
- `listed`: OPTIONAL boolean controlling catalog discovery. It defaults to `true`. When `false`, catalogs MUST omit the package, but documentation tools MUST still publish its documentation routes. This is not an access-control mechanism; unlisted pages remain reachable by direct URL.
- `slug`: OPTIONAL stable kebab-case identifier. It defaults to the unscoped package name, such as `styles` for `@codenhub/styles`.
- `order`: OPTIONAL non-negative integer for relative ordering. Lower values appear first; tools MUST use a deterministic fallback when it is absent.
- `demoUrl`: OPTIONAL absolute URL to a standalone live demo application. Sites MAY use it to link to or embed the demo.

`codenhub` also carries fields owned by other specs, which this one does not define: `docs` (`docs/specs/packages-documentation.md`, with `docs.reference` in `docs/specs/packages-reference.md` and `docs.versions` in `docs/specs/packages-docs-versions.md`), `assets` (`docs/specs/packages-demo.md`), `bundled` (`docs/specs/packages-lifecycle.md`), and `tools` (`docs/tooling.md`, "Reporting").

Every `private: false` package MUST declare `label` and `status`. Slugs MUST be unique across the workspace. A malformed field is invalid; tools MUST NOT fall back to other manifest fields to hide a missing required field or a malformed one.

Status has these meanings:

- `active`: Supported for normal consumer use.
- `experimental`: Publicly available, but some identified part of its API, behavior, output, or support level remains unstable. `docs/specs/packages-readme.md` says how the README states which.
- `deprecated`: Retained for existing consumers but not recommended for new adoption.

## Why identity is not under `docs`

Identity describes the package, and `apps/www`, `apps/demo`, and the README `status` notice read it without involving the documentation site, so it sits on `codenhub`; `codenhub.docs` keeps only the documentation opt-in and reference settings.

- Rejected: a nested `codenhub.package` object, which adds a level for no separation `codenhub` does not already give.
- Rejected: one object per site, such as `codenhub.docs` and `codenhub.www`, which declares `label` and `status` once per site so they drift apart.

## Releases without metadata

Some release tags predate `codenhub` metadata altogether: their manifest declares no `codenhub` at all, as `@codenhub/vite-plugin-add-loader@0.0.1` and `@codenhub/vite-plugin-defer-css@0.0.1` do. The documentation site leaves such a package out, because it has no documentation opt-in at that release. The package list on `codenhub.dev` still lists it, falling back to the npm `name` and `description` with no status, because the package is on npm and the index exists to find it. Such a tag cannot say `listed: false`, so for it alone the working tree's `listed` decides. This allowance is temporary: remove it from `apps/www/src/lib/catalog.ts` and `apps/www/src/lib/release-snapshot-integration.ts` once the newest stable release tag of every `private: false` package declares `codenhub.label` and `codenhub.status`, together with this section.
