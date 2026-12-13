# Breakage fixtures

- `pnpm check` reads these projects' imports as frisket's own and fails with `dependencies/undeclared` for a package such as `clsx` or `react` (December 2026, `packages/tools/src/checks/dependency-usage.ts`, which skips no fixture folder). The cases leave their `import` lines out: frisket reads the files as text, so the imports play no part.
- A page under `pages/` is the DOM the browser builds, as `outerHTML` gives it: `htmlparser2` adds no `<tbody>` or `<colgroup>`, so a page written as the source is would not match `tbody tr`.
