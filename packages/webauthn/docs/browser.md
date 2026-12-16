---
title: The browser side
description: The page code that passes the options to the browser and sends the response back, including autofill sign-in.
order: 3
---

# The browser side

This package runs on the server. On the page, the browser's own `PublicKeyCredential` API does the work, and the options and responses are already in the JSON form it reads and writes, so the page only carries them back and forth. This page shows that code for registration and sign-in, sign-in from the browser's autofill, and the errors the browser raises.

## Registering

```js
async function addPasskey() {
  const options = await fetch("/passkeys/register/options", { method: "POST" }).then((r) => r.json());

  const credential = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
  });

  const response = await fetch("/passkeys/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credential.toJSON()),
  });
  return response.ok;
}
```

`parseCreationOptionsFromJSON` turns the base64url strings in the options into the binary values `create()` wants, and `toJSON()` turns the credential back into strings that survive `JSON.stringify`. The body the server receives is exactly what `verifyRegistration` takes.

## Signing in with a button

```js
async function signInWithPasskey() {
  const options = await fetch("/passkeys/sign-in/options", { method: "POST" }).then((r) => r.json());

  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
  });

  const response = await fetch("/passkeys/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credential.toJSON()),
  });
  return response.ok;
}
```

When the options list no credentials, the browser shows every passkey the user has for your site and lets them pick one. When they list the account's credentials, it offers only those.

## Signing in from autofill

Passkeys can also appear in the browser's autofill menu on your username field, beside saved passwords, so a user who has one never has to look for a separate button. The browser calls this _conditional mediation_. Mark the field:

```html
<input type="text" name="username" autocomplete="username webauthn" />
```

and start a sign-in as soon as the page loads, which waits quietly until the user picks a passkey from the menu:

```js
const autofill = new AbortController();

async function startAutofillSignIn() {
  if (!(await PublicKeyCredential.isConditionalMediationAvailable?.())) {
    return;
  }
  const options = await fetch("/passkeys/sign-in/options", { method: "POST" }).then((r) => r.json());
  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    mediation: "conditional",
    signal: autofill.signal,
  });
  await fetch("/passkeys/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credential.toJSON()),
  });
}
```

The server side is an ordinary discoverable sign-in: `authenticationOptions()` with no `allow`. Two things are easy to miss:

- **Only one WebAuthn call runs at a time.** Before a button starts its own sign-in, call `autofill.abort()`, or the button's call fails.
- **The pending call holds a challenge.** It can wait for as long as the page stays open, longer than the options' five-minute timeout, so the challenge it carries may have expired on your server by the time the user picks a passkey. When the sign-in fails for that reason, fetch new options and start again.

## Errors the browser raises

`create()` and `get()` reject with a `DOMException`, and its `name` says why:

| `name`              | What happened                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `NotAllowedError`   | The user cancelled, the prompt timed out, or no passkey matched. The browser does not say which, on purpose, so offer to try again. |
| `InvalidStateError` | At registration: the authenticator already holds one of the `exclude` credentials. Tell the user this device already has a passkey. |
| `AbortError`        | Your code aborted the call, such as `autofill.abort()`.                                                                             |
| `SecurityError`     | The page is not on the RP ID or a subdomain of it, or not on `https:` (or `localhost`). A configuration mistake, not a user one.    |
| `NotSupportedError` | The authenticator supports none of the algorithms in the options.                                                                   |

None of these reach your server, since the request is never sent. Failures your server reports come from the checks described in [Issues](errors.md).

## Browsers without the JSON methods

`parseCreationOptionsFromJSON`, `parseRequestOptionsFromJSON` and `toJSON()` are part of WebAuthn Level 3, and older browsers lack them. Check before showing anything passkey-related:

```js
const passkeysSupported = typeof PublicKeyCredential !== "undefined" && typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function";
```

Where they are missing, the cheapest path is to hide the passkey option and keep the user's other ways to sign in. Supporting those browsers means converting every base64url field in the options to an `ArrayBuffer` and every `ArrayBuffer` in the credential back, field by field, which is exactly the work these three methods were added to end.

## TypeScript

The options this package builds are frozen, and their types say so with read-only arrays, where TypeScript's DOM types ask for mutable ones. Options read from a `fetch` response carry no type and need nothing. Code that keeps this package's types all the way to the browser, as a typed RPC client does, casts them, since the browser only reads them:

```ts
PublicKeyCredential.parseCreationOptionsFromJSON(options as PublicKeyCredentialCreationOptionsJSON);
PublicKeyCredential.parseRequestOptionsFromJSON(options as PublicKeyCredentialRequestOptionsJSON);
```

Next: [Sign-in](sign-in.md), checking what the browser sends back.
