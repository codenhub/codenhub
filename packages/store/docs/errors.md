---
title: Errors
description: TypeError for mistakes in your code, StoreError for everything else, every error code with its trigger and fix, what is safe to log, and user-facing messages with @codenhub/error.
order: 9
---

# When storage says no

This page covers everything a store or driver can throw or reject with, and what to do about each. Storage fails more often than people expect: disks fill up, browsers block storage in private windows, users edit `localStorage` by hand. The package sorts all of it into two kinds of error, so your code can tell a bug from bad luck.

## Two kinds of error

- **A `TypeError` means a mistake in the calling code**: an unknown option, an empty key, a value JSON cannot hold. Retrying cannot help; the code has to change. `createStore` and the driver functions throw it at once; the store's methods reject with it, before anything is read or written.
- **A `StoreError` means something outside your code failed**: the backend, or the data it holds. Its `code` says which of four things happened.

```ts
import { StoreError } from "@codenhub/store";

// `drafts` is the store from "Using a store"; `showMessage` is your app's own UI.
try {
  await drafts.set("42", draft);
} catch (error) {
  if (error instanceof StoreError && error.code === "store.quota_exceeded") {
    showMessage("Storage is full. Delete some old drafts and try again.");
  } else {
    throw error;
  }
}
```

`instanceof StoreError` works when your app loads one copy of the package, which is the usual case. Comparing `error.name === "StoreError"` and reading `code` works across copies too.

## `TypeError`

Every `TypeError` message starts with the function that threw it and names the option, the key rule or the place in the value that is wrong, never the key or the value itself.

### When creating a store or a driver

These throw synchronously, so they fail when your module loads:

- **An option that does not exist**, such as `createStore({ driver, prefx: "draft:" })`. Every function that takes options refuses names it does not know, so a typo cannot silently fall back to a default. Fix the name.
- **An options argument that is not an object.**
- **`createStore`: a `driver` that is not an object, or lacks one of `get`, `set`, `delete`, `keys` and `clear`.** The message names the missing method. Pass a driver, such as `indexedDbDriver()`; note the call parentheses.
- **`createStore`: a `prefix` that is not a string, is not well-formed Unicode, or is 512 UTF-8 bytes or longer.** A prefix that long leaves no room for a key under the 512-byte limit. Shorten it.
- **`createStore`: a `schema` that is not a Standard Schema.** Pass the schema object itself, such as `z.object({ ... })`, not its type or its `parse` function.
- **`createStore`: a `ttl` that is not a positive, finite number of milliseconds.**
- **`createStore`: a driver whose `expiries` is there but is not a function.**
- **`indexedDbDriver`: a `database` that is not a non-empty string.**
- **`fileSystemDriver`: a `directory` that is not a non-empty string.**
- **`cloudflareKvDriver`: a `namespace` that is missing.** Usually the binding's name differs between your code and your Wrangler configuration.
- **`durableObjectDriver`: a `storage` that is missing.** Pass `this.ctx.storage` from inside the Durable Object.

### When calling a store's method

These reject the call's promise, and nothing is read or written:

- **A key that is not a string, is empty, holds a lone surrogate, is longer than 512 UTF-8 bytes with the store's prefix, or is `.` or `..` with the prefix.** [Keys and prefixes](stores.md#keys-and-prefixes) explains each rule and its fix.
- **A value JSON cannot hold**, in `set` or returned by an `update` updater; the updater's result is checked after the read, so that `update` reads but writes nothing. The message names the path of the first problem, such as `set: value.createdAt must be a plain object, an array or a primitive.` for a `Date`. [Values](stores.md#values) lists what is accepted and what to store instead.
- **An `update` updater that is not a function.**
- **Options to `set` or `update` that are not an object, name an option other than `ttl`, or give a `ttl` that is not a positive, finite number.**

## `StoreError`

A `StoreError` has:

| Property  | What it holds                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| `name`    | `"StoreError"`.                                                                                                   |
| `code`    | One of the four codes below, typed as `StoreErrorCode`.                                                           |
| `message` | A fixed sentence for the code, such as `The store's driver failed to write.`, which never holds the key or value. |
| `cause`   | The backend's own error, for every code except `store.invalid_value`.                                             |

### `store.read_failed`

**What happened:** the backend failed while reading a value or listing keys, in `get`, `getMany`, `has`, `keys()`, `entries()`, while `removeExpired()` lists the store, or in the read at the start of `update`. When it happens in `update`, the updater is not called and nothing is written.

**Common causes, and fixes:**

