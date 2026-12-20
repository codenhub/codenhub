---
status: IMPLEMENTED
last_updated: 2026-12-17
scope: Index of repository-wide documentation.
---

# Documentation

`docs/` holds durable project knowledge. [Contributing](../CONTRIBUTING.md) contains the contributor workflow, and [agent instructions](../AGENTS.md) contain how agents work here. The [documentation guidelines](guidelines/documentation.md) define how these documents are written, what their status means, and how they change.

Every document in `docs/` is listed here. Adding, moving, or deleting one updates this index in the same change.

Documentation for one package or one app lives with it, in its README and its own `docs/`; this index covers what holds across the repository. The [roadmap](roadmap.md) records where the repository is heading.

## Overview

| Document              | Contains                             |
| --------------------- | ------------------------------------ |
| [Roadmap](roadmap.md) | Repository-level intended direction. |

## Guidelines

| Document                                     | Contains                                                                                                                 |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Code](guidelines/code.md)                   | Naming, design, errors, inputs and state, testing practices, and documentation in code.                                  |
| [Stack](guidelines/stack.md)                 | The conventions of the project's languages and the tools that check them.                                                |
| [Documentation](guidelines/documentation.md) | Metadata, prompts, status and authority, recording decisions, exceptions, document roles, layout, and the writing voice. |
| [Security](guidelines/security.md)           | Secrets, untrusted input, what stays out of logs, and reviewing a change.                                                |
| [Accessibility](guidelines/accessibility.md) | The contrast pairs a package must meet, recorded exceptions, what is exempt, and what a contrast finding must show.      |

| Document                                                 | Contains                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [Brand](guidelines/brand.md)                             | Where Coden's brand is published, and how this repository names and presents its packages.                              |
| [Package naming](guidelines/package-naming.md)           | The branding test, naming vocabulary, title presentation, and each package's display name.                              |
| [Public docs writing](guidelines/public-docs-writing.md) | What a public package doc adds to the documentation guidelines' writing voice.                                          |
| [Website](guidelines/website.md)                         | The standards the public sites follow: stack, pages, languages, generated files, headers, privacy, delivery, and tests. |

## Repository references

| Document                  | Contains                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [Workspace](workspace.md) | The root scripts and what each guarantees, the shared tool configurations, and dependency versions.              |
| [Tooling](tooling.md)     | How the scripts are implemented, the TypeScript and Vitest configuration, narrowing a run, and adding a package. |
| [CI](ci.md)               | The pinned toolchain, the verification jobs, and dependency updates.                                             |
| [AI review](ai-review.md) | The AI reviewers a pull request can ask for, and which one fits a change.                                        |

## Specifications

| Document                            | Contains                                                               |
| ----------------------------------- | ---------------------------------------------------------------------- |
| [Tests](specs/tests.md)             | Test categories, where each lives, and coverage.                       |
| [Stack tests](specs/stack-tests.md) | The stack's runners, file names, configuration, scripts, and commands. |

| Document                                                         | Contains                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Package lifecycle](specs/packages-lifecycle.md)                 | Package metadata, scripts, exports, builds, dependencies, and versioning.                              |
| [Package releases](specs/packages-releases.md)                   | Cutting, authorizing, and publishing a release, and release readiness.                                 |
| [Bundle size](specs/packages-bundle-size.md)                     | What a release's `size.json` measures and records, and when it is compared.                            |
| [Package optimization](specs/packages-optimization.md)           | How to compare bundle savings with startup and runtime costs (draft).                                  |
| [Package metadata](specs/packages-metadata.md)                   | Package identity and presentation metadata in package.json#codenhub.                                   |
| [Package documentation](specs/packages-documentation.md)         | Consumer and maintainer documentation surfaces, ownership, completeness, and publication.              |
| [Package README](specs/packages-readme.md)                       | Public package README requirements.                                                                    |
| [README template](specs/packages-readme-template.md)             | A starting structure for a public package README.                                                      |
| [Documentation index template](specs/packages-index-template.md) | An advisory structure for a package documentation index.                                               |
| [API reference](specs/packages-reference.md)                     | Generated package API reference contracts.                                                             |
| [Package translations](specs/packages-translations.md)           | Translated READMEs and docs, drift checks, and how translations publish.                               |
| [Documentation versions](specs/packages-docs-versions.md)        | Which past package versions the documentation site keeps, their URLs, and how they build.              |
| [Package exceptions](specs/packages-exceptions.md)               | Scoped exceptions and compliance-check waivers.                                                        |
| [Package changelog](specs/packages-changelog.md)                 | Recommended changelog structure and release entries.                                                   |
| [Package development](specs/packages-development.md)             | Optional playground, dev, and debug environments.                                                      |
| [Package demos](specs/packages-demo.md)                          | Package demos and the application that aggregates them.                                                |
| [Errors](specs/errors.md)                                        | Consumer-facing error conventions and documentation.                                                   |
| [CSS packages](specs/css-packages.md)                            | Cascade layers, variants, and names that `@codenhub/styles` and `@codenhub/icons` share.               |
| [CSS build](specs/css-build.md)                                  | The one public build tool for both CSS packages, approved.                                             |
| [Composing classes](specs/css-compose.md)                        | `@compose` in `frisket`: a project's own classes from its sources' classes, approved.                  |
| [Trimming CSS](specs/css-trim.md)                                | How `frisket` judges which rules a project needs, by elements, classes, ids, and attributes, approved. |
| [Roadmaps](specs/roadmaps.md)                                    | Durable roadmap structure and content.                                                                 |
