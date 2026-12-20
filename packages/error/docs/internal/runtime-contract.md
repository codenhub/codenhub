---
status: APPROVED
last_updated: 2026-12-20
scope: The runtime behavior `@codenhub/error` guarantees for `AppError`, normalization, `Result<T>` helpers, and registries.
---

# Runtime contract

[Package errors](../../../../docs/specs/errors.md) holds the conventions mapping authors follow; this document holds what the package's runtime guarantees.

## Constructing an `AppError`

- **Two constructors only.** `createAppError()` and `appErrorFromJSON()` MUST be the only ways to build an `AppError`. An instance MUST NOT expose its class, and the shared prototype MUST be frozen, so no code can build an `AppError` with fields neither a registry nor a serialized `AppError` supplied, or replace its serialization.
- **Fixed classification, extensible instance.** Every own property MUST be non-writable and non-configurable, so a classification cannot change or be removed. The instance MUST stay extensible: frameworks add properties to errors they catch, as Koa's `ctx.onerror` assigns `status` and hapi's `Boom.boomify` assigns `isBoom`, and on a frozen error that assignment throws inside the framework's handler, which in Koa leaves the rejection unhandled and ends the process. An added property cannot reach `toJSON()`, whose output is fixed. Rejected: freezing the instance, for that reason.
- **`originalError` is not frozen.** It is diagnostic input, kept by reference.
- **Identity.** `isAppError()` recognizes instances created by the current package runtime only. It is an identity guard, not a way to recognize serialized errors or instances from another copy or runtime.

## Serialization

Default JSON serialization MUST include `name`, `message`, `type`, `code`, `messageKey`, `source`, and `isRetryable`, and MUST omit `cause` and `originalError`.

`appErrorFromJSON()` serves the receiving side of a JSON boundary, such as a client reading its own server's response. Whoever produced the value chooses the message, so it is for sources the application trusts to word its errors. It MUST:

- Rebuild an `AppError` from exactly the shape above without consulting a registry, keeping the parsed value as `originalError`.
- Normalize any other value as raw input, as `createAppError()` does, including a value whose fields `toJSON()` cannot produce together, such as an unknown error with a `code` or an empty `messageKey`.
- Set `isRetryable` to `false` whatever the value says: the flag describes a call the sender made, such as its own database call, not the request that carried the error back, which may already have run. A sender that means "repeat this request" says so through HTTP, such as `503` with `Retry-After`. Rejected: keeping the sender's flag, for that reason.

Rejected: leaving `appErrorFromJSON()` out. `Err` holds an `AppError`, so without it a server's failure cannot be held in a client's `Result<T>`, and passing the parsed object to `createAppError()` loses every name, message, prefix, and pattern match, keeping a code match only when the receiver holds the same registry. That the sender chooses the message does not separate it from what any caller already does with a `fallbackMessage`.

## `code`

`AppError.code` MUST be the registry identifier that classified the error: the matched code, or the matched name when no code matched. It MUST be `null` for message, prefix, and pattern matches and for unknown errors. It lets consumers branch on a failure without comparing text; where it is `null`, they branch on `messageKey`, which is why a preset's keys are public API. Deferred: letting feedback carry its own identifier, surface no application has asked for.

## Traversal

- Wrapper traversal defaults to a maximum depth of `3`. At that depth a `cause` chain alone MUST be followed further, to a depth of `8`: every other wrapper field multiplies the candidates at each level while a `cause` chain adds one, and an error wrapped once per application layer routinely sits deeper than `3`.
- A `maxDepth` below `3` stops every field, `cause` included, at that depth.
- A supplied `maxDepth` MUST be an integer from `0` through `3`; any other value MUST throw `TypeError` before traversal begins, and before `attempt()` or `attemptAsync()` run their callback.
- Normalizing error text MUST take time linear in its length: messages routinely embed attacker-controlled input, so no step that runs on every message may backtrack.

