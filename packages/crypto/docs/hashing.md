---
title: Hashing passwords
description: Making a hash at sign-up, the cost options and OWASP's floor, Unicode normalization, and the password length bound.
---

# Hashing passwords

This page covers the sign-up half of the running example: turning a password into the string you store. It also covers the three cost options, since they decide how expensive every later check is, and the two things done to a password before it is hashed: normalizing it and bounding its length.

## Making a hash

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

const hashed = await passwords.hash(password);
if (!hashed.ok) {
  return { error: "Passwords can be at most 1024 bytes long." }; // password_too_long, the only failure
}
await db.users.insert({ email, passwordHash: hashed.value });
// hashed.value: "$argon2id$v=19$m=19456,t=2,p=1$x8n3…$Yq0E…"
```

Each call draws a fresh 16-byte salt from `crypto.getRandomValues`, derives a 32-byte key, and returns both with the cost in one PHC string, about 100 characters long. Hashing the same password twice gives two different strings, and both check. Store the string as it is: it is plain ASCII, and every part of it is needed to check a password later. Give the column room to spare, such as a `text` column: a hash cut short to fit a narrow one never checks again.

`hash` takes a string. Anything else, such as a `Buffer` or `undefined` from a missing form field, throws a `TypeError`, since that is a bug in the calling code rather than something a user typed. An empty string is a valid password as far as this package is concerned. The package hashes what it is given; rules about what makes a password acceptable, such as a minimum length or a check against breached passwords, are yours to apply before you call `hash`.

Calls can overlap. Each call is independent, and the WebAssembly core runs one derivation at a time and queues the rest, so a burst of sign-ups is slower, never wrong.

## Cost options

Three options set what each new hash costs. They apply only to hashes this hasher makes; checking a stored hash uses the cost written in that hash.

| Option        | Unit   | Default | What raising it does                                                       |
| ------------- | ------ | ------- | -------------------------------------------------------------------------- |
| `memory`      | KiB    | `19456` | Each check fills that much memory, which is what slows guessing on GPUs.   |
| `passes`      | passes | `2`     | Each check goes over the memory that many times: more time, same memory.   |
| `parallelism` | lanes  | `1`     | Splits the memory into lanes. More lanes do not make a hash stronger here. |

The defaults are OWASP's first recommended configuration for Argon2id: 19 MiB, two passes, one lane. Raise them when your servers can afford it; the graphics cards on the other side only get faster.

```ts
const passwords = createPasswordHasher({ memory: 47_104, passes: 1 }); // 46 MiB, one pass
```

### OWASP's floor

A hasher refuses to make hashes weaker than OWASP's recommendations. Its `memory` and `passes` must both meet or exceed at least one of the five configurations OWASP lists as equally strong:

| `memory` (KiB) | `passes` at least |
| -------------- | ----------------- |
| 47104 (46 MiB) | 1                 |
| 19456 (19 MiB) | 2                 |
| 12288 (12 MiB) | 3                 |
| 9216 (9 MiB)   | 4                 |
| 7168 (7 MiB)   | 5                 |

So `{ memory: 12_288, passes: 3 }` is accepted, trading memory for time, and `{ memory: 12_288, passes: 2 }` throws a `TypeError` that lists the configurations. There is no option to go lower, not even a scary-sounding one. If a platform cannot afford the floor, the platform is the problem, as [Runtimes](runtimes.md#cloudflare-workers) discusses for the Workers Free plan.

Each option must be a whole number from 1 up. `memory` must also be at least 8 KiB per lane, which RFC 9106 requires, and every option must fit within the hasher's [limits](limits.md), so the hasher can always check the hashes it makes. Each of these mistakes throws a `TypeError` when the hasher is created, naming the option.

### Lanes

Argon2id can split its memory into lanes that separate threads fill at once. Only Node.js's native implementation can use threads for them. The WebAssembly core fills lanes one after another, so on Bun, Deno, Workers and in browsers, a hash with four lanes takes as long as one with one lane and the same memory. Leave `parallelism` at 1 unless every runtime that checks your hashes is Node.js. A stored hash with any number of lanes up to the [limit](limits.md) still checks everywhere.

### Changing the cost later

Raising the cost does not invalidate a single stored hash. Each hash carries its own cost, so old hashes keep checking, and [`verify`](verifying.md#upgrading-a-weak-hash) reports them as needing a rehash, which you do at the user's next sign-in. No migration script, no maintenance window. Lowering the cost is possible too, down to the floor, but lowering it alone does not make `verify` ask you to downgrade the stronger hashes already stored. A stronger hash that needs a rehash for another reason, such as a salt shorter than 16 bytes, is rewritten at the current, lower cost.

## Normalization

Before hashing, and before checking, every password is normalized to Unicode NFKC. The same visible password can reach your server as different code points, depending on the keyboard, the operating system and the browser, and users have no way of knowing which ones they typed:

- `ä` typed as one code point (U+00E4) or as `a` plus a combining diaeresis (U+0061 U+0308);
- the ligature `ﬁ` (U+FB01) pasted from a document, where the user meant `fi`;
- full-width digits `１２３` from an East Asian input method, where the user meant `123`.

NFKC turns each pair into one spelling, so the user signs in whichever way they typed it. It is part of the stored format: a hash made by this package is of the normalized password, and that can never change. If your app already normalizes passwords to NFKC, nothing changes, since normalizing twice gives the same string. If it normalizes to NFC, or not at all, a password made only of characters NFKC leaves alone, such as plain ASCII, hashes the same either way; [Runtimes](runtimes.md#unicode-versions) covers the rare case where it does not.

## Password length

A password can be at most 1024 bytes long once normalized and encoded as UTF-8. That is 1024 ASCII characters, or 512 characters such as `é` that take two bytes each. Longer passwords make `hash` return a `password_too_long` failure, with the limit in `params.maximum`. That is a long password even by password-manager standards, so a person is very unlikely to hit it, while a client that posts megabytes into a password field is turned away before the server spends any time on it: a string longer than eight times the limit is refused without being normalized at all.

The limit is counted after normalization, so two spellings of one password are counted alike. To allow longer passwords, raise `limits.maxPasswordBytes`, as [Limits](limits.md#the-password-limit) shows.

Next, [Verifying passwords](verifying.md) checks those hashes at sign-in.
