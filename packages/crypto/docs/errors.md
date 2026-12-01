---
title: Issues
description: The failed result, every issue code with its message and params, and which mistakes throw a TypeError instead.
---

# Issues

This page lists every way a call can fail, so you can decide what to do with each. Failures caused by input, a password or a stored hash, come back as a failed result. Mistakes in your own code, such as an invalid option, throw a `TypeError`.

## The failed result

```ts
{
  ok: false,
  error: {
    issues: [{ code: "hash_over_limit", message: "The stored hash's memory is above the limit of 65536.", params: { check: "memory", maximum: 65536 } }],
  },
}
```

`issues` always holds exactly one issue. Each issue has:

- `code`: a stable string to branch on. A new code may be added in a minor release, so give a `switch` over it a default branch.
- `message`: an English sentence for logs. It may be reworded in any release; never parse it.
- `params`: the details of the code, listed below. Every `params` value comes from the package's own vocabulary or limits, never from the input.

The result, the `error` and each issue are frozen. No issue ever holds the password, the salt or the key, so a failed result is safe to log or to send to an error tracker.

## Codes

### `password_too_long`

From `hash`. The password is longer than `limits.maxPasswordBytes` UTF-8 bytes after normalization.

- `params`: `{ maximum }`, the limit.
- Handle it: tell the user the password is too long. `verify` never returns it; it answers `isMatch: false` for such a password instead.

### `malformed_hash`

From `verify`. The stored value is not a well-formed Argon2id PHC string. `params.check` names the first check that failed:

| `check`      | What was wrong                                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | It is not a string, such as `null` from an empty column.                                                                                                                                |
| `length`     | It is longer than 256 characters.                                                                                                                                                       |
| `format`     | It does not have the five `$`-separated fields, such as an empty string or a truncated hash.                                                                                            |
| `algorithm`  | The algorithm field is not a PHC algorithm name.                                                                                                                                        |
| `version`    | The version field is not `v=` and a number.                                                                                                                                             |
| `parameters` | The cost is not exactly `m=<n>,t=<n>,p=<n>`, in that order, with whole numbers and no leading zeros, or a number is out of RFC 9106's range, such as `t=0` or less than 8 KiB per lane. |
| `salt`       | The salt is not canonical base64 without padding, or is shorter than 8 bytes.                                                                                                           |
| `hash`       | The key is not canonical base64 without padding, or is empty.                                                                                                                           |

Canonical means standard base64 (`+` and `/`, not the URL-safe `-` and `_`), no `=` padding, no whitespace, and no stray bits in the last character. The reference implementation, and this package on every runtime, write exactly that.

- `params`: `{ check }`.
- Handle it: the row is corrupt or was written by something else. Log the issue, which holds no input, and send the user through a password reset.

### `unsupported_hash`

From `verify`. The stored value is a well-formed PHC string, but not one this package checks. `params.check` says why:

| `check`     | What it is                                                                      |
| ----------- | ------------------------------------------------------------------------------- |
| `algorithm` | Another algorithm, such as bcrypt (`$2b$`), scrypt, PBKDF2, Argon2i or Argon2d. |
| `version`   | Argon2id version 16 (`v=16`), or a hash with no version field, which means 16.  |
| `hash`      | An Argon2id key shorter than 16 bytes.                                          |

- `params`: `{ check }`.
- Handle it: these are hashes from another system. If you are migrating, check them with the library that wrote them, then hash the password with this package at that sign-in.

### `hash_over_limit`

From `verify`. The stored hash is well formed, but one of its settings is above a [limit](limits.md), so checking it could cost more than you allow.

| `check`       | Limit                   |
| ------------- | ----------------------- |
| `memory`      | `limits.maxMemory`      |
| `passes`      | `limits.maxPasses`      |
| `parallelism` | `limits.maxParallelism` |
| `salt`        | 64 bytes, fixed         |
| `hash`        | 64 bytes, fixed         |

- `params`: `{ check, maximum }`.
- Handle it: if another hasher of yours wrote it with a higher cost, raise this hasher's limits to match. Otherwise treat it like `malformed_hash`: the row was tampered with.

## What throws

A `TypeError` means the calling code is wrong, so it throws as early as possible.

`createPasswordHasher` throws when:

- an option is unknown, such as `memoryKib`, or `options` or `options.limits` is not an object;
- an option or limit is not a whole number from 1 up, or is above RFC 9106's maximum;
- `memory` and `passes` meet none of OWASP's configurations ([Hashing passwords](hashing.md#owasps-floor));
- `memory` is below 8 KiB per lane;
- `memory`, `passes` or `parallelism` is above its limit.

`hash` and `verify` throw when the password is not a string.

Nothing throws for what a stored hash says. Two more failures come from the platform rather than from any input, and reject the call with the platform's or the core's `Error` instead of returning a result:

- The platform refuses WebAssembly, such as a browser page whose Content Security Policy forbids it. The next call tries again. [Runtimes](runtimes.md#browsers) says what to allow.
- The runtime cannot give the hash the memory it needs, such as a Worker isolate near its 128 MB or a cost of 2 GiB or more on the WebAssembly core ([Limits](limits.md#raising-the-limits)).

Next, [Runtimes](runtimes.md) covers what runs where.