## `attempt()` and `attemptAsync()`

`attempt()` MUST throw `TypeError` when its callback returns a promise or other thenable, and MUST NOT call `then` on a thenable that is not a native promise, since that would start it. For a callback that is not a function, `attempt()` MUST throw `TypeError` and `attemptAsync()` MUST return a promise rejected with one, before anything else runs: an async function reports every failure, invalid options included, through its promise.

## Re-normalization

Passing a `registry` to `createAppError()` with an existing `AppError` classifies again the raw value it started from, unwinding any earlier `AppError` first. Re-normalization MUST only upgrade: a heuristic result replaces only an unknown error, and a known result replaces anything it differs from; otherwise the same `AppError` MUST be returned.

Without a `registry` option the same `AppError` MUST be returned whatever else is passed: a `fallbackMessage` or `maxDepth` MUST NOT change it, so an error passed through several layers keeps the wording of the first that named it.

An `AppError` nested in another value, as in `new Error("checkout failed", { cause: appError })`, follows the same rules: without a `registry` its classification is a candidate and its raw value MUST NOT be looked into; with one, its raw value is classified under the same upgrade rule, so a known match replaces the nested known classification instead of the nested one ending the search.

- Rejected: looking into a nested `AppError` without a `registry`, because one wrapper would let the global registry replace a per-service registry's unknown or heuristic classification, and mark as retryable a response body classified against a registry with no transport preset.
- Rejected: classifying again against the global registry whenever any option is passed, because a later layer that only supplies a `fallbackMessage` would replace a per-service classification with the global registry's mapping for the same code.
- Rejected: never replacing a known `AppError`, because an application that passes its own registry is asking for its wording.

## `defineErrors` causes

An `AppError` a `defineErrors` definition raised with a `cause` MUST keep that value as its `cause` and `originalError`, and MUST still be classified from its code: the raw value a supplied `registry` classifies again, directly or nested, is `{ code }`, never the cause. The cause is the failure the application chose to name, such as a database error caught while saving, and a layer passing its own registry, as `attemptAsync(run, { registry })` does, would otherwise replace the application's code with the cause's, such as `23505`.

- Rejected: keeping `originalError` as `{ code }` and setting only `cause`, because error trackers and the reporting recipe read `originalError` for the real message and stack.
- Rejected: no `cause` option, because a definition's error raised in a `catch` then lost the failure behind it.

## `details`

The `details` option MUST be a plain object and MUST hold what `JSON.stringify` writes of it: a valid `Date` becomes its ISO text, a non-finite number becomes `null`, and a key whose value is `undefined` or a function is dropped. A bigint, a cycle, or anything nested more than 8 levels deep MUST throw `TypeError`. Details are often built in a `catch` from what is at hand, where throwing for a `Date` replaced the reported error with a `TypeError`; what `JSON.stringify` writes is also what a client receives through `toJSON()`, and how `@codenhub/validation` leaves a `Date` in an issue's `params`. Rejected: accepting only JSON values, for that reason. `appErrorFromJSON()` still accepts only JSON values in details, since parsed JSON holds nothing else.

## `err()`

Raw strings passed to `err()` MUST be treated as untrusted error values, and MUST NOT become user-facing messages unless the caller supplies a safe `fallbackMessage`.

## Registries

- `freezeRegistry()` MUST return an immutable snapshot, not a live view. The returned registry and buckets MUST expose only their documented read methods at runtime, and reflection MUST NOT reveal mutation methods from the source or the snapshot.
- Feedback MUST be copied into plain data before storage. Each field MUST be read at most once, and an inaccessible or invalid field MUST throw `TypeError` rather than let invalid data into a bucket.
- A registry MUST accept any non-empty string as a `messageKey` or `source`. The naming conventions in the errors spec bind packages in this repository, not applications, which register the keys their catalogs already have; tests hold the built-in presets to them.
