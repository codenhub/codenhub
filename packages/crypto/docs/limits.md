---
title: Limits
description: The upper bounds checked before any work, their defaults, the fixed salt and key bounds, and raising them together with the cost.
---

# Limits

This page covers the bounds a hasher checks before it does any work. They matter because the cost of a check is written in the stored hash, and a stored hash comes from your database, which is not as trustworthy as it feels. Anyone who can write one row, through an injection bug, a compromised admin tool, or a backup restored from somewhere odd, could set `m=4194304` and make the next sign-in for that user allocate 4 GiB. The limits refuse such a hash before allocating anything.

## The defaults

| Limit              | Default | Bounds                                         |
| ------------------ | ------- | ---------------------------------------------- |
| `maxMemory`        | `65536` | a stored hash's `m`, in KiB: 64 MiB            |
| `maxPasses`        | `10`    | a stored hash's `t`                            |
| `maxParallelism`   | `16`    | a stored hash's `p`                            |
| `maxPasswordBytes` | `1024`  | a password, in UTF-8 bytes after normalization |

The memory default leaves room above every OWASP configuration, the largest of which is 46 MiB, and stays well inside Cloudflare Workers' 128 MB per isolate. A stored hash over a limit gives a `hash_over_limit` failure that names the setting and the limit, such as `params: { check: "memory", maximum: 65536 }`.

Two more bounds are fixed, because no option needs to move them:

- The salt must be 8 to 64 bytes. RFC 9106 sets the 8; 64 is far above the 16 this package writes. A shorter salt is `malformed_hash`, a longer one `hash_over_limit`.
- The key must be 16 to 64 bytes. A key shorter than 16 bytes is refused as `unsupported_hash`, since it is too short to be safe; one longer than 64 as `hash_over_limit`.

And a stored hash longer than 256 characters is refused as `malformed_hash` before it is parsed at all, since no hash within the bounds above is that long.

## Raising the limits

Pass `limits` with only the bounds you want to change; the others keep their defaults:

```ts
const passwords = createPasswordHasher({
  memory: 131_072, // 128 MiB per hash
  limits: { maxMemory: 131_072 },
});
```

A hasher's own cost must fit within its limits, or it could not check the hashes it makes. `createPasswordHasher({ memory: 131_072 })` alone throws a `TypeError` saying `memory` is above `limits.maxMemory`. That keeps the limits and the cost from drifting apart: raising the cost means raising the limit in the same place, in the same commit.

Lowering a limit is allowed too, down to the hasher's own cost. Stored hashes above the new limit then fail with `hash_over_limit`, so lower a limit only after rehashing every stored hash above it.

Every hasher that checks your hashes needs limits at least as high as the cost of every hasher that writes them. If a Node.js server writes 128 MiB hashes and a Worker checks them, the Worker refuses them unless its `maxMemory` is raised too, and on Workers it cannot be raised that far, as [Runtimes](runtimes.md#cloudflare-workers) explains. Give every hasher in an app the same options and this takes care of itself; a shared module that exports one `createPasswordHasher(...)` call is the easy way.

Outside Node.js, the WebAssembly core needs less than 2 GiB of memory (`2_097_152` KiB) per hash whatever the limit says: `hash` and `verify` reject with an `Error` for such a cost, rather than return a result.

## The password limit

`maxPasswordBytes` bounds the password, counted in UTF-8 bytes after NFKC normalization. Over it, `hash` returns `password_too_long` and `verify` answers `isMatch: false`, both without deriving anything.

```ts
const passwords = createPasswordHasher({ limits: { maxPasswordBytes: 4096 } });
```

Raise it if your users manage passwords with something that makes very long ones. Lowering it below the length of a password someone already set locks that person out, since `verify` then answers `isMatch: false` for their correct password.

Next, [Issues](errors.md) lists every failure these checks produce.
