---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: How to measure the speed and size of a release against the release before it and against zod/mini and valibot, and where the figures go.
---

# Measurements

## Purpose

The method answers two questions with numbers: "is it faster?", against the release before, and "is it fast enough?", against zod/mini, the library the package holds its size to ([The bar for size](dependencies-and-adoption.md#the-bar-for-size)), with valibot beside it for reference. It is internal: [No comparison with other libraries](roadmap.md#no-comparison-with-other-libraries) still holds for what is published.

Each minor release runs it and puts its figures in its release pull request. The changelog states what got faster or smaller, and `size.json` at the release tag holds the size. Rejected: a table of the current release kept in this file, because the figures depend on the machine and the date, and rewriting it is paid every release while `size.json` and the changelog already carry size. Rejected: a table per release, which grows with every release while only the latest is read.

## Method

- **Speed.** The scenarios of `bench/run.mjs`, one whole run per process, each build or library in its own process, alternated round by round, and the median of the rounds taken. A scenario run alone is faster than in a whole run, so only whole runs are compared. Absolute figures belong to one machine and one Node.js version; read the ratios. Runs of the same build differ by up to a third, so a ratio between 0.8 and 1.25 is no change unless more rounds narrow it.
- **The previous release.** Its tarball from npm, `npm pack @codenhub/validation@<version>`, against `dist/` of the cut, both run by the same copy of `bench/run.mjs` with the import pointed at each.
- **Other libraries.** The same scenarios written for each, outside the repository, since this package installs neither. Each scenario keeps the whole result, as `bench/run.mjs` does: a harness that keeps only `ok` lets the engine skip building the result and inflates each library's figures unevenly.
- **Size.** What `size.json` records for this package. Against other libraries, the typical form of [The bar for size](dependencies-and-adoption.md#the-bar-for-size), bundled with esbuild, minified and gzipped at level 9.
