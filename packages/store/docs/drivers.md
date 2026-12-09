---
title: Drivers
description: Choosing where values live, and each driver's options, defaults, limits, consistency and failure modes, plus writing a driver of your own.
order: 2
---

# Where the values live

A driver is where a store's values actually live. This page helps you pick one, then goes through each driver: its options and defaults, how long it keeps data, how big a value can be, what it costs to list or clear keys, and how it fails. It ends with writing a driver for a backend the package does not cover. The store's API is the same on all of them, so the writing app's drafts store from [Using a store](stores.md) moves between them by changing one line.

## Choosing a driver

| Driver                | Import from            | Runs in                              | Keeps data                                                           | Size limit                                                           | Consistency                                    | Cost of `keys()` and `clear()`                                       |
| --------------------- | ---------------------- | ------------------------------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| `memoryDriver`        | `@codenhub/store`      | Anywhere                             | Until the page or process ends                                       | Available memory                                                     | Immediate, one realm only                      | Scans every key in memory                                            |
| `webStorageDriver`    | `@codenhub/store`      | Browsers                             | `localStorage` until cleared; `sessionStorage` for the tab's session | About 5 MiB per origin, for all keys together                        | Immediate; shared by the origin's tabs         | Reads every key in the storage area                                  |
| `indexedDbDriver`     | `@codenhub/store`      | Browsers                             | Until cleared by the user or the browser                             | The origin's quota, set by the browser, usually far above 5 MiB      | Immediate; shared by the origin's tabs         | One transaction over the prefix's key range                          |
| `fileSystemDriver`    | `@codenhub/store/node` | Node.js, and runtimes with `node:fs` | Files on disk                                                        | The disk; keys limited by file name length                           | Immediate on one machine                       | Reads the directory; `clear()` removes one file per key              |
| `cloudflareKvDriver`  | `@codenhub/store`      | Cloudflare Workers                   | Until deleted, replicated worldwide                                  | 25 MiB per value                                                     | Eventual: 60 seconds or more between locations | One list request per page of keys; `clear()` adds one delete per key |
| `durableObjectDriver` | `@codenhub/store`      | Inside a Cloudflare Durable Object   | Until deleted, in the object's storage                               | 128 KiB per value on KV-backed objects, about 2 MiB on SQLite-backed | Strong, within one object                      | Reads every entry, values included, into memory                      |

A write over a backend's size limit rejects with a `StoreError`: `store.quota_exceeded` when the backend reports it as a full quota, such as a full `localStorage` or a full disk, and `store.write_failed` otherwise, such as a value over Workers KV's or a Durable Object's per-value limit. [Errors](errors.md) covers both.

The short version:

- **In a browser**, use `indexedDbDriver` for anything that grows, such as drafts or a cache, and `webStorageDriver` for a handful of small settings. IndexedDB does not block the page while it works and has far more room.
- **On a Node.js server or a CLI**, use `fileSystemDriver` for data one process owns. Several processes or machines writing the same data need a database instead.
- **In a Cloudflare Worker**, use `cloudflareKvDriver` for data read often and written rarely, such as configuration or cached pages, and `durableObjectDriver` for data that several requests change, such as counters or a user's cart.
- **In tests, and for server-side rendering**, use `memoryDriver`.

Every driver stores the same JSON text, so a value written through one driver reads the same through any other. Reading every key of one store and writing it into another copies a store from one backend to another. With a `schema` on the old store, the copy holds the schema's output, such as defaults filled in, rather than the stored text; give the old store no schema to copy the values exactly. The loop does not carry expiries, which `entries()` does not return: each copied value takes the new store's `ttl` from the moment it is copied, or never expires when the new store has none.

```ts
for (const [key, value] of await oldStore.entries()) {
  await newStore.set(key, value);
}
```

## Memory

`memoryDriver()` keeps values in a `Map` in memory. It takes no options.

```ts
import { createStore, memoryDriver } from "@codenhub/store";

const drafts = createStore<{ title: string; body: string }>({ driver: memoryDriver(), prefix: "draft:" });
```

Each call to `memoryDriver()` makes a new, empty map, and stores sharing one memory driver share its values. Everything is lost when the page is closed or the process ends, which is what you want in a test: each test creates a fresh driver and starts empty.

It also fits server-side rendering, where code that uses a browser driver runs on a server with no browser storage. Pick the driver by where the code runs:

```ts
import { createStore, indexedDbDriver, memoryDriver } from "@codenhub/store";

const driver = typeof indexedDB === "undefined" ? memoryDriver() : indexedDbDriver();
```