- Browser storage is unavailable: the code runs on a server, in a sandboxed iframe, or in a browser that blocks site data. `cause` is the browser's error, or a `TypeError` saying the runtime has no `localStorage`. Use a `memoryDriver` where browser storage cannot exist, as [Memory](drivers.md#memory) shows, and treat a blocked browser as a session without saved data.
- The file system refused the read, such as `EACCES` for a permission problem. Fix the directory's permissions.
- The key is too long for a file name on the file system driver; `cause` is a `RangeError`. [File names and the key limit](drivers.md#file-names-and-the-key-limit) explains.
- IndexedDB or a Durable Object holds a value that is not text under one of the store's keys, written by other code; `cause` is a `TypeError`.
- A driver you wrote returned a different number of values from `getMany` than the keys it received; `cause` is a `TypeError`. Give the driver a database or keys no other code writes.
- A network or service failure on Cloudflare.

Reads change nothing, so retrying one is safe; a retry helps only when the cause was temporary.

### `store.write_failed`

**What happened:** the backend failed while writing or removing, in `set`, `delete`, `clear()`, `removeExpired()`, or the write at the end of `update`. `removeExpired()` rejects with it only once every deletion it started has finished; calling it again deletes what is left.

**Common causes, and fixes:**

- The same causes as `store.read_failed`: unavailable storage, permissions, a key too long for a file name.
- A value over the backend's per-value limit: 25 MiB on Workers KV, 128 KiB on a KV-backed Durable Object, about 2 MiB on a SQLite-backed one. Split the value across several keys.
- Workers KV refused a write because one key was written more than about once per second. Write that key less often, or keep it in a Durable Object.

Whether the write took effect is not always known. A `set` or `delete` that failed may or may not have reached the backend, so read the value back before relying on either. A failed `clear()` may have removed some of the store's keys and not others, except on IndexedDB, which removes all or none.

### `store.quota_exceeded`

**What happened:** the backend refused a write because its storage is full. It replaces `store.write_failed` whenever the backend's error says so: an error named `QuotaExceededError`, as browsers throw for a full `localStorage` or IndexedDB, or `NS_ERROR_DOM_QUOTA_REACHED`, as older Firefox versions do; or a file system error with the code `ENOSPC` (disk full) or `EDQUOT` (disk quota exceeded).

**Fix:** free space, then try again. In a browser, `localStorage` holds about 5 MiB for your whole origin, so delete old entries or move large values to IndexedDB, which has far more room. On a server, free disk space. Retrying without freeing anything fails the same way.

### `store.invalid_value`

**What happened:** a value was found, but it cannot be returned: the stored text is not JSON, starts with `!` but has no [expiry header](stores.md#how-an-expiring-value-is-stored) this version reads, or the store's schema rejected it. Only `get`, `getMany`, `entries()` and `update` raise it, since they are the methods that read values; in `update`, the updater is not called and nothing is written. `getMany` and `entries()` reject when any one of their values is invalid, and the error does not say which, since it never holds a key. Pass `skipInvalid: true` to read the valid ones and get the invalid keys back instead, as [Skipping values that can't be read](stores.md#skipping-values-that-cant-be-read) shows.

**Common causes:**

- Data written by an older version of your app, in a shape the current schema refuses.
- A user edited the value, in `localStorage` through the browser's developer tools or in a file on disk.
- An app on version 0.1.0 of the package read a value a newer version wrote with an expiry. Update the app.
- Other code wrote the key without JSON. A `localStorage.setItem("writing-app:settings:theme", "dark")` stores the text `dark`, which is not JSON, while the store writes `"dark"`, with quotes.

This error has no `cause`. A JSON parser's message quotes the text it failed on, and a schema's issues can quote the value, so keeping either would put the stored data into your logs.

**Fix:** decide what the data is worth. To make old data readable, change the schema to accept the old shape, such as with a default for a field added since. To start over, remove the value and fall back to a default:

```ts
import { StoreError } from "@codenhub/store";

async function loadSettings(): Promise<Settings> {
  try {
    return (await settings.get("current")) ?? defaultSettings;
  } catch (error) {
    if (error instanceof StoreError && error.code === "store.invalid_value") {
      await settings.delete("current");
      return defaultSettings;
    }
    throw error;
  }
}
```

Delete only on `store.invalid_value`. On `store.read_failed` the value may be perfectly fine, and the backend just failed to read it.

## Logging

A `StoreError` message never holds a key or a value, so logging a `StoreError`'s `name`, `code` and `message` is safe. A `TypeError` message never holds a key or a value either, but one about a value names where the problem is, such as `value.createdAt`, and keeps member names that look like identifiers of up to 64 characters; any other member name, such as an email address, is written `[member]`. If your values use user data as member names, such as a map from user names to scores, a `TypeError` message can hold it: log it only where that data may go.

`cause` is different. It is the backend's own error, and the package does not control what its message says. A file system error's message includes the file's path, which encodes the key, and other backends may quote the key too. Treat `cause` as you would the key: log it where keys may go, and leave it out where they may not, such as an error tracker that must not hold email addresses.

## Messages for people

A `StoreError` message is written for developers. To show a person something useful, the package exports `storeErrors`: a dictionary from each code to a message written for the person using your app, ready for an `@codenhub/error` registry.

| Code                   | Message                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `store.read_failed`    | We couldn't load your saved data. Try again in a moment.                                 |
| `store.write_failed`   | We couldn't save your changes. Try again in a moment.                                    |
| `store.quota_exceeded` | We couldn't save your changes because storage is full. Free up some space and try again. |
| `store.invalid_value`  | We couldn't read your saved data because it is damaged or out of date.                   |

Each entry's `source` is `"store"`. None sets `messageKey` or `isRetryable`; register your own message for a code when your app can say more, such as naming its "delete old drafts" button.

Register the dictionary once, where your app sets up its errors:

```ts
import { getErrorRegistry } from "@codenhub/error";
import { storeErrors } from "@codenhub/store";

for (const [code, feedback] of Object.entries(storeErrors)) {
  getErrorRegistry().codes.add(code, feedback);
}
```

Then normalize a failure where you show it:

```ts
import { createAppError } from "@codenhub/error";

try {
  await drafts.set("42", draft);
} catch (caught) {
  const error = createAppError(caught);
  showToast(error.message); // "We couldn't save your changes. Try again in a moment."
}
```

`@codenhub/store` does not depend on `@codenhub/error`; `storeErrors` is plain data, and `@codenhub/error` is needed only in an app that registers it.

## What passes through unchanged

One error is not wrapped: whatever an `update` updater throws rejects the `update` call as it was thrown, and nothing is written. Your updater's errors stay yours.

This is the end of the reading path. The [API reference](reference/index.md) lists every export with its signature, and [Using a store](stores.md) is the page to return to for the rules on keys and values.
