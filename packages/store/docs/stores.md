---
title: Using a store
description: Creating a store, every method, keys and prefixes, the JSON rules for values, validating with a schema, and how calls on a key are ordered.
order: 1
---

# Using a store

This page covers everything you do with a store once you have one: creating it, each of its seven methods, the rules keys and values follow, validating what you read, and what happens when several calls touch one key at once. It keeps building the drafts store of the writing app from the [overview](index.md), so by the end it validates its data and saves edits without losing any.

## Creating a store

`createStore` takes an options object with three members:

| Option   | Default  | What it does                                                                                                                |
| -------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `driver` | required | Where values live, such as `indexedDbDriver()`. [Drivers](drivers.md) lists them all.                                       |
| `prefix` | `""`     | Text put before every key the store gives the driver. `keys()` and `clear()` cover only keys that start with it.            |
| `schema` | none     | A Standard Schema every value read is validated with. Without one, values are typed by the type argument and trusted as is. |

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";

interface Draft {
  title: string;
  body: string;
}

const drafts = createStore<Draft>({ driver: indexedDbDriver(), prefix: "draft:" });
```

Creating a store does no I/O, so it is safe at module load, even on a server where the backend is missing: a browser-only driver fails on its first call, not when the store is created.

`createStore` checks its options and throws a `TypeError` right away when one is wrong, so a misconfiguration fails at startup instead of on some unlucky save:

- **An unknown option.** `createStore({ driver, prefx: "draft:" })` throws, naming `options.prefx`, instead of quietly creating a store with no prefix.
- **A driver without one of its methods.** The driver must have `get`, `set`, `delete`, `keys` and `clear`; the message names the one that is missing.
- **A prefix that is not a string, holds a lone surrogate, or is 512 UTF-8 bytes or longer.** Prefixes follow the same Unicode rule as keys, described under [Keys and prefixes](#keys-and-prefixes), and must leave room for a key under the 512-byte limit, since a store with no room would refuse every call.
- **A schema that is not a Standard Schema**, meaning an object without a `~standard.validate` function.

The store it returns is frozen, and holds no state of its own beyond its options: every call goes to the driver, nothing is cached.

## The methods

Every method returns a promise. Every key is a string, described under [Keys and prefixes](#keys-and-prefixes).

### `get(key)`

Reads the value stored under `key`, or `undefined` when nothing is stored there.

```ts
const draft = await drafts.get("42"); // Draft | undefined
```

### `set(key, value)`

Stores `value` under `key`, replacing whatever was there. The value is checked and turned into JSON text when you call `set`, before anything is written, so changing the object afterwards changes nothing stored:

```ts
const draft = { title: "Hello", body: "" };
const saving = drafts.set("42", draft);
draft.title = "Changed my mind"; // too late: "Hello" is what gets stored
await saving;
```

`set` does not run the schema; it only checks that the value is JSON, as [Values](#values) describes. Storing `undefined` is refused too: call `delete` to remove a key.

### `has(key)`

Resolves to `true` when anything is stored under `key`. It does not parse or validate the stored text, so it is `true` for a value that `get` would reject as invalid. Use it to tell "never saved" from "saved", and `get` to read the value.

### `delete(key)`

Removes `key`. Removing a key that is not there succeeds, so you never need to check first.

### `update(key, updater)`

Reads the value under `key`, passes it to `updater`, and stores what `updater` returns, with no other call on that key, through the same driver object, in between. It resolves to what `updater` returned.

```ts
await drafts.update("42", (current) => {
  if (current === undefined) {
    return { title: "Untitled", body: "Once upon a time" };
  }
  return { ...current, body: current.body + " Once upon a time" };
});
```

What `updater` returns decides what happens:

- **A value** is stored, after the same JSON check as `set`.
- **`undefined`** removes the key. `(current) => current && { ...current, title: "Hello" }` therefore changes a draft that exists and leaves a missing one missing.

`updater` receives `undefined` when nothing is stored, and may be `async`. While it runs, other calls on the same key through the same driver object wait, so keep it short and avoid awaiting anything slow in it: everything else on that key is standing in line behind it.

When something fails, nothing half-happens:

- **The read fails** (a `StoreError`, as for `get`): `updater` is not called and nothing is written.
- **`updater` throws or rejects**: nothing is written, and `update` rejects with that same error, unchanged.
- **`updater` returns a value JSON cannot hold**: nothing is written, and `update` rejects with a `TypeError`.
- **The write fails**: `update` rejects with a `StoreError`, as `set` does.

The value `update` resolves to is the one `updater` returned. It is not run through the schema; the next `get` is.

### `keys()`

Lists the keys of this store, without its prefix, sorted by UTF-16 code unit, which is the default order of `Array.prototype.sort` and the same on every runtime:

```ts
await drafts.keys(); // ["17", "42", "Z", "a"]
```

The sort compares code units, not human alphabetical order, so `"Z"` comes before `"a"` and `"10"` before `"9"`. It is the same on every runtime and convincing to no human, so sort again with `Intl.Collator` for display.

How much a listing costs depends on the driver: some read every key they hold to find the ones under a prefix. [Drivers](drivers.md#choosing-a-driver) compares them.

### `clear()`

Removes every key of this store, and only those: keys outside its prefix stay. On a driver that removes keys one at a time, a failure part of the way leaves some keys removed and others not; [Drivers](drivers.md) says which drivers clear all at once.

A store with no prefix sees every key its driver holds, so its `clear()` removes all of them. On `localStorage` that includes keys other scripts on your site wrote. Give every store a prefix unless it truly owns the whole backend.

## Keys and prefixes

A key is the name a value is stored under. The store joins its prefix and your key into the **full key** the driver sees, and checks both. A key that breaks a rule rejects the call with a `TypeError` naming the rule, never the key, since keys often hold an identifier such as an email address.

The rules, and what to do when you hit one:

- **A key is a non-empty string.** `drafts.get("")` rejects. A prefix may be empty; a key may not.
- **Keys and prefixes are well-formed Unicode.** A string holding half of a surrogate pair, such as `"\uD83D"`, the first half of an emoji, is refused, because backends store keys as UTF-8, which has no way to write it. Such strings usually come from slicing text in the middle of an emoji; slice by code points (`[...text]`) instead.
- **The full key is at most 512 bytes of UTF-8, prefix included.** That is Cloudflare Workers KV's limit, the smallest of the backends, so a key that works on one driver works on all of them, except the file system driver, described below. ASCII characters take one byte, most accented letters two, and most emoji four, so a 512-character ASCII key fits and a 200-emoji key does not. Hash long natural keys, such as URLs, with SHA-256 and store under the hash.
- **The full key is not `.` or `..`.** Workers KV refuses those two keys, so every driver does. With a prefix such as `draft:` this can never happen.

The file system driver adds a tighter limit of its own, since a file name is shorter than 512 bytes; [Drivers](drivers.md#file-system) describes it.

### Choosing prefixes

A prefix is plain text, matched at the start of the full key, so end it with a separator such as `:` or `/`. Prefixes `draft` and `drafts` overlap: the key `"s:1"` in a store with prefix `draft` is the full key `drafts:1`, the same as `"1"` in a store with prefix `drafts:`. Worse, the `draft` store's `keys()` lists every key of the `drafts:` store and its `clear()` removes them. With `draft:` and `drafts:`, neither prefix starts the other, and the stores stay apart. A store with no prefix overlaps every other store on its driver the same way, and a key equal to another store's prefix, such as `"draft:"` in a store with no prefix, is removed by that store's `clear()` although its `keys()` never lists it.

Prefixes can nest on purpose. A store with prefix `draft:` sees the keys of a store with prefix `draft:archived:` as keys starting with `archived:`, which is useful for an admin view and a surprise anywhere else.

## Values

A store holds JSON: what `JSON.stringify` writes and `JSON.parse` reads back as the same value. `set` and `update` check the value before writing and reject with a `TypeError` that names where the first problem sits, such as `set: value.tags[2] must be a finite number.` The message holds the path, never the value; a member name that is not a plain identifier shows as `[member]`.

Accepted:

- strings, booleans and `null`;
- finite numbers;
- arrays of accepted values;
- plain objects whose members are accepted values: objects made by a literal such as `{ title: "Hello" }`, by `JSON.parse`, or by `Object.create(null)`, in this realm or another, such as an iframe.

Refused, with the fix for each:

| Value                                                                                                | Why                                                                | Store instead                                                    |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `NaN`, `Infinity`, `-Infinity`                                                                       | JSON writes them as `null`.                                        | `null`, or a string such as `"Infinity"`.                        |
| A `Date`                                                                                             | It has a `toJSON` method, so it would come back as a string.       | `date.toISOString()`, and `new Date(text)` after reading.        |
| Any object with a `toJSON` method                                                                    | JSON would store what `toJSON` returns, not the object.            | Call `toJSON()` yourself and store its result.                   |
| A `Map`, a `Set`, a class instance                                                                   | JSON writes them as `{}` or as their fields, losing their type.    | `Object.fromEntries(map)`, `[...set]`, or the instance's fields. |
| A `bigint`, a function, a symbol, `undefined`                                                        | JSON throws for a `bigint` and drops or nulls the others.          | A `bigint` as a string; leave the rest out.                      |
| `undefined` or a hole in an array, as in `[1, , 3]`                                                  | JSON writes it as `null`, so the array would read back different.  | `null`.                                                          |
| An array with members besides its items, such as a regular expression match with `index` and `input` | JSON writes only the items, so the other members would be lost.    | `[...match]`, or an object holding the items and the members.    |
| Nesting deeper than 128 levels, or a circular value                                                  | Nothing real nests that deep; a circular value would never finish. | A flatter shape, or ids that point to other keys.                |

One case is accepted on purpose: an object member whose value is `undefined` is left out, as `JSON.stringify` does. `{ title: "Hello", folder: undefined }` stores as `{"title":"Hello"}`, and reading `folder` from it gives `undefined` again, so optional fields work as you expect.

A few things change on the way through JSON without being refused, because the value you read back behaves the same: `-0` reads back as `0`, and members keyed by a symbol or not enumerable are left out, as `JSON.stringify` does.

The store sets no size limit on a value; each backend has its own, from about 5 MiB for all of `localStorage` to 25 MiB per value on Workers KV. A write over a backend's limit rejects with a `StoreError`. [Drivers](drivers.md#choosing-a-driver) lists the limits.

## Validating with a schema

The type argument in `createStore<Draft>` is a promise you make to TypeScript; nothing checks it at run time. That is fine for data only your current code ever wrote. It is not fine for data that can be wrong: values saved by an older version of your app, a `localStorage` entry a user edited in the browser's developer tools, or a file someone opened in an editor. Treat such data as untrusted input and give the store a `schema`.

```ts
import { createStore, indexedDbDriver } from "@codenhub/store";
import * as z from "zod";

