# packages/crypto

## Traps

- **Moving a secret by value in the Rust core leaves copies in WebAssembly memory.** Rust moves are byte copies, and a move of a struct holding the password or a hash state, such as `Blake2b::finalize(self)`, left the password on the core's shadow stack where no wipe of the original reached it. The leak scan in `src/engine.test.ts` ("leaves neither the password nor the key in memory") caught it under Rust 1.93.1 with `opt-level = 3`. Prefer `&mut self` and borrows for anything holding secret bytes, and keep `wipe::scrub_stack()` after `derive`.
- **The integration tests read `dist/`.** `vitest run` from the package directory runs them against whatever was built last, so a change to `src/` can pass there against a stale build. `pnpm hub test crypto` builds first; run `pnpm build crypto` before calling vitest directly.
- **A Windows build of the core differed from CI's Linux build** while the toolchain was the same, because bounds checks keep their source path in the binary and Windows wrote `src\blake2b.rs` (Rust 1.93.1, PR #714's first `wasm:check`). `argon2/.cargo/config.toml` remaps `src\` to `src/`; keep it, and check a new source directory or a moved file the same way, with `strings src/argon2.wasm`.
- **A change under `argon2/` needs `pnpm wasm:build` in the same commit.** It rewrites `src/argon2.wasm` and `src/core-base64.ts`, and `wasm:check` in CI fails when either differs from a rebuild with the pinned toolchain.
