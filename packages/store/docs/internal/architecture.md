---
status: IMPLEMENTED
last_updated: 2026-12-08
scope: How `@codenhub/store` is built and why, for whoever changes it next.
---

# StoreSystem architecture

[scope.md](scope.md) holds what the package promises and the decisions behind it; this page says where each promise is kept.

## Module layout

| Module                        | Holds                                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`, `src/node.ts` | The two entries. Named exports only; `node.ts` holds the one driver that imports `node:*`.                     |
| `src/store.ts`                | `createStore`: option checks, the ten methods, decoding, schema calls, and wrapping driver failures.           |
| `src/expiry.ts`               | The expiry header of stored text, and the `ttl` check.                                                         |
| `src/types.ts`                | `StoreDriver`, `Store`, the options, `JsonValue`.                                                              |
| `src/errors.ts`               | `StoreError`, the codes, and `storeErrors`.                                                                    |
| `src/json.ts`                 | `encodeJson`: the JSON check and encoding of a value.                                                          |
| `src/keys.ts`                 | Key and prefix checks.                                                                                         |
| `src/queue.ts`                | Ordering calls per driver object and key.                                                                      |
| `src/options.ts`              | Rejecting unknown options.                                                                                     |
| `src/limits.ts`               | `MAX_KEY_BYTES` and `MAX_VALUE_DEPTH`, each with why it has its value.                                         |
| `src/standard-schema.ts`      | The Standard Schema v1 types, copied so the package has no dependency.                                         |
| `src/drivers/*.ts`            | One driver per file, each importing only `options.ts` and types, so a bundle carries only the drivers it uses. |

`tsdown.config.ts` builds with `unbundle`, one output file per module, which keeps that last property in `dist/`.

## A call, end to end

1. The method checks the key (`fullKey`) and, for `set`, encodes the value (`encodeJson`) and fixes its expiry (`Date.now()` plus `ttl`) before anything waits, so a value changed after the call is stored as it was, and misuse rejects at once.
2. `onKey` chains the work after the last pending call on that full key for that driver object, and after any pending `keys()` or `clear()` whose prefix covers the key; `onPrefix` places `keys()`, `entries()`, `clear()` and `removeExpired()` in the same order for every key under their prefix, and `onKeys` places `getMany` after the pending calls on each key it names. With nothing pending it starts the work at once, so a lone call costs no extra turn of the event loop.
3. The driver call runs inside `drive`, which turns anything it throws into a `StoreError`: for a write (`set`, `delete`, `clear`), `store.quota_exceeded` when the error is a quota error by name (`QuotaExceededError`, Firefox's `NS_ERROR_DOM_QUOTA_REACHED`) or code (`ENOSPC`, `EDQUOT`), otherwise the method's code. The name is compared rather than `instanceof DOMException`, since the error may come from another realm.
4. `getStored` splits off the expiry header (`splitExpiry`) and treats an expired value as missing; `decode` parses the JSON and runs the schema. Neither failure keeps a `cause`, since both messages can quote stored data.

`keys()` and `removeExpired()` find expired keys inside `onPrefix` through `expiredKeys`: from `driver.expiries(prefix)` when the driver has it, otherwise by reading every listed value's header. `removeExpired()` then deletes them with `settleAll`, so a failure rejects only once every deletion has finished.

`getMany` reads through `getTexts`, which calls `driver.getMany` when present and checks the length, or `get` per key. `entries()` takes `driver.entries(prefix)` when present, otherwise `listOwn` then `getTexts`; either way it drops keys the store cannot name (`owns`) and expired values, decodes the rest, and sorts by key. Bulk reads decode with `decodeText` and `parse`, which return `{ value }` or `{ invalid: reason }` instead of throwing, so `skipInvalid` can collect the reasons; `valueOf` throws `store.invalid_value` for the default, and `decode`, which `get` and `update` use, is `parse` followed by `valueOf`.

## Drivers

- **Memory**: a `Map` of text. Text makes every read a fresh copy without `structuredClone`.
- **Web Storage**: reads the storage area on every call, so a blocked storage fails each call (as `read_failed` or `write_failed`) instead of creating the driver; `keys` walks `key(i)`, and a prefixed `clear` lists before removing because removing shifts the indexes. Its `storage` option is typed as the six members the driver uses rather than as the DOM's `Storage`, as the Cloudflare drivers type their bindings, so the published declarations check in a project with neither the DOM library nor Node.js types, such as a Worker with `skipLibCheck` off; `tests/integration/declarations.test.ts` compiles them that way. Rejected: leaving `Storage` and telling such projects to add the DOM library, which declares browser globals a Worker does not have.
- **IndexedDB**: one database per driver, two object stores with out-of-line string keys: `entries` for text, and `expiries` for the expiry of each key that has one, written in the same transaction as its text, so `expiries()` reads one key range. The database opens without a version, so one another context upgraded still opens; when either store is missing, as in a database 0.1.0 created, the driver reopens it one version higher to create it. The connection opens lazily and is cached; a failed open is dropped so the next call retries, an open stalled by another connection that will not close rejects every call until it ends (opens of one database run in order, so a new one would wait too), and a `versionchange` or `close` closes and forgets it so another tab's upgrade or delete is not blocked. Each call is one transaction, `getMany` and `entries` included, and resolves on `complete`, so a write is reported only once committed. Prefix listing and clearing use a key range from the prefix to the prefix with its last code unit raised by one (`prefixRange`).
- **Cloudflare KV**: follows list cursors page by page; `clear` deletes each listed key. A value that expires is put with `expiration` (rounded up to the second, at least 60 seconds ahead, left out past 2,147,483,647, the most KV takes) and `metadata: { expiresAt }`, which the listing returns for `expiries()`. `getMany` sends a bulk `get` per 100 keys, together; `entries` lists, then calls it.
- **Durable Objects**: `list({ prefix })` returns values too, which is why the docs bound a store's size, which `expiries()` reads the headers from, and which `entries()` returns as it is; `clear` deletes in batches of 128, the most one call takes.
- **File system**: one file per key, named by `fileName`: `[a-z0-9_-]` as is, an uppercase letter as `^` and the lowercase letter, so case-insensitive file systems keep keys apart, and anything else as `%` and lowercase hex per UTF-8 byte; Windows device names get their first letter escaped. `keyOf` accepts only the one name `fileName` writes for a key, so stray files are not listed. A write goes to `.<uuid>.tmp` in the same directory (short, so any key's name fits, and not a value file, so it is never listed), flushed with `flush: true`, then renamed over the target. On Windows that rename is retried for under a second when another rename or a reader holds the target (`EPERM`, `EACCES`, `EBUSY`).

## Tests

- `src/**/*.test.ts`: unit tests on the source under Node.js.
- `tests/scenarios.ts`: the driver contract. `tests/integration/node.test.ts` runs it on the source for memory and the file system; `tests/integration/workerd.test.ts` on the built package in Miniflare for memory, KV and Durable Objects; `tests/browser/` on the built package in Chromium, Firefox and WebKit for memory, both Web Storage areas and IndexedDB, plus a real quota failure.
- `tests/integration/leaks.test.ts` and `unknown-options.test.ts` keep invariants 3 and 5.

## Error model

`TypeError` for the caller's mistakes, `StoreError` for what the backend or its data did; one category is never both. Messages are fixed text per code, never built from a key or value.
