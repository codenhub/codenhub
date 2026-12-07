# packages/store

## Traps

- **The workerd and browser suites test whatever `dist/` holds.** `tests/integration/workerd.test.ts` and `tests/browser/` load the built package, and only check that `dist/` exists, so after a source change a stale build fails scenarios that need new code, or passes ones that should fail. `pnpm hub test store` and `pnpm hub test:browser store` build first; a direct `npx vitest run` does not, so run `pnpm hub build store` before it.
- **Cloudflare KV refuses the keys `.` and `..`.** Miniflare's KV rejected a `put` under either during the 0.1.0 rebuild (Miniflare 5.20261012.1-beta, 2026-12-07), as Cloudflare's KV limits page documents, so the store refuses those full keys on every driver (scope.md decision 8); the "rejects the keys no backend holds" scenario keeps it.
- **A rename over a busy file fails on Windows.** Two writes renaming onto one file at once failed with `EPERM` in 15 of 300 rounds of three concurrent writes (Windows 11, Node.js 26, 2026-12-07), so `fileSystemDriver` retries `EPERM`, `EACCES` and `EBUSY` renames on Windows for under a second, as `graceful-fs` does; "completes concurrent writes to one key through two driver objects" in `src/drivers/file-system.test.ts` keeps it.