A memory driver on a server is shared by every request the process serves. Do not keep one user's data in a module-level memory store on a server unless every key includes something that identifies the user.

The memory driver never fails, beyond running out of memory, at which point the store is the least of your process's problems.

## Web Storage

`webStorageDriver()` stores values in the browser's Web Storage: `localStorage` by default.

| Option    | Default                   | What it does                                       |
| --------- | ------------------------- | -------------------------------------------------- |
| `storage` | `globalThis.localStorage` | The storage area to use, such as `sessionStorage`. |

```ts
import { createStore, webStorageDriver } from "@codenhub/store";

const settings = createStore<{ theme: "light" | "dark" }>({
  driver: webStorageDriver(),
  prefix: "writing-app:settings:",
});
```

`localStorage` keeps data until the user or the browser clears it, and is shared by every tab of your origin. `sessionStorage`, passed as `webStorageDriver({ storage: sessionStorage })`, keeps data only for one tab's session and is not shared between tabs.

Things to know before choosing it:

- **It is small.** Browsers allow about 5 MiB per origin, for all keys and values together, counted for every script on your origin. A write that does not fit rejects with `store.quota_exceeded`.
- **It is shared with every other script on the origin**, including analytics and third-party widgets. Always give the store a `prefix`. A store without one lists every script's keys, and its `clear()` calls `Storage.clear()`, which removes them all.
- **It is synchronous.** The browser reads and writes it on the page's main thread, so a large value makes the page stall while it is written. Use IndexedDB for anything bigger than a few kilobytes.
- **`keys()` and `clear()` read every key in the storage area** to find the ones under the prefix, the other scripts' keys included.
- **Users can edit it.** Anyone can change `localStorage` in the browser's developer tools, and a browser extension can too, so treat what you read as untrusted and give the store a [schema](stores.md#validating-with-a-schema).

The storage area is looked up on every call, not when the driver is created. Where Web Storage is missing or blocked, such as on a server, in a sandboxed iframe, or in a browser set to block site data, creating the driver and the store still works, and every call rejects with `store.read_failed` or `store.write_failed`, whose `cause` is the browser's error, or a `TypeError` saying the runtime has no `localStorage`. On Node.js, `localStorage` exists only when the process starts with `--localstorage-file`; use `fileSystemDriver` there instead.

## IndexedDB

`indexedDbDriver()` stores values in IndexedDB, the browser's large, asynchronous storage.

| Option     | Default            | What it does                                                    |
| ---------- | ------------------ | --------------------------------------------------------------- |
| `database` | `"codenhub-store"` | The name of the IndexedDB database the driver creates and uses. |

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";

const drafts = createStore<{ title: string; body: string }>({
  driver: indexedDbDriver({ database: "writing-app" }),
  prefix: "draft:",
});
```

The driver owns its database: it creates it with two object stores, one holding the text of each key and one the expiry of each key that has one. It opens the database at whatever version it has, so a database another context upgraded still opens, and when an object store is missing, as in a database version 0.1.0 created, it opens the database one version higher to add it. Give it a name no other code on your origin opens, since other code changing that database's structure or writing other kinds of values into it breaks the driver. A value that is not text under one of the store's keys makes `get` reject with `store.read_failed`, whose `cause` is a `TypeError`.

How it behaves:

- **The database opens on the first call** and stays open. Create the driver once and share it between stores, as [Sharing a driver](stores.md#sharing-a-driver) shows, so the app keeps one connection.
- **Another tab can upgrade or delete the database.** The driver then closes its connection, so the other tab is not blocked, and opens a new one on its next call. A failed open is not remembered either: the next call tries again.
- **Other code holding the database open can stall the open that adds an object store.** When an object store is missing and another connection ignores the request to close, every call rejects with `store.read_failed` or `store.write_failed` until that connection closes, instead of waiting for it; once it closes, calls work again.
- **Each call is one transaction**, and a write resolves only once the browser has committed it. A value and its expiry are written in the same transaction, so `keys()` and `removeExpired()` read the expiries alone, never the values. `getMany` and `entries()` read all their values in one transaction too.
- **`clear()` removes the whole prefix in one transaction**, so it removes all of the store's keys or none of them. `keys()` reads only the keys in the prefix's range.
- **A full origin** rejects writes with `store.quota_exceeded`. How much room an origin gets depends on the browser and the free disk space; `navigator.storage.estimate()` tells you.
- **Where IndexedDB is unavailable**, such as on a server, every call rejects with `store.read_failed` or `store.write_failed`.

Browsers may evict an origin's IndexedDB data when the disk runs low, unless the page asked for persistent storage with `navigator.storage.persist()`. Unsaved drafts are exactly the kind of data worth asking for.

## File system

`fileSystemDriver()` keeps each key in its own JSON file in a directory. It is the one driver imported from `@codenhub/store/node`, since it uses `node:fs`, and runs on Node.js and other runtimes with `node:fs`.

| Option      | Default  | What it does                                                                                          |
| ----------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `directory` | required | The directory holding the files. A relative path is resolved against the process's working directory. |

```ts
import { createStore } from "@codenhub/store";
import { fileSystemDriver } from "@codenhub/store/node";

