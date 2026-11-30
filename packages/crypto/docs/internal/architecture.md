---
status: IMPLEMENTED
last_updated: 2026-11-30
scope: How `@codenhub/crypto` is built and why, for whoever changes it next.
---

# CryptoKit architecture

This records how `@codenhub/crypto` keeps the invariants of [scope.md](scope.md) section 3, and the reasoning behind choices the code does not make obvious. Public behavior is in the package docs; this is for changing the package without breaking what it relies on. Decisions are listed in [scope.md](scope.md) section 7. How to measure a deployed Worker is in [measurement.md](measurement.md).

## Module layout

| Path                                    | Role                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `argon2/`                               | The Rust crate compiled to `src/argon2.wasm`: Argon2id and BLAKE2b, `no_std`, no crates.                          |
| `scripts/build-wasm.mjs`                | Builds the crate and writes `src/argon2.wasm` and `src/core-base64.ts`; `--check` compares instead of writing.    |
| `src/engine.ts`                         | The `Argon2id` function type, and the wrapper that runs one request on a WebAssembly instance.                    |
| `src/embedded.ts`                       | The wrapper instantiated from `CORE_BASE64`, shared by the default and `node` entries.                            |
| `src/native.ts`                         | Detects `node:crypto`'s `argon2`, checks it against a known answer, and falls back to a given implementation.     |
| `src/phc.ts`                            | Strict PHC string parsing and formatting, canonical base64, and the fixed salt and hash bounds.                   |
| `src/options.ts`                        | Option and limit validation, the OWASP floor, and the defaults.                                                   |
| `src/hasher.ts`                         | `hash` and `verify` on top of any `Argon2id`: normalization, the password bound, comparison, and the rehash rule. |
| `src/index.ts`, `node.ts`, `workerd.ts` | The three entries. Each only picks an `Argon2id` and passes it to `createHasher`.                                 |

Everything above `hasher.ts` is shared, so the three entries differ in one line each, and a behavior test against one entry covers the others' logic. The integration and runtime tests run against every entry anyway, because what differs between them, loading the core, is exactly what breaks on a new runtime.

## Entries and export conditions

`package.json` maps `workerd` to `dist/workerd.js`, `node` to `dist/node.js`, and `import`/`default` to `dist/index.js` (decision 16). `types` points every condition at `index.d.ts`, since the three entries export the same API.

- **Default** carries the core as base64 (`core-base64.ts`, about 35 KB) and compiles it with `WebAssembly.instantiate(bytes)`. Embedding works with every bundler and with no bundler, which a separate `.wasm` file does not: each bundler has its own way to emit and locate an asset, and a consumer who gets it wrong sees a 404 at the first sign-in. The cost is a third more bytes than the binary, which matters little for a module loaded once on a server or lazily in a page (decision 10).
- **`node`** uses the same embedded core as its fallback, for Bun and Deno.
- **`workerd`** imports `./argon2.wasm` as a module, because Workers refuses to compile from bytes at run time (`WebAssembly.compile` throws `CompileError`; `tests/integration/workerd.test.ts` asserts it). tsdown keeps the import external and copies the file to `dist/`; Wrangler's default module rules upload it as `CompiledWasm`, which `bench/` confirms with `wrangler deploy --dry-run`.

The base64 module is generated, never edited, and `wasm:check` compares it with the committed binary as well as the binary with a fresh build.

## The WebAssembly core

The crate builds for `wasm32-unknown-unknown` with `+simd128`, `opt-level = 3`, LTO, one codegen unit and `panic = "abort"`, pinned to Rust 1.93.1 by `rust-toolchain.toml` and to its (empty) dependency set by `Cargo.lock` and `--locked`. The same toolchain gives the same bytes, which is what lets CI compare the committed `.wasm` with a rebuild (decision 18). The binary is about 26 KB and imports nothing: no WASI, no `wasm-bindgen` glue, no allocator. `src/engine.test.ts` asserts the empty import list, so a change that pulls in an import fails there before it fails on a runtime.

