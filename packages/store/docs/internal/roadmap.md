---
status: APPROVED
last_updated: 2026-12-08
scope: Where `@codenhub/store` goes after 0.1.0.
---

# Roadmap

## Purpose

What the package intends after its 0.1.0 rebuild into a key-value store. [scope.md](scope.md) holds what 0.1 covers and why.

## Current Focus

- **Publishing 0.1.0.** The rebuilt package is audited and its bundle size is in `size.json`. No separate speed pass: a single-key call adds one JSON check and one queue entry to the backend's own I/O, and `keys()` and `clear()` add a scan of the pending calls, plus, for `keys()`, filtering and sorting what the backend listed. No consumer has reported a slow call.

## Planned

- **Leaving experimental.** Waits on a consumer using the package in production, which proves the driver contract and the API.

## Later / Possible

- **A synchronous store** for synchronous drivers (memory and Web Storage), so a page can read saved settings before its first render. Waits on a consumer that needs it; scope.md decision 2 kept 0.1 asynchronous only.
- **A SQLite driver for Node.js** on `node:sqlite`, for servers that need many keys and several processes on one store.
- **Expiry (TTL).** Waits on a consumer; it changes the stored format on most drivers (scope.md decision 7).
- **Holding a key across browser tabs** for the IndexedDB and Web Storage drivers, through the Web Locks API (`navigator.locks`), as an opt-in driver option, so `update` keeps a change made in every tab instead of only the last write. Waits on a consumer whose users change one record from two tabs. Workers KV cannot get it: KV has no conditional write, so no driver can keep another Worker's write out from between a read and a write, and values that several requests change belong in a Durable Object, which needs nothing more. The file system would need lock files, which a crashed process leaves behind; the SQLite driver above covers several processes instead.
- **Rich values** such as `Blob` on drivers that hold them, as an opt-in (scope.md decision 4).
- **A driver conformance export**, so a custom driver runs the same scenarios as the built-in ones.
- **Reading many keys at once**, such as `getMany(keys)`, with an optional driver method and a fallback to one `get` per key. On IndexedDB each `get` is its own transaction: reading 5,000 small values with `Promise.all` took 300 to 535 ms in Playwright's Chromium and Firefox on Windows, and one `getAll` transaction 21 to 49 ms (2026-12-08). 500 values took 25 to 41 ms with `Promise.all`, which `stores.md` recommends. Waits on a consumer that loads thousands of records at once.

## Not Planned

- **Queries, indexes and transactions across keys.** A database's job. Transactions would also break invariant 1 of [scope.md](scope.md): memory, Web Storage, IndexedDB and Durable Objects could change several keys together, but Workers KV and the file system cannot, so code that works in development on memory would fail in production on KV, the reason decision 8 gives for keys. Lay data out so each change touches one key, as "One record per key" in `stores.md` shows, or use the backend's own transactions directly.