const drafts = createStore<{ title: string; body: string }>({
  driver: fileSystemDriver({ directory: "./data/drafts" }),
  prefix: "draft:",
});
```

The directory is created, with its parents, on the first write. Until then, `get` finds nothing and `keys()` lists nothing. Give each driver a directory of its own: a store with no prefix lists, and clears, every value file in it.

**A crash never leaves half a write.** A write goes to a temporary file in the same directory, is flushed to disk, and is then renamed over the key's file. A crash or a full disk leaves the old value or the new one, never part of either. The directory itself is not flushed, so after a power loss a write that had already resolved can come back as the old value. Temporary files are named `.<random id>.tmp` and are removed when the write ends; one left behind by a crash is ignored by the driver and safe to delete.

**Only one process should write a directory.** Calls on one key through one driver object run in order, but nothing coordinates two driver objects, two processes, or two machines sharing a network drive: each write replaces the file, and the last one wins.

### File names and the key limit

File names encode the key, so that keys differing only in case get files of their own on file systems that ignore case, such as the defaults on macOS and Windows, and so that characters a file system refuses, such as `:` or `/`, can be used in keys:

- Lowercase ASCII letters, digits, `_` and `-` are written as they are, one byte each.
- An uppercase ASCII letter is written as `^` and the lowercase letter, two bytes: `A` becomes `^a`.
- Every other character is written as `%` and two hex digits for each of its UTF-8 bytes: `:` becomes `%3a`, three bytes, `é` becomes `%c3%a9`, six, and most emoji take twelve.
- The name ends in `.json`. A name Windows reserves for a device, such as `con` or `lpt1`, has its first letter encoded too.

The draft with key `"42"` in a store with prefix `draft:` is stored in `draft%3a42.json`. Not pretty, but no file system argues with it.

File systems allow file names of up to 255 bytes, so the encoded full key, prefix included, can take at most 250 bytes before `.json`. That is 250 lowercase letters or digits, 125 uppercase letters, 83 ASCII punctuation characters such as `:`, or 41 accented letters such as `é`, far below the 512-byte key limit of the other drivers. A key over that limit cannot be stored: `set` and `delete` reject with `store.write_failed`, and `get`, `has` and `update` with `store.read_failed`, each with a `RangeError` as its `cause`. Keep keys on this driver short and lowercase, or hash long ones.

`keys()` lists only the files whose names are what the driver writes for some key, and ignores every other file in the directory. `clear()` removes those files all at once and waits for every removal; when one fails, it rejects once all have finished, with the files whose removal succeeded removed.

Failures carry the file system's error as `cause`, such as `EACCES` for a permission problem; its message includes the file's path, which contains the key. A full disk rejects with `store.quota_exceeded`.

## Cloudflare Workers KV

`cloudflareKvDriver()` stores values in a Workers KV namespace, Cloudflare's globally replicated key-value store.

| Option      | Default  | What it does                         |
| ----------- | -------- | ------------------------------------ |
| `namespace` | required | The KV binding, such as `env.PAGES`. |

```ts
import { cloudflareKvDriver, createStore } from "@codenhub/store";