### Interface

The module exports its memory and two functions:

- `reserve(input_bytes, memory_kib, lanes) -> offset` grows the memory to fit the inputs and the blocks, and returns where to write the inputs, or 0 when the cost is invalid or the memory cannot grow.
- `argon2id(password_bytes, salt_bytes, secret_bytes, associated_bytes, output_bytes, memory_kib, passes, lanes) -> status` derives the key from the inputs at that offset, in the order password, salt, secret, associated data, then room for the output. It returns 0, 1 for parameters RFC 9106 does not allow, or 2 when the memory is too small.

The input area starts at `__heap_base` rounded up to a block (1 KiB), and the blocks start after it, rounded the same way. `reserve` also refuses more than 2 GiB of blocks, because offsets past `isize::MAX` (2^31 - 1 on wasm32) make `pointer::add` undefined behavior; only a `maxMemory` raised far past its default reaches it. There is no allocator: the layout is fixed per call, and the memory is grown with `memory.grow`, which is all an allocator would do here. Secret and associated data are in the interface only because RFC 9106's test vector uses them; the public API passes neither (decision 6).

### Argon2id

`argon2.rs` follows RFC 9106 section 3 directly: H0 from BLAKE2b-512, the first two blocks of each lane from H', then passes of segments with data-independent addressing in the first half of the first pass and data-dependent addressing after. `block_count` rounds memory down to a multiple of `4 * lanes` blocks, as the RFC does. Lanes are filled one after another; the core is single-threaded, which `docs/hashing.md` tells consumers.

Correctness rests on tests, not on reading: RFC 9106's vector (with secret and associated data), seven vectors from the reference implementation, and 40 random requests per run compared with `node:crypto`'s `argon2Sync`, which is OpenSSL's implementation, covering odd lane counts, memory that is not a multiple of four lanes, key lengths from 4 to over 1000 bytes (H' with chaining), and empty passwords.

### Wiping

The password and secret fields are wiped with volatile writes after each derivation, every block is wiped at the end of `derive`, and BLAKE2b wipes its state and buffer in `finalize`. That was not enough: the leak test in `engine.test.ts`, which scans the whole WebAssembly memory for the password and the derived key, still found the password, because Rust moved the BLAKE2b state by value and left copies on the shadow stack that no wipe of the original reached. Two changes fixed it: `finalize` takes `&mut self` rather than `self`, and `scrub_stack` zeroes 64 KiB below the caller after each derivation, behind `#[inline(never)]` and `black_box` so it is not optimized away. The JavaScript side zeroes the whole input area after reading the key. If a call fails in the core, the wrapper zeroes the entire memory and drops the instance. That also zeroes the core's constants, so a call that was already waiting on the same instance starts over on a fresh one rather than run on it; on the wiped instance it returned a wrong key without any error (`engine.test.ts` covers it).

The test is the guard. A change to the Rust that moves a secret by value can bring the failure back; if it does, prefer borrowing over moving, and keep the scrub.

## Running the core

`createWasmArgon2id(instantiate)` returns an `Argon2id` that instantiates on first use and keeps one instance for the isolate (decision 15). A derivation runs synchronously from `reserve` to reading the key, so calls from concurrent promises cannot interleave inside the core, and one instance is enough. Its memory stays at the largest size it reached, which the limits bound: 64 MiB of blocks by default, plus a page or two of input.

A failed instantiation resets the cached promise, so a page whose Content Security Policy forbids WebAssembly, or a transient failure, rejects that call and retries on the next instead of failing forever.

## The native path

`native.ts` reads `argon2` from a namespace import of `node:crypto`, not a named import: Bun and Deno answer to the `node` condition but have no `argon2` (Bun 1.3.13 and Deno 2.9.8, checked 2026-11-30), and a named import of a missing export fails to load the module at all. A function by that name is then trusted only after it answers a known vector, the smallest valid hash (8 KiB, one pass), so a runtime that adds a partial or wrong `argon2` falls back rather than writing hashes no other runtime checks. The choice is made once, lazily, and shared by concurrent first calls.