const Draft = z.object({
  title: z.string(),
  body: z.string(),
  edits: z.number().int().default(0),
});

const drafts = createStore({ driver: indexedDbDriver(), prefix: "draft:", schema: Draft });
```

The store's types now come from the schema, so no type argument is needed: `get` returns the schema's output, and `set` and `update` take its input, so `drafts.set("42", { title, body })` may leave out `edits`, which the schema fills in on the next read. Any library implementing [Standard Schema](https://standardschema.dev) works, such as zod, valibot, ArkType or `@codenhub/validation`, and its `validate` may be synchronous or asynchronous.

What the schema checks, and what it does not:

- **`get` and `update` validate** the value they read: `get` returns the schema's output, and `update` passes it to the updater. A schema that fills in defaults, like `edits` above, therefore upgrades a draft saved before the field existed: it reads back with `edits: 0`.
- **A value that fails** rejects the call with a `StoreError` whose code is `store.invalid_value`. In `update`, `updater` is not called and nothing is written. The error holds no `cause` and no issues, because a schema's messages can quote the stored data; [Errors](errors.md#storeinvalid_value) shows how to recover.
- **`has` does not validate.** It reports whether anything is stored.
- **`set`, and what `update` writes and returns, are not validated.** They are checked as JSON only, since TypeScript already holds them to the schema's input type. The schema runs on the next read.

Because an `update` usually writes back what it read, the schema's output goes back in as its input, so use a schema whose output it accepts as input, and whose output is JSON. A schema that turns a string into a `Date`, such as `z.coerce.date()`, produces values `set` refuses, since a `Date` is not JSON; keep the string in the schema and convert it where you use it.

Here is the drafts store with the schema, saving an edit:

```ts
await drafts.update("42", (current) => (current === undefined ? { title: "Untitled", body: "Once upon a time", edits: 1 } : { ...current, body: current.body + " Once upon a time", edits: current.edits + 1 }));
```

## Ordering and concurrency

Every call is asynchronous, so a click handler that saves a draft can start before the previous save finished. The store orders those calls for you, within limits worth knowing.

### What is ordered

Calls that name the same full key through **one driver object** run one after another, in the order you made them, whichever store they went through. Each waits until the previous call on that key has settled, and a call that fails does not stop the ones after it.

That is what makes `update` safe. Two edits arriving at once are both kept:

```ts
await Promise.all([drafts.update("42", (current) => current && { ...current, edits: current.edits + 1 }), drafts.update("42", (current) => current && { ...current, edits: current.edits + 1 })]);
// edits went up by 2: the second update read what the first one wrote
```

Two `get`-then-`set` pairs in the same situation would both read the old value and one edit would be lost, with no error to show for it; use `update` whenever the new value depends on the old one.

While an updater runs, its key is held. An updater that awaits another call on the same key, or `keys()` or `clear()` of a store covering it, through the same driver, never finishes: that call waits for the update, which waits for the updater. Read what the updater needs before calling `update`.

Calls on different keys do not wait for each other.

`keys()` and `clear()` take their place in that order for every key under the store's prefix. They wait for every call already made on such a key, so a `set` you started before `keys()` shows up in its list, except on [Cloudflare KV](drivers.md#cloudflare-workers-kv), whose listings lag behind writes, and calls made after them on such a key wait in turn: `drafts.clear()` followed by `drafts.set("42", draft)`, without awaiting the `clear()`, always ends with `"42"` stored.

### What is not ordered

The order is kept per driver object, in the memory of one JavaScript realm. Nothing coordinates:

- **Two driver objects over one backend.** `webStorageDriver()` called twice gives two objects, and calls through one do not wait for calls through the other, although both write the same `localStorage`. Create each driver once and share it between your stores, as the next section shows.
- **Browser tabs, workers and iframes.** Each has its own memory. Two tabs updating one key can each read the old value, and the last write wins.
- **Processes.** Two Node.js processes using one directory, or one server process and a deploy that overlaps it, are as independent as two tabs.
- **Cloudflare Worker invocations and KV locations.** Every invocation can create its own driver, and Workers KV itself takes time to show a write in other locations. Keep values that several requests change in a Durable Object, which runs one object's storage calls one at a time; [Drivers](drivers.md#durable-objects) explains.

When two writers can touch one key, design for the last write winning: give each writer its own key, such as one key per device, or move the data to a backend with transactions.

## Sharing a driver

One driver object can serve several stores, each with its own prefix and type. Sharing is what keeps calls ordered across stores, and for IndexedDB it also means one open database connection instead of several. The writing app now keeps drafts and settings side by side:

```ts
// storage.ts: create each driver once and import the stores everywhere else
import { createStore, indexedDbDriver } from "@codenhub/store";
import * as z from "zod";

const Draft = z.object({
  title: z.string(),
  body: z.string(),
  edits: z.number().int().default(0),
});

const Settings = z.object({
  fontSize: z.number().default(16),
  spellcheck: z.boolean().default(true),
});

const driver = indexedDbDriver({ database: "writing-app" });

export const drafts = createStore({ driver, prefix: "draft:", schema: Draft });
export const settings = createStore({ driver, prefix: "settings:", schema: Settings });
```

`drafts.clear()` now removes every draft and leaves the settings alone.

## Next

The drafts live in IndexedDB, which works only in a browser. [Drivers](drivers.md) compares every backend the package supports, from `localStorage` to Durable Objects, with their limits, costs and failure modes, and shows how to write a driver for one it does not.
