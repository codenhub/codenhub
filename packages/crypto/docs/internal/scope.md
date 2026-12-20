---
status: APPROVED
last_updated: 2026-12-20
scope: What `@codenhub/crypto` covers, the invariants it keeps, and the decisions behind it.
---

# `@codenhub/crypto`: package scope

> **How to read this document.** Section 3 lists the **invariants**, the security and design commitments that hold unless there is a strong, explained reason to break them. Sections 1, 2, 4, 5 and 6 are the scope, and section 7 records the decisions. [architecture.md](architecture.md) says how the package keeps all of it. Reversing a decision follows "Recording decisions" in `docs/guidelines/documentation.md`.

---

## 1. Context

[Symbolon](https://github.com/codenhub/symbolon), the identity provider built on `@codenhub/jwt` and `@codenhub/oidc`, runs on Node.js and on Cloudflare Workers, and both store password hashes in one database schema. Without this package each runtime hashes with what it has: Node.js uses Argon2id from `node:crypto`, and Workers, whose Web Crypto has no Argon2id, uses PBKDF2-HMAC-SHA256 capped at 100,000 iterations. A database then moves from Workers to Node.js but not back, since Workers cannot check an Argon2id hash, and every user of a database moved to Workers has to reset their password.

Symbolon rejected a WebAssembly build as "the third-party dependency core packages do not take." A first-party package removes that objection: this one hashes and checks passwords with Argon2id on every runtime, producing the same bytes everywhere, so a hash made on one runtime is checked on any other.

### Why build it instead of depending on an existing library

- Symbolon must not depend on a core it does not own, which is the reason it rejected a WebAssembly build in the first place.
- Workers runs only WebAssembly compiled ahead of time: "`WebAssembly.instantiate()` only supports pre-compiled modules" ([Cloudflare](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)). A library that compiles WebAssembly from bytes embedded in its JavaScript does not run there, so the package has to ship a `.wasm` file a Worker imports.
- The required scope is small: one algorithm, its string format, and the rehash rule.

### Why the name is `crypto`

Symbolon's core also seals secrets with AES-GCM and compares them in constant time. `@codenhub/crypto` leaves room for those without a rename. The cost is that the name promises more than the package ships, so the README states what it covers and what it does not, and a new area is added only when a project needs it (decision 1).

---

## 2. Scope

### In scope

- **Argon2id** (RFC 9106, version `0x13`): hash a password with a fresh salt, and check a password against a stored hash.
- **The PHC string format** for stored hashes, as the reference implementation writes it (`node:crypto` returns only the key, so the package writes the string on every runtime): `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`, standard base64 without padding.
- **Rehash reporting.** Checking a password also says whether its hash is weaker than what the package makes now, so the caller replaces it at that sign-in.
- **Parameters** with OWASP's first recommended configuration as the default (19 MiB, two passes, one lane), and options to raise them (decision 13), never below OWASP's floor (decision 11).
- **Limits** on what a stored hash may cost to check, with defaults and an option to change them (decision 9).
- **Password normalization** to Unicode NFKC before hashing and checking, as part of the stored format (decision 5).

### Out of scope

- Argon2d and Argon2i, bcrypt, and scrypt.
- Argon2's secret key (a pepper) and associated data in the public API (decision 6). The WebAssembly core supports both, because RFC 9106's test vectors use them (section 6).
- Encryption, secret sealing, key derivation for keys, and general-purpose hashing, which Web Crypto's `digest` already covers. Each is added when a project needs it, under decision 1.
- Checking PBKDF2 hashes (decision 4).

---

## 3. Invariants

1. **The same bytes on every runtime.** For the same password, salt and parameters, every runtime produces the same hash, and the output matches RFC 9106. A hash made anywhere is checked anywhere.
2. **Runtime-agnostic.** It runs on Node.js 26+, Bun, Deno, Cloudflare Workers (workerd), and modern browsers. It uses `node:crypto`'s native Argon2id where the runtime has it, and the WebAssembly build everywhere else. Where a runtime forbids compiling WebAssembly from bytes, the package's export for that runtime imports the `.wasm` file as a module.
3. **Defaults are never lowered to fit a platform.** A runtime whose CPU limit cannot fit safe parameters, such as the Workers Free plan's 10 ms per request, is documented as unsuitable, not given weaker defaults. The package refuses to make new hashes below OWASP's lowest recommended configuration.
4. **Bounded cost.** Parsing a stored hash checks every parameter (memory, passes, lanes, salt and hash lengths) and the password's length against upper bounds before any work starts. A stored hash cannot make a check allocate gigabytes or run for minutes, and malformed input fails cheaply.
5. **Untrusted input never throws.** A stored hash that is malformed or out of bounds gives a failed result. Programmer errors, such as parameters below the floor, throw `TypeError` when the hasher is created.
6. **Constant-time comparison** of the derived key against the stored one.
7. **No secret leaves the package.** No password, salt or derived key appears in an error, an issue, or a log. Failures name which check failed, never what the input said.
8. **Best-effort memory hygiene.** The WebAssembly core zeroes the password and its working memory after each call. JavaScript strings cannot be zeroed, which the docs state.
9. **Zero runtime dependencies.** The WebAssembly core is the project's own Rust code: `no_std`, no crates, no `wasm-bindgen` (decision 3).
10. **Codenhub conventions.** ESM only, `sideEffects: false`, named exports. Follow the repository's docs, tooling and contribution standards (`AGENTS.md`, `docs/`).

---

## 4. Behavior details worth getting right

- **Rehash rule.** A matching hash needs rehashing when any of its memory, passes, salt length or hash length is below the hasher's current setting, each compared on its own (decision 12). A hash of another algorithm or version is never matched: `verify` refuses it as `unsupported_hash`.
- **Salt and output.** 16 bytes of salt from `crypto.getRandomValues`, and a 32-byte derived key.
- **Normalization before length.** The length bound of invariant 4 applies to the UTF-8 bytes after NFKC, so two spellings of one password are bounded alike.
- **Strict format parsing.** Only canonical base64 without padding, parameters in the order `m,t,p`, no leading zeros, and no unknown fields.
- **WebAssembly memory** grows but never shrinks, so an instance keeps the largest memory it has used. Workers allows 128 MB per isolate, including WebAssembly ([Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/)); the memory bound of invariant 4 keeps a stored hash from exhausting it, and one instance serves the isolate (decision 15).
- **Native or WebAssembly.** The native path is chosen by detecting `node:crypto`'s `argon2`, not by runtime name, since Bun and Deno answer to the `node` export condition and may or may not implement it. Both paths are tested to give the same bytes (section 6).

---

## 5. API

`createPasswordHasher(options)` returns `hash(password)` and `verify(password, stored)`, both returning the codenhub result shape (decision 8). The options and issue codes are in [`docs/hashing.md`](../hashing.md), [`docs/limits.md`](../limits.md) and [`docs/errors.md`](../errors.md). Symbolon's `PasswordHasher` port throws on an unreadable hash, so Symbolon wraps the package in a small adapter.

---

## 6. Testing

- **Official vectors:** RFC 9106's Argon2id vector, which uses a secret and associated data, and the reference implementation's vectors without them.
- **Differential runs** against `node:crypto`'s Argon2id with random passwords, salts and parameters.
- **Hostile stored hashes** each give their exact failed result, cheaply, and serialized failures never contain the password, salt or derived key.
- **Runtime matrix:** Node.js in both the native and the WebAssembly path, Bun, Deno, workerd, Chromium, Firefox and WebKit (decision 7).
- **Reproducible build:** CI rebuilds the `.wasm` with the pinned toolchain and fails when it differs from the committed file.
- **CPU time on a deployed Worker** decides what the docs say about the Workers plans, never the defaults (invariant 3). [measurement.md](measurement.md) is the procedure.

---

## 7. Decisions

1. **The package is `@codenhub/crypto`, starting with password hashing.** The README states what it covers and what it does not, and a new area is added only when a project needs it. Rejected: `@codenhub/password`, which needs a rename once anything beyond passwords is added.
2. **Argon2id on every runtime, including Workers.** It ends the one-way migration, and it is the algorithm OWASP recommends first. Defaults are never lowered to fit a runtime's CPU limit (invariant 3). Speed is not a goal beyond using the native implementation where one exists and SIMD in the WebAssembly build. Rejected: keeping PBKDF2 on Workers, which keeps the one-way migration and caps it at 100,000 iterations.
3. **The WebAssembly core is the project's own Rust code**, built for `wasm32-unknown-unknown` as `no_std`, with no crates and no `wasm-bindgen`. The compiled `.wasm` is committed, so only a contributor who changes the Rust needs a Rust toolchain, and CI rebuilds it with a pinned toolchain and fails on a difference. Moving to another language later costs a rewrite against the same tests, and no stored hash changes, since RFC 9106 fixes the output.
   - Rejected: hand-written WebAssembly text (WAT), which few people can review.
   - Rejected: AssemblyScript, a 0.x compiler as the package's foundation, which `docs/guidelines/code.md` rejects.
   - Rejected: C, which offers nothing Rust does not here and needs its own toolchain.
   - Rejected: RustCrypto's `argon2` crate, a dependency that would shape what the package ships, when the algorithm is small, fully specified, and checked against both the RFC's vectors and OpenSSL through `node:crypto`.
4. **No PBKDF2 support.** Symbolon's password hashing had not shipped with PBKDF2, so no instance is known to hold a PBKDF2 hash. Checking them is added if such an instance turns up, which is not breaking. Rejected: checking PBKDF2 hashes from the start, which is code and tests for hashes nobody has.
5. **The package normalizes passwords with Unicode NFKC**, so a password typed as a composed or a decomposed "é" matches, for every consumer without each remembering to. It is part of the stored format and can never change; a consumer normalizing as well changes nothing, since NFKC is idempotent. Rejected: leaving normalization to each consumer, where one that forgets locks out users whose keyboard encodes a character differently.
6. **No pepper or associated data in the public API.** Nobody has asked for them, and adding them later is not breaking.
7. **Bun and Deno are tested in CI**, unlike `@codenhub/jwt`, which only expects them to work. Running everywhere is the package's whole point, and Bun and Deno are where detecting the native implementation (section 4) can go wrong.
8. **`hash` and `verify` return the codenhub result shape.** Issue codes are `malformed_hash`, `unsupported_hash`, `hash_over_limit` and `password_too_long`, each with `params` that never hold input. A password over the limit fails `hash` and answers `isMatch: false` from `verify`, since no stored hash can match it. Rejected: throwing on an unreadable stored hash, as Symbolon's port does, which breaks invariant 5.
9. **Limits default to 64 MiB of memory, 10 passes, 16 lanes and 1024 password bytes** (UTF-8, after NFKC), and `limits` changes them. Salt is bounded to 8–64 bytes and the key to 16–64, with no option. A hasher whose own cost is above its limits throws a `TypeError`, so it can always check what it writes. 64 MiB clears OWASP's largest configuration (46 MiB) and stays well inside Workers' 128 MB.
10. **The WebAssembly is delivered two ways.** The default and `node` entries carry it as base64 and compile it at run time, which works with any bundler and none; the `workerd` entry imports `argon2.wasm` as a module, the only form Workers runs. Rejected: a `.wasm` file for every runtime, which makes each consumer's bundler configuration part of first use.
11. **OWASP's floor.** A new hash's memory and passes must both be at least those of one of OWASP's five configurations: 47104 KiB with 1 pass, 19456 with 2, 12288 with 3, 9216 with 4, 7168 with 5.
12. **The rehash rule compares settings one at a time.** A hash with more memory and fewer passes than the current cost is rehashed, even when OWASP rates the two equal. Rejected: ranking configurations by strength, which a consumer cannot predict as easily, to save one hash at one sign-in.
13. **Options are `memory` (KiB), `passes` and `parallelism`**, the names `node:crypto` uses. Passwords are strings only; bytes are not accepted, since NFKC is defined on text.
14. **Outside Node.js the core runs on the calling thread**, and the docs say so, with a Web Worker as the answer in browsers. Rejected: running the core in a worker thread, which needs a separate file per runtime and brings back the bundler problem decision 10 avoids.
15. **One WebAssembly instance per isolate**, reused across calls. Calls cannot interleave inside it because each runs synchronously. Rejected: an instance per call, which pays compilation and a fresh memory every time.
16. **Export conditions:** `workerd` gets the module import; `node` gets native Argon2id when `node:crypto` has a working one and the embedded core otherwise; `default` gets the embedded core. Release size tooling that cannot measure the `workerd` entry is raised before it is changed.
17. **Metadata:** `engines.node` `>=26`, status `experimental`, label `CryptoKit`.
18. **Build pins:** Rust 1.93.1, `Cargo.lock` committed and built with `--locked`, `*.wasm` marked binary in `.gitattributes`. CI runs Bun, Deno and the rebuild comparison in a job of its own, with actions pinned by commit SHA.
19. **A failure's `issues` is typed as never empty** (`readonly [CryptoIssue, ...CryptoIssue[]]`), in an exported `CryptoFailure`, as `@codenhub/jwt` types its own, so `issues[0]` is an issue under `noUncheckedIndexedAccess`. Rejected: `readonly CryptoIssue[]`, which makes every consumer write `issues[0]?.code` for a list that is never empty.
20. **`verify` takes `stored: string | null | undefined`**, and `null` fails as `malformed_hash`: a user who signs in another way has no password hash, so the column is nullable. Rejected: `string`, which makes a nullable column need a cast, and `unknown`, which accepts values no database column holds.
