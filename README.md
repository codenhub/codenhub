# CodenHub

Shared packages, apps, and project standards for and by [coden.agency](https://coden.agency).

## Packages

<!-- generated: packages start -->

### Applications

- `apps/demo`: Deployed app aggregating every package's demo/ output into one surface.
- `apps/dev`: Local app that shows every worktree of this repository and the standing of its packages.
- `apps/docs`: Documentation site that publishes every package README, public docs, and assets.
- `apps/www`: The CodenHub site: landing page, package list and package pages, and search across the docs.

### Libraries & Primitives

- `packages/components`: Lightweight, native Web Components wrapper for fast-loading SPA UIs.
- `packages/crypto`: Argon2id password hashing that gives the same bytes on Node.js, Bun, Deno, Cloudflare Workers and browsers.
- `packages/error`: Typed error normalization, result helpers, and opt-in registry presets for TypeScript apps.
- `packages/frisket`: A CSS trimmer that does not break your pages: drops the rules no file uses from any stylesheet, judging escaped, nested, and never-matching selectors, as a command or a Vite or PostCSS plugin.
- `packages/hadar`: Typed router built on the Navigation API, with React bindings: nested layouts, typed params and search, and navigation blocking.
- `packages/i18n`: Runtime-neutral translations with optional browser and locale-path integrations.
- `packages/icons`: Zero-runtime CSS icons from Lucide, Phosphor, Material Symbols, and Simple Icons, for Tailwind v4, Vite, PostCSS, or plain CSS.
- `packages/jwt`: JWS signing and verification, JWK import and export, key sets and key rotation on Web Crypto, for untrusted tokens.
- `packages/kbd`: Page-wide and target-scoped keyboard shortcut event binding registry.
- `packages/oidc`: OpenID Connect for both sides: a relying-party client and an OpenID Provider on the Fetch API, built on @codenhub/jwt.
- `packages/skills`: Installer CLI for a curated collection of AI agent skills, for every major agent harness.
- `packages/store`: Typed, validated key-value storage with one API over memory, Web Storage, IndexedDB, the file system, Cloudflare KV and Durable Objects.
- `packages/styles`: Build a consistent, themeable interface by writing class names on plain HTML, with one stylesheet of tokens, a reset, layout and type helpers, and component classes, and no JavaScript.
- `packages/theme`: Zero-dependency browser theme preference helper for TypeScript apps.
- `packages/toaster`: Instance-based browser toast and native dialog manager with accessible semantic, loading, and custom notifications.
- `packages/validation`: Zero-dependency validation of untrusted input for TypeScript: formats that return what a parser read, a bounded cost for input that fails, issues that never hold a value of the input, and tree-shakable validators.
- `packages/webauthn`: Server-side WebAuthn and passkey registration and sign-in checks on Web Crypto, for untrusted responses.

### Tooling

- `packages/file-scanner`: Finds, reads, and watches the files of a project that a build reads as text: globs, .gitignore rules, binaries, and encodings.
- `packages/optimizer`: Measure ESM consumer bundles and test isolated module splits.
- `packages/site`: Shared chrome, theme handling, and SEO helpers for the CodenHub deploy surfaces.
- `packages/style-system`: The curated primitives the CodenHub packages default to, so they stay consistent without depending on each other: the cascade layers and the variants.
- `packages/tools`: Workspace-aware repository tooling behind the root pnpm scripts.

### Plugins

- `packages/plugins/vite/add-loader`: Vite plugin that injects a full-screen page-loader overlay into every HTML entry point.
- `packages/plugins/vite/defer-css`: Vite plugin that defers loading of CSS stylesheets to prevent render blocking.

<!-- generated: packages end -->

## Repository

A pnpm workspace of packages, applications, and shared project standards:

- `packages/`: libraries and primitives, including framework plugins under `packages/plugins/` and the `hub` CLI under `packages/tools/`.
- `apps/`: the main site, the documentation site, the package demo aggregator, and a local development dashboard.
- `docs/`: repository-wide technical contracts, guidelines, and references.
- Each package's `README.md` and `docs/`: consumer documentation and package-local maintainer knowledge.

## Tooling

Root pnpm scripts use `hub`, the workspace-aware CLI in `@codenhub/tools`. It provides building, formatting, linting, type checking, unit and browser testing, compliance checks, and documentation generation. Commands accept package names, workspace directories, paths, globs, and changed-package selections.

`pnpm hub --help` describes the command surface, and `pnpm packages` lists workspace packages. [Repository tooling](docs/tooling.md) documents selectors, options, execution, and reporting. The toolchain versions are declared in `.nvmrc` and `package.json`.

## Documentation

- [Contributing](CONTRIBUTING.md): setup, contributor workflow, validation, branches, commits, and releases.
- [Agent instructions](AGENTS.md): agent behavior, communication, and context discipline.
- [Repository documentation](docs/README.md): the map of technical guidelines, specifications, and repository references.
- [Security](SECURITY.md): how to report a vulnerability.

## License

[Apache-2.0](LICENSE).
