---
status: APPROVED
last_updated: 2026-12-08
scope: What `@codenhub/store` 0.1 covers, the invariants it keeps, and the decisions taken when it became a key-value store, for whoever changes it next.
---

# `@codenhub/store`: package scope

> **How to read this document.** Section 3 lists the **invariants**, which hold unless there is a strong, explained reason to break them. Section 4 records the decisions the maintainer approved on 2026-12-07, when the package was rebuilt from a record store into a key-value store, with the alternatives each one rejected. [architecture.md](architecture.md) says how the code keeps them. Reversing a decision follows "Recording decisions" in `docs/guidelines/documentation.md`.

## 1. Context

Up to 0.0.2 the package held one typed object per storage key, read and written as a whole, with a synchronous and an asynchronous variant, field operations (`patch`, `getItem`, `setItem`, `removeItem`), and failures that fell back to the initial state and went to an `onError` callback. An audit before 0.1.0 found that this model hid failures from the caller (`patch` returned the new record when the write failed), let a passing fault replace a record (any `SyntaxError` from a driver counted as corrupt data, so a JSON file with a byte-order mark was overwritten on the next `patch`), turned an array record into an object, and stored a different record per driver for `setItem(key, undefined)`. It also served one case only: a settings object. Applications that keep drafts, caches, sessions or per-user state across browsers, Node.js and Workers had no first-party store for them, and nothing in the workspace offered IndexedDB.

## 2. Scope

### In scope (0.1)

- `createStore({ driver, prefix, schema })`: asynchronous `get`, `set`, `has`, `delete`, `update`, `keys` and `clear` over the keys under one prefix.
- JSON values, checked when written, stored as JSON text on every driver.
- Validation on read through any Standard Schema.
- Calls on one key, through stores sharing one driver object, run in call order.
- Drivers: memory, Web Storage, IndexedDB, Cloudflare KV and Durable Objects from the main entry; the file system from `@codenhub/store/node`. A driver is a small public interface, so applications can write their own.
- `StoreError` with four `store.*` codes, and the `storeErrors` dictionary of user-facing messages.

### Out of scope (0.1)

- A synchronous store (roadmap, Later / Possible).
- Expiry (TTL) (decision 7).
- Values JSON cannot hold, such as `Date` or `Blob` (decision 4).
- Queries, indexes, and transactions across keys: a database's job.
- Change notifications between tabs, processes or stores.
- A SQLite driver for Node.js (roadmap, Later / Possible).

## 3. Invariants

1. **A key and a value that work on one driver work on every driver, and read back unchanged.** Keys follow the strictest backend (decision 8), with one exception: the file system driver's file names hold fewer bytes than the 512-byte key limit, so it refuses long keys the others take, values are JSON text everywhere (decision 4), and the driver scenarios in `tests/scenarios.ts` run on every driver in every runtime.
2. **A failure reaches the caller.** Every call rejects when its work did not happen; nothing falls back silently, and no failed read leads to a write (decision 3).
3. **Errors carry no stored data and no keys.** Messages name the check that failed; stored text and schema issues never become a `cause` (`tests/integration/leaks.test.ts`). A backend's own error is the `cause` of a backend failure, and may name the key, which the public docs say.
4. **No runtime dependencies, and nothing a consumer does not import.** Each driver is its own module, the main entry imports no runtime module, and `sideEffects` is `false`, so a bundle holds only the drivers it uses.
5. **Programmer errors throw `TypeError`**, synchronously from a factory and as a rejection from a store method, naming the option or rule, never the value.

## 4. Decisions

