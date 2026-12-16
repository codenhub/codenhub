---
status: APPROVED
last_updated: 2026-12-10
scope: Optional workspace package development, consumer-debug, and deployable demo workflows.
---

# Package development spec

This document defines the preferred workflow for fast package development and pre-ship confidence when automated tests alone do not make real usage easy enough to exercise.

## Applicability

This workflow is optional by default. Packages do not need `playground`, `dev`, or `debug` folders just to comply with repository structure.

Missing this workflow is non-compliant only when the package directly suffers from not having it and adding it would immediately remove recurring development or debugging pain.

Use this workflow when a package needs one or more of these:

- Fast iteration against realistic usage while developing package behavior.
- Manual or exploratory debugging with real package imports.
- Pre-ship confidence that public imports and bundled output behave like consumer code expects.
- Separate local environments for different runtimes or dependency sets.
- A real, deployed surface that lets people try the package in a browser, aggregated by a shared demo app; `docs/specs/packages-demo.md` defines that contract.

## Directory Roles

Use these directories only when they help the package:

```text
packages/example/
  playground/
  dev/package.json
  debug/package.json
  debug/node/package.json
  debug/cf/package.json
  demo/package.json
  conformance/package.json
```

- `playground`: Shared real-usage scenario source. This is leaf code, not a workspace package. It imports the package like a consumer, for example `import { createStore } from "@codenhub/store";`, then runs realistic use cases.
- `dev`: Private workspace package or app that runs playground scenarios against live package source from `src/` for fast iteration.
- `debug`: Private workspace package or app that runs playground scenarios through package public exports and built output before shipping.
- `demo`: Private workspace package that runs playground scenarios through package public exports and built output as a real, deployable app. A shared demo app aggregates every package's `demo` output into one deployed surface rather than one deployment per package; `docs/specs/packages-demo.md` defines the contract it expects from `demo`.
- `conformance`: Private workspace app that serves the package, through its public exports and built output, to an external conformance or certification suite, such as the OpenID Foundation's for `@codenhub/oidc`. It belongs to the package it certifies, so it lives beside it rather than in `apps/`, which holds the repository's own sites.
- `tests`: Automated unit, integration, end-to-end, and visual tests. `docs/specs/tests.md` defines automated test placement and execution.

`dev` and `debug` may be one level deeper when dependency sets or runtimes need separation, such as `packages/example/debug/node/package.json` and `packages/example/debug/cf/package.json`.

## Scenario Code

Keep reusable real-usage code in `playground` so `dev` and `debug` exercise the same behavior. Avoid copying the same scenario into both environments.

Playground code should use public package imports, not private source or output paths:

```ts
import { createStore } from "@codenhub/store";

const preferences = createStore({
  storageKey: "preferences",
  initialState: { theme: "system" },
});
```

Environment-specific setup belongs in `dev` or `debug`. The scenario should stay focused on the consumer use case.

## Source Resolution

`dev` MUST run the package against live source code. It may use aliases, runtime loaders, or bundler configuration so public imports resolve to `src/` entrypoints. It should not depend on stale `dist` output.

`debug` MUST NOT resolve the package under inspection to source files. It should use the same public imports as consumer code and run against the package exports and built output.

Until every relevant package is published or external package installs are practical, `debug` MAY depend on the package under inspection with `workspace:*`. This is acceptable only when `debug` still resolves through package public exports and built output. Build the package before running `debug` when its exports point to `dist`; `hub debug` does, as `docs/tooling.md` describes.

`conformance` follows the same rule as `debug`: a suite that certified the package's source would certify something no consumer installs.

`demo` follows the same rule as `debug` and for the same reason: it MUST NOT resolve the package under inspection to source files. `debug` stays local, but `demo` output can be deployed publicly by `apps/demo`, so a demo silently running against `src/` would show a consumer a package that does not exist yet. `demo` MAY depend on the package under inspection with `workspace:*` under the same interim allowance as `debug`, and MUST build the package before running or building `demo` when its exports point to `dist`.

## Workspace Matching

Repository workspace globs include package-local development environments at the depths their directory roles support:

```text
packages/*/{dev,debug,demo}/package.json
packages/*/conformance/package.json
packages/*/{dev,debug}/*/package.json
packages/plugins/**
```

`playground` is intentionally not matched as a workspace package.

## Ports

Each environment, and each browser suite that starts a server of its own, asks for a port no other one asks for, so that one started beside another opens where its address says. A browser suite that reuses a running server would otherwise test another package's pages ([#898](https://github.com/codenhub/codenhub/issues/898)). A new environment or suite takes the next free port and adds it here.

| Port | Server                                       |
| ---- | -------------------------------------------- |
| 5183 | `styles/dev`                                 |
| 5184 | `styles/debug`, and the styles browser suite |
| 5185 | `theme/dev`                                  |
| 5186 | `theme/debug`                                |
| 5187 | `hadar/dev`                                  |
| 5188 | `hadar/debug`                                |
| 5189 | `toaster/dev`                                |
| 5190 | `toaster/debug`                              |
| 5191 | `theme/demo`                                 |
| 5192 | the i18n browser suite                       |
| 5193 | the validation browser suite                 |
| 5194 | the jwt browser suite                        |
| 5195 | the `apps/docs` browser suite                |
| 5196 | the store browser suite                      |
| 5197 | `icons/dev`                                  |
| 5198 | the crypto browser suite                     |
| 5199 | `icons/debug`                                |
| 5200 | `icons/demo`                                 |
| 5201 | `styles/demo`                                |
| 5202 | `toaster/demo`                               |
| 5203 | `webauthn/debug`                             |

A port that is taken still moves an environment to the next free one, as Vite does unless `strictPort` is set, so the same environment started in two worktrees runs on two ports. A tool that needs a running server's address reads it from the server's output, as `apps/demo` does, rather than from this table.

## Relationship To Automated Tests

This workflow does not replace automated tests. Put automated unit tests next to the source they verify, or use package-local `tests/` directories for integration, end-to-end, visual, or separated unit tests when colocation is worse.

Do not move automated tests into `playground`, `dev`, or `debug` only because they exercise real usage. If a scenario becomes deterministic and valuable as a gate, promote it into the package's automated test structure.
