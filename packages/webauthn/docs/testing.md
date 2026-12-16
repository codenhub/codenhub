---
title: Testing
description: A software authenticator that registers and signs in without a browser, for your own tests.
order: 7
---

# Testing

A real passkey needs a browser, a device and a person with a finger, none of which run well in CI. `createAuthenticator`, from `@codenhub/webauthn/testing`, stands in for all three: it takes the options your relying party builds and returns the response the browser would send, signed with a key it made with Web Crypto. Your tests then run the same server code a real sign-in does.

## A registration and a sign-in

```ts
import { createRelyingParty, createUserHandle } from "@codenhub/webauthn";
import { createAuthenticator } from "@codenhub/webauthn/testing";

const rp = createRelyingParty({ id: "example.com", name: "Example", origins: ["https://example.com"] });
const user = { id: createUserHandle(), name: "ada@example.com", displayName: "Ada" };
const authenticator = createAuthenticator();

const registration = rp.registrationOptions({ user });
const registered = await rp.verifyRegistration(await authenticator.register(registration.options), {
  challenge: registration.challenge,
  userHandle: user.id,
});
if (!registered.ok) throw new Error(registered.error.issues[0].code);

const signIn = rp.authenticationOptions();
const signedIn = await rp.verifyAuthentication(await authenticator.signIn(signIn.options), {
  challenge: signIn.challenge,
  credential: registered.value.credential,
  userHandle: null, // a discoverable sign-in; a known user's handle otherwise
});
```

`register` acts as `navigator.credentials.create()` followed by `credential.toJSON()`, and `signIn` as `navigator.credentials.get()` followed by the same. `signIn` uses the newest credential the authenticator holds for the RP ID that the options allow, so one authenticator can hold credentials for several accounts and sites.

It keeps its credentials in memory for as long as the object lives.

## Options

By default it makes passkeys: discoverable, with the user verified, no signature counter, and not synced.

| Option         | Default                  | What it changes                                                                               |
| -------------- | ------------------------ | --------------------------------------------------------------------------------------------- |
| `verifiesUser` | `true`                   | `false` reports the user present but not verified, as a security key without a PIN does.      |
| `synced`       | `false`                  | `true` makes credentials backup eligible and backed up, as a password manager's passkeys are. |
| `counter`      | `false`                  | `true` keeps a signature counter starting at 1, as many security keys do.                     |
| `algorithms`   | all four                 | The algorithms it can make keys for. It takes the first one the options offer.                |
| `origin`       | `https://` and the RP ID | The origin the client data reports, such as a subdomain or `http://localhost:5173`.           |
| `discoverable` | `true`                   | `false` makes credentials as a security key used as a second factor does: see below.          |

## Security keys as a second factor

With `discoverable: false`, the authenticator makes credentials that are not stored on it, as a security key used after a password does. Such a credential signs in only when the options list it in `allow`, and the response leaves out the user handle, as a browser does. A discoverable sign-in, with no `allow`, rejects with `NotAllowedError`, since the browser would find nothing to offer.

```ts
const secondFactor = createRelyingParty({ ...settings, residentKey: "discouraged", userVerification: "discouraged" });
const key = createAuthenticator({ discoverable: false, verifiesUser: false });

const signIn = secondFactor.authenticationOptions({ allow: [credential] });
const result = await secondFactor.verifyAuthentication(await key.signIn(signIn.options), {
  challenge: signIn.challenge,
  credential,
  userHandle: account.webauthnUserHandle, // the account from the password step
});
```

The registration result's `discoverable` is `false` for its credentials.

## Testing refusals

A response is a plain object, so a test changes one member of it to check that your code refuses it:

```ts
const response = await authenticator.signIn(signIn.options);
const result = await rp.verifyAuthentication({ ...response, response: { ...response.response, signature: "AAAA" } }, { challenge: signIn.challenge, credential: registered.value.credential, userHandle: null });
expect(result).toMatchObject({ ok: false, error: { issues: [{ code: "bad_signature" }] } });
```

Other cases take an option or a changed record instead: an authenticator with `origin: "https://evil.example"` tests `wrong_origin`, and a sign-in checked against a record with a higher counter than the authenticator's, such as `{ ...credential, signCount: 1000 }`, tests `counter_regressed`.

## Errors it raises

Like a browser, it rejects with a `DOMException`:

- `register` with `InvalidStateError` when the options exclude a credential it holds, and with `NotSupportedError` when they offer none of its algorithms.
- `signIn` with `NotAllowedError` when it holds no credential the options allow.

## Not for production

It signs anything it is asked to, keeps its private keys in memory, and never asks anyone anything. That is exactly what a test wants and exactly what a server must never ship, so import it only from test code.

This is the last page. To go back over the flow, start again from [the overview](index.md).
