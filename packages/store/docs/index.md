---
title: Overview
description: What StoreSystem is for, a first store, the ideas behind it, requirements, what it does not do, and the reading path.
---

# Keep small data in any key-value backend

`@codenhub/store` (StoreSystem) reads and writes JSON values by key, with the same API in a browser, on a Node.js server, and in a Cloudflare Worker. You pick where the values live, called the **driver**, and the store takes care of what every app otherwise writes by hand around `localStorage.getItem` and its cousins: turning values into text and back, refusing values that would not survive the trip, checking what comes back, keeping two writes to one key from trampling each other, and telling a full disk apart from a bug.

It fits data that is naturally looked up by a name: user settings, unsent drafts, a shopping cart, a cached page, a per-user counter. On a driver that keeps data, such as IndexedDB or the file system, it can also hold everything a small app owns, such as a task manager's tasks or a chat app's messages, kept one record per key; [Keeping an app's data](stores.md#keeping-an-apps-data) shows how. It is not a database, and the end of this page says what to use when you need one.

## Installation

```sh
pnpm add @codenhub/store
```

The package is ESM only and has no runtime dependencies. Everything is imported by name from `@codenhub/store`, except the file system driver, which comes from `@codenhub/store/node` so that browser and Worker bundles never see a Node.js import. The only other export is `@codenhub/store/package.json`, for tools that read the version.

## Quick start

The pages of this documentation follow one app: a small writing app that keeps its users' unsent drafts. Its first version stores them in the browser's IndexedDB:

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";

interface Draft {
  title: string;
  body: string;
}

const drafts = createStore<Draft>({ driver: indexedDbDriver(), prefix: "draft:" });

await drafts.set("42", { title: "Hello", body: "" });

const draft = await drafts.get("42");
```

`draft` is `{ title: "Hello", body: "" }`. Had nothing been stored under `"42"`, it would be `undefined`, not an error: a missing key is an ordinary answer. Creating the store does no I/O; the database opens on the first call.

## The ideas

### A store is a prefix of a driver

A **driver** is the backend: a flat map from text keys to text values, such as one IndexedDB database or one directory of files. A **store** is a typed view of the keys under one **prefix** of a driver. The drafts store above puts `draft:` in front of every key it gives the driver, so it stores `"42"` as `draft:42`, and its `keys()` and `clear()` see only keys that start with `draft:`. Several stores with different prefixes can share one driver without seeing each other's keys:

```ts
const driver = indexedDbDriver();

const drafts = createStore<Draft>({ driver, prefix: "draft:" });
const settings = createStore<{ fontSize: number }>({ driver, prefix: "settings:" });
```

[Using a store](stores.md#keys-and-prefixes) covers prefixes and the rules every key follows.

### Values are JSON, everywhere

Every value is stored as JSON text, on every driver. That is why a draft saved in IndexedDB reads back the same from a file or from Workers KV, and why you can move data from one driver to another by reading from one store and writing to another.

It also means the store accepts only values JSON represents exactly: strings, finite numbers, booleans, `null`, plain objects and arrays of those. A `Date`, a `Map`, a class instance or a `NaN` would come back as something else, so `set` refuses it up front with a `TypeError` naming where it sits in the value. [Values](stores.md#values) lists the rules.

### Reads can be validated

A type argument such as `createStore<Draft>` tells TypeScript what the store holds; it checks nothing at run time. Stored data can be wrong anyway, because storage outlives the code that wrote it: written by an older version of your app, edited by a user in the browser's developer tools, or left by other code under the same key. Give the store a `schema` and every value it reads passes through it:

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";
import * as z from "zod";

const Draft = z.object({ title: z.string(), body: z.string() });

const drafts = createStore({ driver: indexedDbDriver(), prefix: "draft:", schema: Draft });
```

Any Standard Schema works: zod, valibot, ArkType, `@codenhub/validation`, and others. [Schemas](stores.md#validating-with-a-schema) covers what is validated and when.

### Calls on one key run in order

Every method is asynchronous, and calls naming the same key through one driver object run one after another, in the order you made them. `update(key, fn)` builds on that: it reads the value, passes it to your function, and writes the result, with no other call on that key slipping in between. Across driver objects, browser tabs, processes or Cloudflare locations nothing is coordinated, and the last write wins; nobody tells the one that lost. [Ordering and concurrency](stores.md#ordering-and-concurrency) has the details.

### Values can expire

Give a store a `ttl`, or one write its own, and the value reads as absent once its lifetime has passed, on every driver: a session, a one-time code or a cached page ends when it should. Reads never delete; `removeExpired()` does, when your app calls it. [Values that expire](stores.md#values-that-expire) covers fixed and sliding lifetimes.

### Failures say what failed, not what you stored

A mistake in your own code, such as an empty key, a value JSON cannot hold, or an unknown option, throws or rejects with a `TypeError`. Everything that goes wrong outside your code, such as a backend failing, a disk filling up, or stored data that does not parse or validate, rejects with a `StoreError` carrying one of four codes. Neither kind of message contains the key or the value, though a `TypeError` about a value names its path, member names included. A backend failure keeps the backend's own error as `cause`, which may name the key; [Errors](errors.md#logging) says how to log it. [Errors](errors.md) lists every case.

## Requirements

- **Node.js 26 or newer** when running on Node.js. Other runtimes have no version floor of their own beyond what the driver you choose needs.
- **`String.prototype.isWellFormed`**, which the store uses to check keys: Chrome 111, Firefox 119, Safari 16.4 and later, and every Node.js the package supports.
- **ESM-aware package resolution.** The package is ESM only and marked `sideEffects: false`.
- **A backend for your driver**: Web Storage or IndexedDB in a browser, `node:fs` for the file system driver, or a KV namespace binding or Durable Object for the Cloudflare drivers. [Drivers](drivers.md) lists what each needs.

## What it does not do

Knowing where the edges are saves a rewrite later, so here they are:

- **No queries, indexes or transactions across keys.** You read a value by its key, or list the keys. There is no "every draft edited this week", and no way to change two keys so that either both changes happen or neither does. Use IndexedDB directly, SQLite (`node:sqlite`), Cloudflare D1, or a database server when you need them.
- **No change notifications.** A store does not tell you when another tab, process or Worker changed a value. In a browser, listen for the `storage` event yourself, or use a `BroadcastChannel`.
- **No binary values.** Values are JSON text, so a `Blob`, an `ArrayBuffer` or a file has to be encoded, such as to base64, or kept elsewhere, such as in IndexedDB directly or Cloudflare R2.
- **No synchronous reads.** Every method returns a promise, even on a driver whose backend answers at once; a promise is a promise. A value needed before the first render has to be awaited, or read from the backend directly.

## Reading path

1. [Using a store](stores.md): every method, keys and prefixes, which values are accepted, validating with a schema, how calls are ordered, and keeping an app's data in stores. It grows the drafts store into a realistic one.
2. [Drivers](drivers.md): choosing where values live, each driver's options, limits and failure modes, and writing a driver of your own.
3. [Errors](errors.md): `TypeError` versus `StoreError`, every error code with what triggers it and how to fix it, logging, and user-facing messages with `@codenhub/error`.

The [API reference](reference/index.md) lists every export with its signature, generated from the source, for looking things up once you know your way around.