interface Env {
  PAGES: KVNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const pages = createStore<string>({ driver: cloudflareKvDriver({ namespace: env.PAGES }), prefix: "page:" });
    const page = await pages.get(new URL(request.url).pathname);
    return page === undefined ? new Response("Not found", { status: 404 }) : new Response(page);
  },
};
```

The `KVNamespace` type comes from `@cloudflare/workers-types` or `wrangler types`; the package itself depends on no Cloudflare types. It describes the part of a binding it uses as `CloudflareKvNamespace`, with `CloudflareKvListPage` for one page of a listing, which helps when you write a fake namespace for tests. A fake's `get` must also take an array of up to 100 keys and return a `Map` from each to its text or `null`, as KV's bulk read does.

KV is built for data read far more often than it is written, and its limits follow from that:

- **It is eventually consistent.** A write is visible at once in the location that made it, but can take 60 seconds or more to reach other locations, and a read elsewhere returns the old value until then. Listings lag the same way, so `keys()` can miss a key written moments ago, and `clear()` can leave one behind.
- **A key takes about one write per second.** Writing one key faster than that makes KV refuse writes, which reject with `store.write_failed`.
- **`update` cannot protect a value from other Workers.** Calls on one key through one driver object still run in order, but another invocation, in this location or another, can write between `update`'s read and its write, and one of the two changes is lost. Keep values that several requests change in a [Durable Object](#durable-objects).
- **A value is at most 25 MiB.** A larger one rejects with `store.write_failed`.
- **Values that expire are deleted by KV itself**, at the earliest 60 seconds after they were written, since KV takes no shorter lifetime; the store reads them as absent from the moment they expire. Each one's expiry is kept in its key's metadata too, which the listing returns, so `keys()` and `removeExpired()` read no values. KV takes expirations up to early 2038 only; a value that expires later is left for `removeExpired()` to delete.
- **`getMany` and `entries()` read 100 keys per request**, all the requests at once. KV counts each such request as one operation toward the Worker's limit per invocation, so they read far more keys from one invocation than `get` can. `entries()` lists the keys first, so it can miss a key written moments ago as `keys()` can.
- **`keys()` reads every page of the listing**, one request after another; a page holds up to 1,000 keys. **`clear()` lists the keys, then deletes each one** with its own request, all at once, and waits for every request; when one fails, it rejects once all have finished, with the keys of the requests that succeeded deleted. Every request counts toward the limit Cloudflare sets on KV operations per Worker invocation, and toward your bill, so clearing a store of thousands of keys from one request can fail; clear large stores in batches, from a scheduled job.

## Durable Objects

`durableObjectDriver()` stores values in a Cloudflare Durable Object's own storage. Use it inside the Durable Object class, with `this.ctx.storage`.

| Option    | Default  | What it does                                 |
| --------- | -------- | -------------------------------------------- |
| `storage` | required | The Durable Object's storage, `ctx.storage`. |

```ts
import { DurableObject } from "cloudflare:workers";
import { createStore, durableObjectDriver } from "@codenhub/store";

export class DraftEdits extends DurableObject {
  counts = createStore<number>({ driver: durableObjectDriver({ storage: this.ctx.storage }) });

  async recordEdit(draftId: string): Promise<number | undefined> {
    return this.counts.update(draftId, (count = 0) => count + 1);
  }
}
```

A Durable Object is a single instance, and its storage is strongly consistent: every read sees every write before it. Requests addressed to it run one at a time around each storage call, but another request may run while one awaits something outside the storage, such as a `fetch`. Create the store once on the object, as above, so every request shares one driver object and `update` keeps each read and its write together. That makes it the place for values several requests change, such as edit counters, carts or rate limits, where `update` on KV could lose changes.

Things to know:

- **Values have a size limit**: 128 KiB per value on a KV-backed Durable Object, and about 2 MiB on a SQLite-backed one. A larger value rejects with `store.write_failed`.
- **`keys()`, `entries()`, `clear()` and `removeExpired()` read every entry of the store, values included, into memory**, because that is how the storage lists keys. A Durable Object has 128 MB of memory, so keep each store well within it, or split it by prefix.
- **`clear()` deletes 128 keys per storage call**, the most one call takes, runs the calls together, and waits for all of them. When one fails, it rejects once all have finished; the keys of the calls that succeeded are deleted, in no particular order.
- **Keep other code from writing the store's keys.** The driver stores text; a value of any other type under one of its keys, written by other code in the object, makes `get` reject with `store.read_failed`, whose `cause` is a `TypeError`.

The package describes the part of the storage it uses as the `DurableObjectStorageLike` type, which `ctx.storage` fits as it is.

## Writing a driver

When your data lives somewhere the package does not cover, such as SQLite, Redis or a browser extension's storage, write a driver: an object with five methods that move text, and optional ones that make some calls faster. The store does everything else, and everything else is most of the work. It checks keys, adds its prefix, turns values into JSON and back, validates, orders calls on each key, sorts listed keys, and wraps every error your driver throws in a `StoreError`.

The `StoreDriver` type describes the contract:

| Method            | Receives                    | Must                                                                                                                                                                            |
| ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get(key)`        | A full key, prefix included | Return the stored text, or `undefined` when nothing is stored. Never `null`: the store would read it as the JSON value `null`.                                                  |
| `set(key, value)` | A full key and stored text  | Store the text, replacing what was there, and finish only once the backend accepted it.                                                                                         |
| `delete(key)`     | A full key                  | Remove the key. Removing a key that is not there succeeds.                                                                                                                      |
| `keys(prefix)`    | A prefix, possibly empty    | Return every stored key that starts with `prefix`, in any order. An empty prefix means every key.                                                                               |
| `clear(prefix)`   | A prefix, possibly empty    | Remove every key that starts with `prefix`, and finish only once every removal it started has finished, even when one failed. An empty prefix means every key the driver holds. |

