---
status: DRAFT
last_updated: 2026-12-13
scope: `@codenhub/theme` direction.
---

# Roadmap

## Purpose

Durable direction for `@codenhub/theme`. The repo-wide roadmap is `docs/roadmap.md`.

## Planned

- **Parametric 3-input OKLCH theme derivation:** compute the full semantic surface, text, subtle/strong border, and accent token scale from three base inputs (background, accent, contrast) with enforced WCAG/APCA contrast floors, chroma clamping, and `prefers-contrast: more` output so customization cannot produce unreadable themes.