Node.js's `argon2` runs on the libuv thread pool, which is the reason to prefer it over the core on Node.js: the core would hold the event loop for the whole derivation.

## Hashing and verifying

`hash` normalizes to NFKC, encodes UTF-8, checks the byte bound, draws a 16-byte salt, derives 32 bytes, and formats. `verify` parses first, so an unreadable hash is reported whatever the password, then normalizes and derives with the stored cost, and compares with `constantTimeEqual`, whose running time depends only on the lengths, which are public in the stored string.

Before normalizing, a password longer than eight times `maxPasswordBytes` UTF-16 units is refused outright. NFKC can shorten a string, by composing a letter and marks into one character, but not to an eighth of its length, so such a string is over the bound whatever it normalizes to, and refusing it first keeps a multi-megabyte password from costing a normalization pass.

The rehash rule compares each setting on its own (decision 12): memory, passes, salt length and key length, each against the hasher's current value. Lanes are not compared. Comparing "strength" across OWASP's configurations was rejected as harder to predict for a consumer than one extra hash at one sign-in.

## Parsing stored hashes

`parseHash` takes `unknown`, since the value comes from a database column. Checks run in order of cost, and the first failure is the result:

1. Type, then length: more than 256 characters is refused before any splitting.
2. Five `$` fields, an algorithm name matching `[a-z0-9-]{1,32}`, then `argon2id` itself; other names are `unsupported_hash`, anything else malformed.
3. `v=19` exactly; another version, or a missing `v=` field (which PHC defines as 16), is `unsupported_hash`.
4. `m=<n>,t=<n>,p=<n>` in that order, digits only, no leading zeros, at most ten digits, within 32 bits and RFC 9106's ranges.
5. Memory, passes and lanes against the hasher's limits (`hash_over_limit`).
6. Salt and hash as canonical base64: standard alphabet, no padding, no length that no byte string has, and no set bits past the last byte. Then their byte bounds.

Canonical decoding matters because two strings that decode to the same bytes would both check, and the rehash rule and any deduplication a consumer does assume one hash has one spelling. Node.js and the reference implementation write the canonical form, so nothing real is refused.

## Options

`readOptions` rejects unknown keys by name, then checks each number, then the OWASP floor (both memory and passes at or above one of the five configurations, decision 11), then 8 KiB per lane, then that the cost is within the limits. The last rule makes it impossible to build a hasher that writes hashes it then refuses as over its limits.

## Tests

| Suite                                      | What it guards                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `src/engine.test.ts`                       | Vectors, differential runs against Node.js, the committed binary, no imports, recovery, the leak scan.      |
| `src/phc.test.ts`, `src/options.test.ts`   | Every parse and option rule, with exact messages.                                                           |
| `src/hasher.test.ts`, `src/native.test.ts` | The hasher's behavior on an injected engine, and the native detection paths.                                |
| `tests/integration/`                       | The built entries: interop between native and WebAssembly, hostile input, leaks, workerd through Miniflare. |
| `tests/browser/`                           | The scenarios in Chromium, Firefox and WebKit through Playwright.                                           |
| `tests/runtimes/smoke.mjs`                 | The scenarios on Bun and Deno, resolving the package by name.                                               |

`tests/scenarios.ts` is the one list of runtime scenarios every environment runs. It imports nothing at run time, so Bun and Deno load it without a bundler.

## Open questions

- The CPU time of one hash on a deployed Worker is not measured yet. [measurement.md](measurement.md) is the procedure; the numbers go there, and decide what `docs/runtimes.md` says about Workers.
- The release tooling measures every `exports` entrypoint with rolldown. Whether it handles the `workerd` entry's `.wasm` import is unknown until the first cut; if it does not, the tooling change is raised then (decision 16).
- Cloudflare's Vite plugin has not been tried. Wrangler is the tested path.