Each method may return its result directly or as a promise, so a synchronous backend needs no `async`. The store never passes an empty key, and every key it passes is well-formed Unicode of at most 512 UTF-8 bytes.

The text is JSON, or, for a value that [expires](stores.md#values-that-expire), a header before the JSON. Store it as it is: the store reads the expiry back from it. For a value that expires, `set` also receives the expiry as a third argument, in milliseconds since 1970, which a driver may use or ignore. A backend with its own expiry can pass it on, as the KV driver does.

Without help, `keys()` and `removeExpired()` read every value of the store to find which have expired. A driver that can answer faster implements the optional sixth method, `expiries(prefix)`: it returns a `Map` from each key under `prefix` that has an expiry to that expiry, leaving out keys without one. It must match what is stored, so a driver that keeps expiries apart from the text, as IndexedDB does, writes both together and drops a key's expiry when `set` gets none.

Without help, `getMany` calls `get` once per key, and `entries()` calls `keys` and then `get` for each key. A backend that reads many values in one request can implement either or both of two more optional methods:

| Method            | Receives                 | Must                                                                                                                            |
| ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `getMany(keys)`   | Full keys, at least one  | Return an array as long as `keys`, holding each key's stored text in the same position, or `undefined` where nothing is stored. |
| `entries(prefix)` | A prefix, possibly empty | Return `[key, text]` pairs for every stored key that starts with `prefix`, in any order. An empty prefix means every key.       |

The store still does the rest: it leaves out keys it can't name and values that have expired, decodes and validates each value, and sorts the entries.

A driver throws whatever its backend throws, and never catches an error to hide it: a swallowed error only comes back later, as a mystery. The store turns the error into a `StoreError` with the backend's error as `cause`, using `store.read_failed` for `get`, `keys`, `expiries`, `getMany` and `entries`, `store.write_failed` for `set`, `delete` and `clear`, and, for those three only, `store.quota_exceeded` for any error named `QuotaExceededError` or `NS_ERROR_DOM_QUOTA_REACHED` or with the code `ENOSPC` or `EDQUOT`. Throw an error your backend can be recognized by, and the store reports a full backend correctly.

Here is a driver over SQLite, using Node.js's built-in `node:sqlite`:

```ts
import { DatabaseSync } from "node:sqlite";

import type { StoreDriver } from "@codenhub/store";

export function sqliteDriver(path: string): StoreDriver {
  const database = new DatabaseSync(path);
  database.exec("CREATE TABLE IF NOT EXISTS entries (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT");

  const select = database.prepare("SELECT value FROM entries WHERE key = ?");
  const upsert = database.prepare("INSERT INTO entries (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const remove = database.prepare("DELETE FROM entries WHERE key = ?");
  const listAll = database.prepare("SELECT key FROM entries");

  const keys = (prefix: string): string[] =>
    listAll
      .all()
      .map((row) => row.key as string)
      .filter((key) => key.startsWith(prefix));

  return {
    get: (key) => select.get(key)?.value as string | undefined,
    set: (key, value) => {
      upsert.run(key, value);
    },
    delete: (key) => {
      remove.run(key);
    },
    keys,
    clear: (prefix) => {
      for (const key of keys(prefix)) {
        remove.run(key);
      }
    },
  };
}
```

The prefix is matched in JavaScript with `startsWith`, which compares exactly; SQL's `LIKE` would treat `%` and `_` in a prefix as wildcards. A driver with many keys would match the prefix in the query instead, as a key range.

Create a custom driver once and share it, like the built-in ones, so calls on each key stay ordered.

## Next

Every driver fails in its own way, and the store sorts all of those failures into a few codes. [Errors](errors.md) lists them, with what triggers each, how to fix it, what is safe to log, and how to show a person a useful message.
