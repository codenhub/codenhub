# @codenhub/crypto

CryptoKit hashes and checks passwords with Argon2id, and gives the same bytes on Node.js, Bun, Deno, Cloudflare Workers and browsers, so a hash made on one runtime is checked on any other. It is written for apps that store password hashes in a database more than one runtime reads, which is how a table ends up with a column called `password_hash_v2`:

- **One algorithm everywhere.** Argon2id (RFC 9106) on every runtime, Workers included, using Node.js's own implementation where it has one and a small WebAssembly core everywhere else.
- **A stored hash cannot cost more than you allow.** Memory, passes, lanes, salt and hash lengths are checked against limits before any work starts, so a row someone tampered with cannot make a sign-in allocate gigabytes.
- **Bad input never throws.** A stored hash that is malformed, from another algorithm, or over the limits gives a failed result naming which check failed, never what the input said.
- **It tells you when to upgrade a hash.** Each successful check says whether the stored hash is weaker than what the hasher makes now, so you replace it at that sign-in.

> **Experimental:** the API may still change. Its first consumer, [Symbolon](https://github.com/codenhub/symbolon), hashes and checks passwords with the default options on Node.js and Cloudflare Workers, so far in its test suites rather than in production, and needed no change to the API. No real consumer has used custom options or limits, or run the package on Bun, Deno or in a browser, and one may still show that a function name, option name, issue code or its `params` must change. The stored hash format cannot change: it is the PHC string the reference implementation writes, with passwords normalized to Unicode NFKC.

## Installation

```sh
pnpm add @codenhub/crypto
```

## Usage

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher(); // 19 MiB, 2 passes, 1 lane: OWASP's first configuration

// At sign-up, store the string it returns.
const hashed = await passwords.hash(password);
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
} else {
  // The only failure is a password longer than 1024 UTF-8 bytes: hashed.error.issues[0].code === "password_too_long"
}

// At sign-in, check the password against the stored string.
const check = await passwords.verify(password, user.passwordHash);
if (!check.ok) {
  // a stored hash it cannot read: check.error.issues says why
} else if (!check.value.isMatch) {
  // wrong password
} else {
  if (check.value.needsRehash) {
    const upgraded = await passwords.hash(password);
    // Only if the row still holds the hash just checked, so a password reset in between wins.
    if (upgraded.ok) await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
  // signed in
}
```

Create the hasher once, when your module loads, and use it for every call. Options it cannot accept, such as a cost below OWASP's recommendations, throw a `TypeError` there, at startup, rather than at somebody's first sign-in.

## Documentation

- [Documentation overview](docs/index.md)
- [Hashing passwords](docs/hashing.md)
- [Verifying passwords](docs/verifying.md)
- [Limits](docs/limits.md)
- [Issues](docs/errors.md)
- [Runtimes](docs/runtimes.md)
- [API reference](docs/reference/index.md)

## Requirements

- Node.js 26 or newer, where it uses `node:crypto`'s native Argon2id. Bun, Deno, Cloudflare Workers and browsers run the bundled WebAssembly core, which needs WebAssembly with SIMD: Chrome 91, Firefox 89, Safari 16.4.
- On Cloudflare Workers, a bundler that resolves the `workerd` export condition and loads `.wasm` imports as compiled modules, as Wrangler does. [Runtimes](docs/runtimes.md#cloudflare-workers) explains, and says why the Workers Free plan's CPU limit is too small.
- In browsers, a Content Security Policy that allows WebAssembly (`'wasm-unsafe-eval'` in `script-src`), when the page sets one.
- ESM-aware package resolution. The package is ESM only and marked `sideEffects: false`.

## Notes

- **Password hashing only.** Despite the grand name, 0.1 does Argon2id password hashing and nothing else: no encryption, no general-purpose hashing (Web Crypto's `crypto.subtle.digest` does that), no bcrypt, scrypt or PBKDF2. Other areas are added when a project needs them.
- **Off the main thread only on Node.js.** Node.js's native Argon2id runs on its thread pool. Everywhere else the WebAssembly core runs on the calling thread, about a tenth of a second per hash at the default cost, so a browser page that hashes should do it in a Web Worker.
- **No pepper and no associated data** in 0.1. Adding them later is not breaking.

## License

Licensed under [Apache-2.0](LICENSE).
