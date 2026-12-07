---
status: APPROVED
last_updated: 2026-12-07
scope: Distributing `@codenhub/skills` as a Claude plugin.
---

# Claude plugin

## Purpose

How the collection reaches Claude as the plugin `coden-skills`, and why it follows release tags rather than `main`.

## Layout

- `.claude-plugin/marketplace.json` at the repository root is the marketplace `codenhub`. Users add it as `codenhub/codenhub`. A marketplace has no display name, so its owner, `CodenHub`, is what users read.
- Its entry `coden-skills`, shown as "Coden Skills", fetches this package's folder with a `git-subdir` source pinned to a release tag.
- `packages/skills/.claude-plugin/plugin.json` describes the plugin, and `icon.png` beside it is the app icon from coden.agency/brand. The plugin reads skills from the default `skills/`, so drafts stay out. `.claude-plugin/` is not in the npm tarball.
- `tests/claude-plugin.test.ts` keeps the entry and the manifest in step with `package.json`.

## Following releases

Claude Code, claude.ai, and Anthropic's plugin directory read the plugin from git rather than npm, so the npm release rules (`docs/specs/packages-lifecycle.md`, "Publishing") do not stop an unreleased commit from reaching users. Three rules keep the plugin on releases:

- The marketplace entry's `ref` MUST name the package's latest release tag, `@codenhub/skills@<version>`. A branch would give every new install whatever `main` holds between releases.
- The `ref` is raised in an ordinary pull request after the tag exists, like a catalog entry (`CONTRIBUTING.md`, "Releasing"). Raising it in the release commit would name a tag that does not exist yet, and installs would fail until the tag was pushed.
- `plugin.json` MUST declare the package's version, because Claude Code compares it to decide whether an installed copy is current. `hub release --cut` raises both.

Anthropic's directory follows a branch or tag set in its developer portal, not the marketplace. A maintainer moves that tag to each release and publishes the version there, which keeps a person on every version that reaches the directory.

Rejected: following `main` with a pinned `version`. The version stops installed copies from updating between releases, but new installs, claude.ai, and the directory read the newest commit whatever the version says.
