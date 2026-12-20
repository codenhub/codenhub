# apps/dev

## Traps

- **`pnpm dev:ui` does not place the brand assets.** `hub` syncs `codenhub.assets` before `build` and `dev` only, so in a fresh checkout `dev:ui` serves the sidebar logo and favicon as missing files (tools at the commit after 3febd8b9a, December 2026; `packages/tools/src/commands/registry.ts`). Until codenhub/codenhub#1032 is fixed, run `pnpm hub assets apps/dev` once, or `pnpm build apps/dev`, before `dev:ui`.
