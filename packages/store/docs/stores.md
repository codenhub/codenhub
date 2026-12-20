---
title: Using a store
description: Creating a store, every method, keys and prefixes, the JSON rules for values, validating with a schema, how calls on a key are ordered, and keeping an app's data in stores.
order: 1
---

# Using a store

This page covers everything you do with a store once you have one: creating it, each of its eight methods, the rules keys and values follow, values that expire, validating what you read, what happens when several calls touch one key at once, and keeping an app's whole data in stores. It keeps building the drafts store of the writing app from the [overview](index.md), so by the end it validates its data, saves edits without losing any, and keeps comments beside the drafts.

## Creating a store

`createStore` takes an options object with four members:

| Option   | Default  | What it does                                                                                                                |
| -------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| `driver` | required | Where values live, such as `indexedDbDriver()`. [Drivers](drivers.md) lists them all.                                       |
| `prefix` | `""`     | Text put before every key the store gives the driver. `keys()` and `clear()` cover only keys that start with it.            |
| `schema` | none     | A Standard Schema every value read is validated with. Without one, values are typed by the type argument and trusted as is. |
| `ttl`    | none     | How long each value lives, in milliseconds, unless a write gives its own. [Values that expire](#values-that-expire).        |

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
- **A `ttl` that is not a positive, finite number.**

The store it returns is frozen, and holds no state of its own beyond its options: every call goes to the driver, nothing is cached.

## The methods

Every method returns a promise. Every key is a string, described under [Keys and prefixes](#keys-and-prefixes).

### `get(key)`

Reads the value stored under `key`, or `undefined` when nothing is stored there or the value has [expired](#values-that-expire).

```ts
const draft = await drafts.get("42"); // Draft | undefined
```

### `getMany(keys, options?)`

Reads the values of several keys at once, as an array in the order of `keys`, with `undefined` for each key that holds nothing or has [expired](#values-that-expire). A key named twice gets its value twice.

```ts
const [first, second] = await drafts.getMany(["42", "17"]); // [Draft | undefined, Draft | undefined]
```

It rejects when any value can't be read, rather than resolving with the others: with `store.read_failed` when the driver fails, and `store.invalid_value` when a value is not JSON or fails the [schema](#validating-with-a-schema). To read the others anyway, pass `skipInvalid: true`, as [Skipping values that can't be read](#skipping-values-that-cant-be-read) shows. Drivers that read many keys in one request, such as IndexedDB in one transaction and Workers KV 100 keys per request, read them that way; the others read each key as `get` does.

### `set(key, value, options?)`

Stores `value` under `key`, replacing whatever was there. The value is checked and turned into JSON text when you call `set`, before anything is written, so changing the object afterwards changes nothing stored:

```ts
const draft = { title: "Hello", body: "" };
const saving = drafts.set("42", draft);
draft.title = "Changed my mind"; // too late: "Hello" is what gets stored
await saving;
```

`set` does not run the schema; it only checks that the value is JSON, as [Values](#values) describes. Storing `undefined` is refused too: call `delete` to remove a key.

`options.ttl` gives this value its own lifetime, replacing the store's `ttl`; see [Values that expire](#values-that-expire).

### `has(key)`

Resolves to `true` when a value that has not expired is stored under `key`. It does not parse or validate the stored text, so it is `true` for a value that `get` would reject as invalid. Use it to tell "never saved" from "saved", and `get` to read the value.

### `delete(key)`

Removes `key`. Removing a key that is not there succeeds, so you never need to check first.

### `update(key, updater, options?)`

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

`updater` receives `undefined` when nothing is stored or the value has expired, and may be `async`. While it runs, other calls on the same key through the same driver object wait, so keep it short and avoid awaiting anything slow in it: everything else on that key is standing in line behind it.

When something fails, nothing half-happens:

- **The read fails** (a `StoreError`, as for `get`): `updater` is not called and nothing is written.
- **`updater` throws or rejects**: nothing is written, and `update` rejects with that same error, unchanged.
- **`updater` returns a value JSON cannot hold**: nothing is written, and `update` rejects with a `TypeError`.
- **The write fails**: `update` rejects with a `StoreError`, as `set` does.

The value `update` resolves to is the one `updater` returned. It is not run through the schema; the next `get` is.

The new value keeps the expiry of the one it replaces, unless `options.ttl` gives it a new lifetime; [Values that expire](#values-that-expire) shows both.

### `keys()`

Lists the keys of this store whose values have not expired, without its prefix, sorted by UTF-16 code unit, which is the default order of `Array.prototype.sort` and the same on every runtime:

```ts
await drafts.keys(); // ["17", "42", "Z", "a"]
```

The sort compares code units, not human alphabetical order, so `"Z"` comes before `"a"` and `"10"` before `"9"`. It is the same on every runtime and convincing to no human, so sort again with `Intl.Collator` for display.

How much a listing costs depends on the driver: some read every key they hold to find the ones under a prefix, and the file system and drivers you write without `expiries` read every value too, to leave out expired ones. [Drivers](drivers.md#choosing-a-driver) compares them.

### `entries(options?)`

Reads every key of this store with its value, as `[key, value]` pairs sorted by key as `keys()` sorts them, leaving out values that have expired:

```ts
const all = await drafts.entries(); // [["17", draft17], ["42", draft42]]
```

It rejects as `getMany` does when any value can't be read, and takes `skipInvalid` the same way. IndexedDB, Durable Objects and Workers KV read the keys and values together, the last in requests of 100 keys; the other drivers list the keys, then read each one.

### `clear()`

Removes every key of this store, and only those: keys outside its prefix stay. On a driver that removes keys one at a time, a failure part of the way leaves some keys removed and others not; [Drivers](drivers.md) says which drivers clear all at once.

A store with no prefix sees every key its driver holds, so its `clear()` removes all of them. On `localStorage` that includes keys other scripts on your site wrote. Give every store a prefix unless it truly owns the whole backend.

### `removeExpired()`

Deletes every value of this store that has [expired](#values-that-expire), and only those. Values that have not expired, values without an expiry, and keys outside the prefix stay. When a deletion fails, it still waits for the others, then rejects with `store.write_failed`; call it again to finish.

## Values that expire

Give a value a lifetime when it must not outlive a deadline: a session, a one-time code, a cached response, a rate-limit window. A lifetime (`ttl`) is in milliseconds, counted from when the value is written: the `set` call, or the moment `update`'s updater returns. Set one for the whole store, or per write:

```ts
const codes = createStore<string>({ driver, prefix: "code:", ttl: 10 * 60 * 1000 }); // ten minutes

await codes.set("alice", "493817"); // expires in ten minutes
await codes.set("bob", "220145", { ttl: 60 * 1000 }); // this one in one minute
```

Once its lifetime has passed, a value reads as absent: `get` resolves to `undefined`, `has` to `false`, `keys()` leaves it out, and `update` passes `undefined` to its updater. Expiry is to the millisecond, by the clock of whatever runs the store (`Date.now()`).

### Fixed and sliding lifetimes

`update` keeps the expiry the value already has, so a window that started with its first write ends when it would have, however often it changes:

```ts
const attempts = createStore<number>({ driver, prefix: "attempts:", ttl: 60 * 1000 });

// Counts a user's attempts in the minute that started with their first one.
const count = await attempts.update(userId, (current = 0) => current + 1);
```

Give `update` a `ttl` to restart the lifetime instead, as a session that stays alive while it is used does:

```ts
await sessions.update(id, (session) => session && { ...session, seenAt: Date.now() }, { ttl: 30 * 60 * 1000 });
```

When there is no value yet, or it has expired, the new value takes the `ttl` of the call, or else of the store. `set` always starts a new lifetime: its own `ttl`, the store's, or none.

A lifetime `set` starts counts from the call. One `update` starts counts from when its updater returns, so an updater that takes a minute moves the deadline a minute later; an `update` that keeps the current expiry leaves it where it was.

### Removing expired values

Reads never delete anything, since on Workers KV a delete is a write and a key takes about one write per second. Expired values stay in storage, taking space, until `removeExpired()` deletes them. The package schedules nothing, so call it where your app already runs code on a schedule:

- **In a browser**, when the app starts, or from a `setInterval`.
- **On Node.js**, at startup and from a timer.
- **In a Durable Object**, from its `alarm()`, which the object owns.
- **In a Worker**, from a Cron Trigger. Workers KV deletes expired values itself when they expire, or a minute or so after the write for a shorter lifetime, since KV takes no shorter one. A KV store needs `removeExpired()` only when such short-lived values must leave sooner, or when values expire after early 2038, past the latest expiry KV takes.

`removeExpired()` takes its turn on every key of the store, as `clear()` does, so a value written again through the same driver object while it waits is never deleted. That order holds only within one driver object: a write through another one over the same backend, such as another process on the same directory, can land between the listing and the deletion, and be deleted. Run `removeExpired()` where nothing else writes the store's keys at the same time, such as at startup, or accept that such a write can be lost.

### How an expiring value is stored

A value with an expiry is stored as a short header and then its JSON: `!e:1767225600000;{"user":"alice"}`, the number being when it expires, in milliseconds since 1970. A value without an expiry is plain JSON, as before expiry existed, so data 0.1.0 wrote reads as it did. Version 0.1.0 of the package itself does not read the header, and rejects such a value with `store.invalid_value`: update every app that shares the data before writing values that expire.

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

While an updater runs, its key is held. An updater that awaits another call on the same key, `getMany` naming it, or `keys()`, `entries()`, `clear()` or `removeExpired()` of a store covering it, through the same driver, never finishes: that call waits for the update, which waits for the updater. Read what the updater needs before calling `update`.

Calls on different keys do not wait for each other.

`getMany` takes its place in that order for every key it names, as `get` does for one. `keys()`, `entries()`, `clear()` and `removeExpired()` take their place for every key under the store's prefix. They wait for every call already made on such a key, so a `set` you started before `keys()` or `entries()` shows up in its list, except on [Cloudflare KV](drivers.md#cloudflare-workers-kv), whose listings lag behind writes, and calls made after them on such a key wait in turn: `drafts.clear()` followed by `drafts.set("42", draft)`, without awaiting the `clear()`, always ends with `"42"` stored.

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

## Keeping an app's data

A key-value store sounds like a place for settings and caches, but nothing about it is temporary. On a driver that keeps data, a store can hold everything a small app owns, such as a task manager's tasks or a chat app's messages, with no server and no database. The drafts are already that: they are the writing app's data, not a copy of it. What makes it work is knowing what a finished write promises, laying records out so each change touches one key, and reading collections without waiting on each value in turn.

### What a finished write promises

A `set` or `update` resolves once the driver's backend has accepted the value. What happens to it next depends on the driver:

- **`indexedDbDriver`**: the write resolves after the browser commits its transaction, so it survives a reload, a closed tab and a crashed browser. The driver leaves the commit's durability to the browser's default, and some browsers report a commit before the operating system has written it to disk, so a power cut a moment after a save can lose that save. The browser can also evict the whole origin's data when the disk runs low, unless the app has called `navigator.storage.persist()` and the browser granted it. An app whose data lives only here should ask.
- **`fileSystemDriver`**: the value is written to a temporary file, flushed to disk, and renamed over the key's file. A crash at any point leaves either the old value or the new one, never half of each.
- **`webStorageDriver`**: the browser saves `localStorage` and keeps it until it is cleared, but it holds about 5 MiB for the whole origin and blocks the page while it writes, so it does not suit a collection that grows. `sessionStorage` ends with the tab.
- **`durableObjectDriver`** and **`cloudflareKvDriver`**: the value is stored by Cloudflare. A Durable Object reads it back at once; Workers KV can take 60 seconds or more to show it in other locations.
- **`memoryDriver`**: nothing survives the page or the process. Use it for tests.

### One record per key

The store changes one key at a time: there is no way to change two keys so that either both changes happen or neither does. Lay data out so that every change the user makes is a change to one key, and nothing can be left half done.

Say the writing app adds comments to its drafts. Keeping every comment of a draft in one array under one key works while there are a few, but every new comment rewrites the whole array: with 2,000 comments of 200 bytes, each one written costs a 400 KB write. One key per comment costs one small write each:

```ts
const comments = createStore<{ author: string; text: string }>({ driver, prefix: "comment:42:" });

// A key that sorts by time: keys() returns keys sorted, so the comments come back in the order they were written.
const id = `${Date.now().toString().padStart(15, "0")}-${crypto.randomUUID()}`;
await comments.set(id, { author: "Ana", text: "Love the opening." });
```

A prefix per draft gives each draft its own store over the same driver, so `comments.keys()` lists only that draft's comments and `comments.clear()` removes them when the draft is deleted. Clear the comments before deleting the draft: a failure in between then leaves a draft with no comments, rather than comments no draft leads to. The padding keeps the timestamps the same length, since keys sort as text and `"9"` would otherwise come after `"10"`. The order holds to the millisecond: two comments written in the same millisecond sort by their random ids, which may not be the order they were written in. When that matters, such as for a chat's messages, put a counter after the timestamp, padded the same way, that grows with each message the app writes.

One value for a whole collection is the right call when the collection stays small and changes together, such as the twenty tasks of one checklist: one read loads it, and `update` changes it with nothing lost. Pick the layout by how a change happens. If the user edits one record at a time, give each record its own key.

Avoid layouts where two keys must agree, such as a list of draft ids kept beside the drafts themselves. A failure between the two writes, or a tab closing, leaves them disagreeing. List the store's keys instead; that list always matches what is stored, except on [Cloudflare KV](drivers.md#cloudflare-workers-kv), where a listing can miss a key written moments before.

### Loading a collection

To show every draft, read them with `entries()`, which gives each key with its value in one call:

```ts
const all = await drafts.entries();
```

To show some of them, such as the drafts a user pinned, read those keys with `getMany`:

```ts
const pinned = await drafts.getMany(pinnedIds);
```

Both read in as few requests as the driver allows. Reading each key with `get` instead costs one request per key: on IndexedDB each `get` is its own transaction, and in one measurement on a desktop, reading 500 small values one after another took 80 to 230 ms in Chromium and Firefox, and starting them together took 25 to 40 ms. On Workers KV, each `get` counts toward the Worker's limit of operations per invocation, while a bulk read of 100 keys counts once.

### Skipping values that can't be read

One value that no longer fits the schema, say a draft saved before a field became required, makes `entries()` reject, and the whole screen fails with it. Pass `skipInvalid: true` to get the values that could be read, and the keys of the ones that couldn't:

```ts
const { entries, invalid } = await drafts.entries({ skipInvalid: true });
// entries: [["17", draft17]]
// invalid: [{ key: "42", reason: "schema" }]
```

`reason` is `"not_json"` when the stored text is not JSON, and `"schema"` when the schema rejected the value. The result never holds the value itself or the schema's messages, since either can quote stored data; to look at a value the schema rejected, read it through a store over the same driver and prefix with no schema. A value that is not JSON can't be read through any store: read its text from the driver, as `driver.get(prefix + key)`. `getMany(keys, { skipInvalid: true })` resolves to `{ values, invalid }`, with `undefined` in the place of each invalid value and each invalid key listed once. A failing backend still rejects with `store.read_failed`: only the values are skipped, never the reads.

What to do with an invalid key is the app's call: show the rest and offer to delete it, migrate it, or log the key.

### Finding records by what they hold

A store finds a value by its key and by nothing else: there is no search. Finding "every draft that mentions Lisbon" means reading every draft and checking it, which is fine for a few hundred and slow for many thousands. Put what you look up by into the key when you can, such as the time in the comment keys above, so `keys()` answers the question without reading any value.

### When to move to a database

Move the data when the app needs any of these, since each needs a database's indexes or transactions:

- **Changes to several records that must happen together**, such as moving money between two accounts.
- **Finding records by their contents** among more than a few thousand, such as a search box over every message.
- **Opening a screen that reads many thousands of records**, where even reads started together take too long.
- **Several tabs, processes or devices changing the same records**, where the last write winning would lose someone's change.

IndexedDB used directly has indexes and transactions in the browser, and `node:sqlite` does on Node.js. Because every value is plain JSON, moving the data is a loop over `entries()`.

## Next

The drafts live in IndexedDB, which works only in a browser. [Drivers](drivers.md) compares every backend the package supports, from `localStorage` to Durable Objects, with their limits, costs and failure modes, and shows how to write a driver for one it does not.