1. **A key-value store replaces the record store.** The package becomes a general asynchronous key-value store over interchangeable drivers; `patch`, the field operations, filling missing fields from the initial state, and falling back to it are removed. The settings case is two lines on the new API (`{ ...defaults, ...(await store.get("prefs")) }` and `update`). This reverses the decision that rejected "a general key-value wrapper, because it overlaps unstorage and Keyv", and with it "a key-value core plus typed layer". That decision did not weigh that neither library validates what it reads or gives one failure contract across IndexedDB, Web Storage, the file system and Workers bindings, nor the defects listed in section 1, each of which came from the record model's fallbacks. Rejected: keeping a `createRecord()` helper on top, because it keeps the fallback rules that produced those defects, for a case the core covers in two lines.
2. **Asynchronous only.** IndexedDB, KV, Durable Objects and the file system are asynchronous, so one asynchronous API covers every driver. Cost accepted: a page cannot read Web Storage synchronously before its first render; `@codenhub/app-shell` and `@codenhub/i18n` read it themselves. Rejected for 0.1: a synchronous variant for synchronous drivers, which doubles the API; it stays possible (roadmap).
3. **Failures reject with `StoreError`; misuse throws `TypeError`.** Codes: `store.read_failed`, `store.write_failed`, `store.quota_exceeded`, `store.invalid_value`. A full backend gets its own code because an application tells the user something different ("free up space"). Rejected: result objects like `@codenhub/jwt`'s, because a storage failure is exceptional rather than an expected outcome of hostile input, every `get` would need a check, and other key-value libraries reject; and the old fallback with `onError`, which hid write failures from the caller.
   - Stored text that does not parse, and a value the schema rejects, are both `store.invalid_value`, with no `cause`: the parser's message and schema issues can quote the stored data. This replaces deciding "corrupt" by a driver throwing `SyntaxError`, which misclassified backend faults.
   - A failed read in `update` calls no updater and writes nothing, as the record store's "read failure skips a read-modify-write write" decision required.
4. **JSON values only, checked at `set` and `update`.** A `Date`, `Map`, class instance, `bigint`, non-finite number, function, or `undefined` in an array throws `TypeError` naming its path, on every driver; object members that are `undefined` are dropped, as `JSON.stringify` does. Rejected: anything the driver can hold, because memory and IndexedDB would keep a `Date` that Web Storage turns into a string, so the type read back would depend on the driver. Rich values such as `Blob` in IndexedDB can come later as an opt-in without breaking anything.
5. **Validation through Standard Schema, on read only.** The `schema` option takes any Standard Schema; `get` and `update` return its output, and `has` does not validate. Writes are not validated: the value is the application's own and its type is checked by TypeScript, and a schema whose output differs from its input could not take its own output back. Rejected: the old `validate` type guard, because Standard Schema covers `@codenhub/validation`, zod and valibot with no dependency (the interface types are copied, as `@codenhub/jwt` does).
6. **One main entry, and `./node` for the file system.** Only the file system driver imports a runtime module (`node:fs`), so it alone has a subpath; the Cloudflare drivers take their bindings as arguments and live in the main entry, and `./cf` is removed. This reverses "Keep the `./cf` entrypoint", which rejected a rename because it broke consumer imports; 0.1.0 breaks every import, so keeping the subpath no longer saves anyone a change.
7. **No expiry in 0.1.** Expiry would change the stored format on every driver but KV, and no consumer needs it yet.
8. **Keys follow the strictest backend.** A full key (prefix and key) is a non-empty, well-formed string of at most 512 UTF-8 bytes, and not `.` or `..`, which is what Cloudflare KV accepts. The file system driver holds shorter keys, since a file name holds 255 bytes, and refuses a longer one as a backend failure (`store.read_failed` or `store.write_failed`). Rejected: per-driver key rules checked by the store, because a key that works in development on memory would then fail in production on KV.
9. **Calls on one key run in order per driver object.** The queue is keyed by the driver object, so every store sharing it, with any prefix, waits for the others; `keys()` and `clear()` take their place in that order for every key under their prefix, waiting for earlier calls on those keys and making later ones wait. Rejected: a queue per store, which let two stores on one key lose updates; and coordination across driver objects or processes, which needs the backend's own transactions. Browser tabs are the exception that stays open: the Web Locks API can hold a key across every tab of an origin (roadmap, Later / Possible). Workers KV never gets it, since KV has no conditional write that a driver could build on.
10. **A driver moves text.** `StoreDriver` has `get`, `set`, `delete`, `keys(prefix)` and `clear(prefix)`, and any of them may answer synchronously. The store owns encoding, parsing, validation, ordering and error wrapping, so a driver is small and a custom one cannot get them wrong.
11. **Node.js 26 or newer.** The package's floor moves to the pinned major at this breaking release, as `docs/specs/packages-lifecycle.md` asks.
12. **The package stays experimental for 0.1.0.** No translations until it leaves experimental; the README notice names what is unproven.
