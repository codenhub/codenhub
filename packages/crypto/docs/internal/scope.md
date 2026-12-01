---
status: APPROVED
last_updated: 2026-12-01
scope: What `@codenhub/crypto` 0.1 covers, the invariants it keeps, and the decisions taken before building it.
---

# `@codenhub/crypto`: package scope

> **How to read this document.** Section 3 lists the **invariants**, the security and design commitments that hold unless there is a strong, explained reason to break them. Sections 1, 2, 4, 5 and 6 are the scope of 0.1, and section 7 records the decisions the maintainer approved: 1 to 7 before the build, 8 to 18 in the review of this document that settled its open questions, and 19 and 20 in the audit before the first release. [architecture.md](architecture.md) says how the package keeps all of it. Reversing a decision follows "Recording decisions" in `docs/guidelines/documentation.md`.

---

## 1. Context

[Symbolon](https://github.com/codenhub/symbolon), the identity provider built on `@codenhub/jwt` and `@codenhub/oidc`, runs on Node.js and on Cloudflare Workers, and both store password hashes in one database schema. Today each runtime hashes with what it has:

- **Node.js** uses Argon2id from `node:crypto` (19 MiB, two passes, one lane).
- **Workers** has only Web Crypto, which has no Argon2id, so it uses PBKDF2-HMAC-SHA256. Workers refuses more than 100,000 iterations, a sixth of the 600,000 Node.js uses.

A database moves from Workers to Node.js, since Node.js checks PBKDF2 hashes too, but not back: Workers cannot check an Argon2id hash, so every user of a database moved to Workers has to reset their password. Symbolon's `docs/architecture.md` says why it did not use WebAssembly: "a WebAssembly build would be the third-party dependency core packages do not take." Its `docs/scope.md` left the question open: Argon2id through WebAssembly "is the right algorithm, but Workers' CPU-time limits may make sane parameters impractical… Measure before deciding."

A first-party package removes the dependency objection: Symbolon's core already depends on `@codenhub/validation`. This package hashes and checks passwords with Argon2id on every runtime, producing the same bytes everywhere, so a hash made on one runtime is checked on any other.

### Why build it instead of depending on an existing library

- Symbolon must not depend on a core it does not own, which is the reason it rejected a WebAssembly build in the first place.
- Workers runs only WebAssembly compiled ahead of time: "`WebAssembly.instantiate()` only supports pre-compiled modules" ([Cloudflare](https://developers.cloudflare.com/workers/runtime-apis/webassembly/)). A library that compiles WebAssembly from bytes embedded in its JavaScript does not run there, so the package has to ship a `.wasm` file a Worker imports.
- The required scope is small: one algorithm, its string format, and the rehash rule.

### Why the name is `crypto`

Hashing and other cryptographic needs come up across the ecosystem: Symbolon's core also seals secrets with AES-GCM and compares them in constant time. `@codenhub/crypto` leaves room for those without a rename. The cost is that the name promises more than 0.1 ships, so the README states what the package covers and what it does not, and a new area is added only when a project needs it (decision 1).

---

## 2. Scope

### In scope (0.1)

- **Argon2id** (RFC 9106, version `0x13`): hash a password with a fresh salt, and check a password against a stored hash.
- **The PHC string format** for stored hashes, as the reference implementation writes it (`node:crypto` returns only the key, so the package writes the string on every runtime): `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`, standard base64 without padding.
- **Rehash reporting.** Checking a password also says whether its hash is weaker than what the package makes now, so the caller replaces it at that sign-in.
- **Parameters** with OWASP's first recommended configuration as the default (19 MiB, two passes, one lane), and options to raise them (decision 13), never below OWASP's floor (decision 11).
- **Limits** on what a stored hash may cost to check, with defaults and an option to change them (decision 9).
- **Password normalization.** Every password is normalized to Unicode NFKC before hashing and checking, as part of the stored format (decision 5).

### Out of scope (0.1)

- Argon2d and Argon2i, bcrypt, and scrypt.
- Argon2's secret key (a pepper) and associated data in the public API (decision 6). The WebAssembly core supports both, because RFC 9106's test vectors use them (section 6).
- Encryption, secret sealing, key derivation for keys, and general-purpose hashing. Web Crypto's `digest` already covers the last. Each is added when a project needs it, under decision 1.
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

- **Rehash rule.** A matching hash needs rehashing when any of its memory, passes, salt length or hash length is below the hasher's current setting, each compared on its own. A hash is kept when every one of those is at least the current setting (decision 12). A hash of another algorithm or version is never matched: `verify` refuses it as `unsupported_hash`.
- **Salt and output.** 16 bytes of salt from `crypto.getRandomValues`, and a 32-byte derived key.
- **Normalization before length.** The password is normalized to NFKC first, and the length bound of invariant 4 applies to the normalized UTF-8 bytes, so two spellings of one password are bounded alike.
- **Strict format parsing.** Only canonical base64 without padding, parameters in the order `m,t,p`, no leading zeros, and no unknown fields.
- **WebAssembly memory.** A WebAssembly memory grows but never shrinks, so an instance keeps the largest memory it has used. Workers allows 128 MB per isolate, including WebAssembly ([Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/)). The memory bound in invariant 4 keeps a stored hash from exhausting it, and one instance serves the isolate (decision 15).
- **Native or WebAssembly.** The native path is chosen by detecting `node:crypto`'s `argon2`, not by runtime name, since Bun and Deno answer to the `node` export condition and may or may not implement it. Both paths are tested to give the same bytes (section 6).

---

## 5. API

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher(); // { memory: 19456, passes: 2, parallelism: 1 }

const stored = await passwords.hash(password);
// { ok: true, value: "$argon2id$v=19$m=19456,t=2,p=1$…$…" }
// { ok: false, error: { issues: [{ code: "password_too_long", … }] } }

if (stored.ok) {
  const check = await passwords.verify(password, stored.value);
  // { ok: true, value: { isMatch: true, needsRehash: false } }
  // { ok: false, error: { issues: [{ code: "malformed_hash" | "unsupported_hash" | "hash_over_limit", … }] } }
}
```

Options are `memory` (KiB), `passes`, `parallelism` and `limits` (`maxMemory`, `maxPasses`, `maxParallelism`, `maxPasswordBytes`). Both methods take the password as a string and return the codenhub result shape (decision 8). Symbolon's `PasswordHasher` port throws on an unreadable hash today, so Symbolon wraps the package in a small adapter.

---

## 6. Testing and acceptance

- **Official vectors.** RFC 9106's Argon2id test vector, which uses a secret and associated data, and the reference implementation's vectors without them.
- **Differential tests.** Random passwords, salts and parameters hashed by the WebAssembly core and by `node:crypto`'s Argon2id give identical bytes.
- **Hostile input.** Stored hashes with huge memory or pass counts, too many lanes, a wrong version, unknown fields, non-canonical base64, and truncated strings each give the exact failed result, cheaply.
- **Leak checks.** Serialized failures never contain the password, salt or derived key.
- **Runtime matrix.** Node.js, in both the native and the WebAssembly path, Bun, Deno, workerd, and browsers (Chromium, Firefox, WebKit) (decision 7).
- **Normalization.** A composed and a decomposed spelling of the same password check against one hash.
- **Reproducible build.** CI rebuilds the `.wasm` from the Rust source with a pinned toolchain and fails when it differs from the committed file.
- **Measurement on a real Worker.** The CPU time of one hash at the default parameters, and at OWASP's equal-strength alternatives, on the Free and Paid plans. It decides what the docs say about Workers Free, not the defaults (invariant 3). It also answers Symbolon's open question.

**0.1 is done when:**

- Everything in scope above works on every runtime in the matrix.
- Every invariant holds and has a test.
- The Worker measurement is recorded in [measurement.md](measurement.md). A maintainer deploys it, since deploying is outward-facing.

Symbolon's Node.js app and Worker move to the package after its first release, and that move is where a database moved between them in either direction is shown to keep every password working.

---

## 7. Decisions

### Approved by the maintainer

These were asked explicitly and approved. They bind work while they stand; reversing one follows "Recording decisions" in `docs/guidelines/documentation.md`.

1. **The package is `@codenhub/crypto`, starting with password hashing.** The README states what it covers and what it does not, and a new area is added only when a project needs it. Rejected: `@codenhub/password`, which needs a rename once anything beyond passwords is added, as Symbolon's secret sealing could be.
2. **Argon2id on every runtime, including Workers.** It ends the one-way migration, and it is the algorithm OWASP recommends first. Defaults are never lowered to fit a runtime's CPU limit (invariant 3). Speed is not a goal beyond using the native implementation where one exists and SIMD in the WebAssembly build. Rejected: keeping PBKDF2 on Workers, which keeps the one-way migration and caps it at 100,000 iterations.
3. **The WebAssembly core is the project's own Rust code**, built for `wasm32-unknown-unknown` as `no_std`, with no crates and no `wasm-bindgen`. The compiled `.wasm` is committed, so only a contributor who changes the Rust needs a Rust toolchain, and CI rebuilds it with a pinned toolchain and fails on a difference. Rejected: hand-written WebAssembly text (WAT), which is hard to review and few people can review it; AssemblyScript, a 0.x compiler that would become the package's foundation, which `docs/guidelines/code.md` rejects; C, which offers nothing Rust does not here and needs its own toolchain; RustCrypto's `argon2` crate, a dependency that would shape what the package ships, when the algorithm is small, fully specified, and checked against both the RFC's vectors and OpenSSL through `node:crypto`. Moving to another language later costs a rewrite against the same tests, and no stored hash changes, since RFC 9106 fixes the output.

4. **No PBKDF2 support.** Symbolon's password hashing is still in unmerged pull requests, so no instance is known to hold a PBKDF2 hash, and Symbolon moves to Argon2id on both runtimes before its first release. If an instance with PBKDF2 hashes turns up, checking them is added then, which is not breaking. Rejected: checking PBKDF2 hashes from 0.1, which is code and tests for hashes nobody has.
5. **The package normalizes passwords with Unicode NFKC**, so a password typed as a composed or a decomposed "é" matches, for every consumer without each remembering to. It is part of the stored format and can never change. Symbolon normalizing as well changes nothing, since NFKC applied twice gives the same result. Rejected: leaving normalization to each consumer, where one that forgets locks out users whose keyboard encodes a character differently.
6. **No pepper or associated data in the public API in 0.1.** Nobody has asked for them, and adding them later is not breaking.
7. **Bun and Deno are tested in CI**, unlike `@codenhub/jwt`, which only expects them to work. Running everywhere is the package's whole point, and Bun and Deno are where detecting the native implementation (section 4) can go wrong.

### Approved in the review of this document

These settled the questions the draft left open, and the gaps its review found. Each was put to the maintainer with a recommendation, and the recommendations were taken.

8. **`hash` and `verify` return the codenhub result shape.** Issue codes are `malformed_hash`, `unsupported_hash`, `hash_over_limit` and `password_too_long`, each with `params` that never hold input. A password over the limit fails `hash` and answers `isMatch: false` from `verify`, since no stored hash can match it. Symbolon adapts with a small wrapper. Rejected: throwing on an unreadable stored hash, as Symbolon's port does, which breaks invariant 5.
9. **Limits default to 64 MiB of memory, 10 passes, 16 lanes and 1024 password bytes** (UTF-8, after NFKC), and `limits` changes them. Salt is bounded to 8–64 bytes and the key to 16–64, with no option. A hasher whose own cost is above its limits throws a `TypeError`, so it can always check what it writes. 64 MiB clears OWASP's largest configuration (46 MiB) and stays well inside Workers' 128 MB.
10. **The WebAssembly is delivered two ways.** The default and `node` entries carry it as base64 and compile it at run time, which works with any bundler and none; the `workerd` entry imports `argon2.wasm` as a module, the only form Workers runs. Rejected: a `.wasm` file for every runtime, which makes each consumer's bundler configuration part of first use.
11. **OWASP's floor.** A new hash's memory and passes must both be at least those of one of OWASP's five configurations: 47104 KiB with 1 pass, 19456 with 2, 12288 with 3, 9216 with 4, 7168 with 5.
12. **The rehash rule compares settings one at a time.** A hash with more memory and fewer passes than the current cost is rehashed, even when OWASP rates the two equal. Rejected: ranking configurations by strength, which a consumer cannot predict as easily, to save one hash at one sign-in.
13. **Options are `memory` (KiB), `passes` and `parallelism`**, the names `node:crypto` uses. Passwords are strings only; bytes are not accepted, since NFKC is defined on text.
14. **Outside Node.js the core runs on the calling thread**, and the docs say so, with a Web Worker as the answer in browsers. Rejected for 0.1: running the core in a worker thread, which needs a separate file per runtime and brings back the bundler problem decision 10 avoids.
15. **One WebAssembly instance per isolate**, reused across calls. Calls cannot interleave inside it because each runs synchronously. Rejected: an instance per call, which pays compilation and a fresh memory every time.
16. **Export conditions:** `workerd` gets the module import; `node` gets native Argon2id when `node:crypto` has a working one and the embedded core otherwise; `default` gets the embedded core. Release size tooling that cannot measure the `workerd` entry is raised before it is changed.
17. **Metadata:** `engines.node` `>=26`, status `experimental`, label `CryptoKit`.
18. **Build pins:** Rust 1.93.1, `Cargo.lock` committed and built with `--locked`, `*.wasm` marked binary in `.gitattributes`. CI runs Bun, Deno and the rebuild comparison in a job of its own, with actions pinned by commit SHA.

### Approved in the audit before the first release

19. **A failure's `issues` is typed as never empty** (`readonly [CryptoIssue, ...CryptoIssue[]]`), in an exported `CryptoFailure`, as `@codenhub/jwt` types its own. `issues[0]` is then an issue under `noUncheckedIndexedAccess`, as the docs' examples use it. Rejected: `readonly CryptoIssue[]`, which made every consumer write `issues[0]?.code` for a list that is never empty.
20. **`verify` takes `stored: string | null | undefined`.** A user who signs in another way has no password hash, so the column is nullable, and the docs already promised that `null` fails as `malformed_hash`. Rejected: `string`, which made a nullable column need a cast, and `unknown`, which would accept values no database column holds.
