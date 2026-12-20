---
status: APPROVED
last_updated: 2026-12-20
scope: Optional repo-level and package-level roadmap files.
---

# Roadmap spec

A roadmap is optional. It records durable direction for its scope, not a task list or a replacement for issue tracking.

## Locations

- The repository's roadmap is `docs/roadmap.md`.
- A package's roadmap is `<package-root>/docs/internal/roadmap.md`. Package-specific direction MUST NOT appear in root `docs/`.
- Public docs MAY mention planned work only as `docs/specs/packages-documentation.md` allows.

## Structure

A roadmap SHOULD use these headings, omitting those that do not apply and rewording one only when its purpose stays recognizable:

```md
---
status: DRAFT
last_updated: YYYY-MM-DD
scope: <repo/package/area this roadmap covers>
---

# Roadmap

## Purpose <!-- what it covers and why -->

## Current Focus <!-- the few near-term priorities; keep it short -->

## Planned <!-- intended, not yet active -->

## Later / Possible <!-- uncommitted ideas -->

## Not Planned <!-- rejected or out of scope, with a reason when not obvious -->

## Notes <!-- durable context; promote or remove when stale -->

## References <!-- related docs, issues, and supporting files -->
```

Entries are outcome-focused and concise, linking deeper documents for detail. Dates, owners, and statuses appear only for a real commitment or constraint. A roadmap changes when its direction does, not with every implementation step.
