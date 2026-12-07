# @codenhub/store

StoreSystem gives you one small key-value API, `get`, `set`, `has`, `delete`, `update`, `keys` and `clear`, over memory, `localStorage` and `sessionStorage`, IndexedDB, the file system, Cloudflare Workers KV and Durable Objects. Swap the driver and the rest of your code stays the same:

- **Values are JSON, checked when you write them.** A `Date`, a `Map` or a `NaN` is refused with a `TypeError` that names where it sits, instead of coming back as something else. Every driver stores the same JSON text, so data moves between drivers unchanged.
- **Reads can be validated.** Give the store a Standard Schema, from zod, valibot or `@codenhub/validation`, and every value it reads is checked and typed before you see it.
- **Calls on one key run in order.** Through one driver object, an `update` never loses a change made by another call on the same key.
- **Failures are typed and quiet about your data.** A failing backend rejects with a `StoreError` whose `code` you can branch on, and whose message never contains the key or the value.

It has no runtime dependencies.

> **Experimental:** version 0.1 is a rewrite, and no application has run on it in production yet. The store methods, the driver options and the `StoreDriver` contract for custom drivers may still change in a minor release; the [changelog](docs/changelog/index.md) lists each change with its migration.

## Installation

```sh
pnpm add @codenhub/store
```

## Usage

A store reads and writes the keys under one prefix of a driver. Here, a writing app keeps its drafts in IndexedDB:

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";

interface Draft {
  title: string;
  body: string;
}

const drafts = createStore<Draft>({ driver: indexedDbDriver(), prefix: "draft:" });

await drafts.set("42", { title: "Hello", body: "" });

const draft = await drafts.get("42"); // { title: "Hello", body: "" }, or undefined when nothing is stored

await drafts.update("42", (current) => current && { ...current, body: "Once upon a time" });

await drafts.keys(); // ["42"], without the prefix
```

Every method returns a promise. A mistake in your code, such as an empty key or a value JSON cannot hold, rejects with a `TypeError`; a failing backend, or a stored value that is not JSON or fails the schema, rejects with a `StoreError`. Neither message contains the key or the value. A type argument such as `<Draft>` is a promise you make, not a check: pass a `schema` when the stored data could be wrong, such as anything a user can edit in `localStorage`.

## Documentation

- [Documentation overview](docs/index.md)
- [Using a store](docs/stores.md)
- [Drivers](docs/drivers.md)
- [Errors](docs/errors.md)
- [API reference](docs/reference/index.md)
- [Changelog](docs/changelog/index.md)

## Requirements

- Node.js 26 or newer, when running on Node.js. Browsers need `String.prototype.isWellFormed`: Chrome 111, Firefox 119 or Safari 16.4 and later.
- ESM-aware package resolution. The package is ESM only and marked `sideEffects: false`.
- The file system driver is imported from `@codenhub/store/node` and needs `node:fs`. Every other driver comes from `@codenhub/store`, which imports no Node.js module.

## Notes

- **A key-value store, not a database.** There are no queries, indexes, or transactions across keys, and no expiry. Use IndexedDB directly, SQLite, D1, or a database server when you need them.
- **Last write wins across processes.** Ordering holds for calls through one driver object. Two tabs, two processes on one directory, or two Workers writing one KV key can overwrite each other; [Using a store](docs/stores.md#ordering-and-concurrency) explains.
- **Stores do not notify each other.** A change made in one tab is not announced to another.
- **Values are JSON text only.** There is no binary or `Blob` support, and every call is asynchronous.
- **Keep secrets out of browser storage.** Any script running on your origin can read `localStorage` and IndexedDB, so do not store unencrypted tokens, passwords or personal data there.

## License

Licensed under [Apache-2.0](LICENSE).
