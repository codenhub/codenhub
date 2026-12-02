---
title: Runtimes
description: Which implementation each runtime gets, the first call, Cloudflare Workers setup and CPU limits, browsers, the event loop, memory, and Unicode versions.
---

# Runtimes

This page covers what actually runs when you call `hash` or `verify` on each runtime, and what each one asks of you. The short version: the import is the same everywhere, the bytes are the same everywhere, and the differences are in setup, speed, and which thread does the work.

## What runs where

The package has three builds, and your runtime or bundler picks one through `package.json` export conditions. You never import them by path.

| Condition | Who picks it                                  | What it runs                                                                                        |
| --------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `workerd` | Cloudflare Workers bundlers, such as Wrangler | The WebAssembly core, imported as a separate `argon2.wasm` module.                                  |
| `node`    | Node.js, Bun, Deno                            | `node:crypto`'s native Argon2id when the runtime has a working one, the WebAssembly core otherwise. |
| default   | Browsers and their bundlers, everything else  | The WebAssembly core, compiled from bytes the JavaScript carries.                                   |

The WebAssembly core is about 26 KB, written for this package with no dependencies, and tested against RFC 9106's vectors, the reference implementation's, and Node.js's output for random inputs. Every build gives the same bytes for the same password, salt and cost, so where a hash was made does not matter, with one rare exception for runtimes of very different ages, covered under [Unicode versions](#unicode-versions).

The implementation is loaded on the first `hash` or `verify` call, not when the module is imported or the hasher is created, so that first call is a little slower than the rest: it compiles the WebAssembly core, or, on the `node` build when `node:crypto` has an `argon2`, runs the known-answer check described below instead. On Bun and Deno, which have none, the `node` build compiles the WebAssembly core without that check. Later calls reuse what it set up.

### Node.js

Node.js 26 has Argon2id in `node:crypto`, and the package uses it. It runs on Node.js's thread pool, so a sign-in does not block other requests while its hash is computed. On first use the package checks Node.js's implementation against a known answer, a tiny hash that takes well under a millisecond, and falls back to the WebAssembly core if the answer is wrong, which no released Node.js does. A function named `argon2` is only a claim; one known answer is a cheap way to catch a false one, though not proof that every other answer is right.

### Bun and Deno

Bun and Deno answer to the `node` condition, so they get the same build as Node.js, but neither has `argon2` in `node:crypto` at the time of writing: Bun 1.3 and Deno 2.9 do not. The package detects that and uses the WebAssembly core. If either adds a native Argon2id, the package starts using it once it passes the known-answer check, with no change on your side.

### Cloudflare Workers

Workers does not compile WebAssembly from bytes at run time; it runs only modules uploaded with the Worker. The `workerd` build therefore imports `argon2.wasm` as a module, and your bundler has to upload it as one. Wrangler does both by default: it resolves the `workerd` condition, and its default rules upload any imported `.wasm` file as a compiled module. A Worker needs no configuration beyond importing the package:

```ts
import { createPasswordHasher } from "@codenhub/crypto";

const passwords = createPasswordHasher();

export default {
  async fetch(request: Request): Promise<Response> {
    const { password } = await request.json<{ password: string }>();
    const hashed = await passwords.hash(password);
    return Response.json({ ok: hashed.ok });
  },
};
```

A bundler that ignores the `workerd` condition picks the default build instead, and the first `hash` or `verify` call rejects with a `CompileError` from Workers. If you see that, configure the bundler to resolve the `workerd` condition and to keep `.wasm` imports as modules.

> **CPU time.** On a deployed Worker, one hash takes about 50 to 75 ms of CPU time at the median and about 75 to 155 ms at the 95th percentile, depending on the configuration, and the slowest request seen took 211 ms, at the default cost and at every other cost OWASP recommends, since they all do about the same work. The Workers Free plan allows 10 ms of CPU time per request, so password hashing is expected not to fit on it, and the package will not go lower. Use a paid plan, whose default limit of 30 seconds per request leaves ample room. A request over its plan's CPU limit fails with Cloudflare's error 1102 rather than a result from this package.

Memory counts too. A Worker isolate has 128 MB, WebAssembly included. The core's memory grows to fit the largest hash it has computed and never shrinks, and it is shared by every request the isolate serves. With the default `maxMemory` of 64 MiB that is at most a little over 64 MiB for the core, whatever stored hash comes in. Raising `maxMemory` above that is possible but leaves less room for the rest of your Worker, and a limit near 128 MB lets a single stored hash run the isolate out of memory.

### Browsers

The default build compiles the WebAssembly core from bytes it carries, so it works with any bundler, or none, with no file to copy or serve. It needs WebAssembly with SIMD, which Chrome 91, Firefox 89 and Safari 16.4 and later have.

A page with a Content Security Policy must allow compiling WebAssembly with `'wasm-unsafe-eval'` in `script-src`. Without it, `hash` and `verify` reject with the browser's `CompileError`. A page keeps the policy it was loaded with, so fixing the policy takes effect when the page is loaded again. The package does not remember the failure: the next call on a page served with the fixed policy compiles the core.

Hashing in a browser is unusual, since the server must hash whatever it stores anyway; hashing on the client first does not replace that. It fits apps that run entirely in the browser, such as an offline app that guards local data with a password.

## The event loop

Outside Node.js, the WebAssembly core runs on the thread that calls it. At the default cost, a hash holds that thread for about a tenth of a second, during which nothing else on it runs:

- On a server, Bun or Deno, that is a tenth of a second during which other requests on the same process wait. Run more processes, or keep the cost in mind when sizing them.
- In a Worker, each request already has its own CPU time, so this is only the CPU cost above.
- In a browser page, it is a visible freeze, long enough for someone to click the button a second time. Call the hasher from a Web Worker instead of the page.

Calls never overlap inside the core: concurrent calls run one after another, each to completion.

## What the package cannot wipe

The WebAssembly core zeroes the password, every block of its working memory, and the stack it used before each call returns, and the package zeroes its own copies of the password's bytes and the derived key. It cannot do the same for JavaScript strings: the password you pass in is a string, strings cannot be overwritten, and the engine frees them whenever it chooses. The same holds for the request body it came from. This is true of every password-handling library in JavaScript, and is why the package's wiping is best effort, not a guarantee. If memory disclosure is in your threat model, keep the process that handles passwords small and short-lived.

## Unicode versions

Passwords are normalized to NFKC with the runtime's `String.prototype.normalize`, which follows the Unicode version the runtime was built with. Characters assigned in a newer Unicode version than a runtime knows are left as they are by that runtime, and a newer runtime may normalize them. In practice this concerns characters added to Unicode recently that also have a compatibility mapping, almost never found in passwords, and only when two runtimes of very different ages check the same hash. If a user reports that a password works on one of your runtimes and not on another, this is one cause to rule out, right after checking that both runtimes read the same database.

This is the end of the reading path. The [API reference](reference/index.md) lists every export with its signature, and [Issues](errors.md) is the page to keep open while you write the error handling.
