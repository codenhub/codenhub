---
status: APPROVED
last_updated: 2026-12-07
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
- **Rich values** such as `Blob` on drivers that hold them, as an opt-in (scope.md decision 4).
- **A driver conformance export**, so a custom driver runs the same scenarios as the built-in ones.

## Not Planned

- **Queries, indexes and transactions across keys.** A database's job.
