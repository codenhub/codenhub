---
title: Overview
description: What CryptoKit does, why one password hash format across runtimes matters, a first hash and check, and the reading path.
---

# Hash passwords once, check them anywhere

`@codenhub/crypto` (CryptoKit) stores passwords the way they should be stored: as Argon2id hashes, the algorithm OWASP recommends first. It makes a hash when a user sets a password, checks a password against that hash when they sign in, and tells you when an old hash should be replaced with a stronger one.

The part it exists for is the word "anywhere". Node.js has Argon2id built in. Cloudflare Workers, browsers, Bun and Deno do not, and Web Crypto offers only PBKDF2, so an app that runs on more than one of them usually ends up with two kinds of hash in one table, and a database that can move in only one direction. Nobody plans that migration; it just happens. CryptoKit gives every runtime the same Argon2id: Node.js's own where it exists, and a small WebAssembly core everywhere else, tested to give the same bytes. A hash made by a Worker is checked by a Node.js server and the other way around, and a user does not have to reset a password because the code moved, short of a rare Unicode case between runtimes of very different ages that [Runtimes](runtimes.md#unicode-versions) describes.

## A password hash in one paragraph

A password hash is a slow, salted, one-way function of the password. **One-way** means the stored string does not reveal the password. **Salted** means each hash mixes in 16 random bytes, so two users with the same password get different strings and an attacker cannot look passwords up in a precomputed table. **Slow** is the point, and it is the rare corner of software where "too fast" is a bug report: checking one guess costs about 19 MiB of memory and a few dozen milliseconds, which you pay once per sign-in and an attacker who stole your database pays once per guess per user. Argon2id's cost comes mostly from memory, which is what makes guessing on graphics cards expensive.

The stored string carries everything needed to check a password later, in the PHC string format the reference implementation also writes. Node.js returns only the key, so on Node.js too the package writes the string itself:

```text
$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>
```

`m` is the memory in KiB, `t` the number of passes over it, and `p` the number of lanes. Because the cost is in the string, a hash made with old settings still checks after you raise them.

## Installation

```sh
pnpm add @codenhub/crypto
```

The package is ESM only and has no runtime dependencies. Everything is imported by name from `@codenhub/crypto`; the only other export is `@codenhub/crypto/package.json`, for tools that read the version. The right implementation for your runtime is picked by export conditions, so the import is the same everywhere; [Runtimes](runtimes.md) explains how.

## Quick start

The running example in these pages is the sign-up and sign-in of a small app with a `users` table:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

// Sign-up: store the string.
const hashed = await passwords.hash("correct horse battery staple");
if (hashed.ok) {
  await db.users.insert({ email, passwordHash: hashed.value });
}

// Sign-in: check a password against it.
const check = await passwords.verify("correct horse battery staple", user.passwordHash);
if (check.ok && check.value.isMatch) {
  // signed in
}
```

`createPasswordHasher` is called once, when your module loads. It checks its options then and throws a `TypeError` for a mistake in them, so a typo in the configuration fails at startup instead of at someone's sign-in. Creating a hasher does no other work: the implementation loads on the first `hash` or `verify` call. The hasher it returns is frozen and is shared by every call.

## Reading the result

Both methods return a result rather than throwing, for anything that depends on input: a password a user typed or a string that came out of your database. A result is one of two frozen plain objects, so you branch on `ok`:

```ts
const check = await passwords.verify(password, user.passwordHash);

if (check.ok) {
  check.value; // { isMatch: boolean, needsRehash: boolean }
} else {
  check.error.issues; // e.g. [{ code: "malformed_hash", message: "…", params: { check: "salt" } }]
}
```

A wrong password is not a failure: it is `{ ok: true, value: { isMatch: false, needsRehash: false } }`. People mistype passwords all day; that is a typo, not an incident. A failure means the stored string is one the hasher cannot or will not check. No issue ever holds the password, the salt or the hash, so a failed result is safe to log. The shape is the same as `@codenhub/validation`'s and `@codenhub/jwt`'s results, so code that handles one handles the others. [Issues](errors.md) lists every failure and the types for your own code.

## Reading path

1. [Hashing passwords](hashing.md): making a hash at sign-up, what the cost options do, and how passwords are normalized and bounded.
2. [Verifying passwords](verifying.md): checking a password at sign-in, hiding which emails have accounts, and replacing a weak hash when `needsRehash` says so.
3. [Limits](limits.md): the upper bounds that keep a tampered stored hash from costing you gigabytes, and how to raise them with your cost.
4. [Issues](errors.md): every failure code, its `params`, the exported types, and the `TypeError`s for mistakes in your own code.
5. [Runtimes](runtimes.md): what runs where, Cloudflare Workers setup and its CPU limits, browsers, the event loop, and what the package cannot wipe from memory.

The [API reference](reference/index.md) lists every export with its signature.

Start with [Hashing passwords](hashing.md).
