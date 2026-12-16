---
title: Overview
---

# WebAuthnKit

`@codenhub/webauthn` checks WebAuthn and passkey registrations and sign-ins on the server, on Web Crypto alone.

It builds the options the browser's `navigator.credentials.create()` and `.get()` take, runs every check the WebAuthn specification requires on the response the browser sends back, and returns the credential record to store. It stores nothing; the caller keeps the challenges and the credentials, as it keeps its users.

This version is experimental: registration and sign-in work, and the API may change before a first release.

## Setup

### Installation

```sh
pnpm add @codenhub/webauthn
```

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto: Cloudflare Workers, Deno or Bun.
- ESM-aware package resolution.
- No runtime dependencies.

## Registration

`createRelyingParty` takes the RP ID, the site's name and every origin a response may come from, and checks them once. `registrationOptions` builds the options for `PublicKeyCredential.parseCreationOptionsFromJSON()` with a fresh 32-byte challenge. The defaults are for passkeys: a discoverable credential and user verification required, no attestation, and the algorithms EdDSA, ES256 and RS256.

The options are frozen, and their types say so with read-only arrays, where TypeScript's DOM types ask for mutable ones. Options read from a `fetch` response carry no type and need nothing, but code that keeps this package's type all the way to the browser, as a typed RPC client does, casts them: `parseCreationOptionsFromJSON(options as PublicKeyCredentialCreationOptionsJSON)`, and `PublicKeyCredentialRequestOptionsJSON` for sign-in. The browser only reads them.

`verifyRegistration` takes the response as `credential.toJSON()` gives it, as any value, and runs the checks of WebAuthn Level 3 §7.1 on it: the credential type, the ID, the ceremony, challenge, origin and cross-origin use in the client data, the RP ID hash and flags in the authenticator data, and the public key against the algorithms offered. An attestation statement is accepted without being verified, and its format is recorded. A response that fails a check gives `{ ok: false, error: { issues } }`, naming the first check that failed and never a value from the response.

What the caller does itself:

- Keep the challenge with the session that asked for it, and delete it before checking, so it is used once.
- Refuse a registration whose credential ID is already stored.
- Store the credential record as it is: a plain JSON object.

## Sign-in

`authenticationOptions` builds the options for `PublicKeyCredential.parseRequestOptionsFromJSON()` with a fresh challenge. Without `allow`, the sign-in is discoverable: the user picks a passkey, including from the browser's autofill. With `allow`, the user is already known, and only their credentials are offered.

`readAuthentication` reads the credential ID and user handle the response claims, unverified, to find the stored credential record. `verifyAuthentication` then runs the checks of WebAuthn Level 3 §7.2 on the response against that record: the credential and its owner, the ceremony, challenge, origin and cross-origin use, the RP ID hash and flags, backup eligibility against the stored value, and the signature, with the algorithm recorded at registration. It returns the updated record, with its counter, backup state and `uvInitialized`, and whether the user was verified.

A signature counter that does not move forward fails with `counter_regressed`, the specification's sign of a cloned authenticator, including a zero after a stored non-zero counter. Synced passkeys keep no counter and report zero every time, which is never refused.

What the caller does itself:

- Keep the challenge with the session that asked for it, and delete it before checking, so it is used once.
- Look the credential record up by the claimed credential ID, and refuse the sign-in when there is none.
- When the user was known before signing in, pass their user handle as `userHandle`, so a credential of another account is refused.
- Store the updated record in place of the old one, and sign in the account whose user handle it holds.

## Testing

`createAuthenticator` in `@codenhub/webauthn/testing` is a software authenticator for your own tests: it registers and signs in from the options the relying party builds, as a browser with a platform authenticator would, and returns the response `credential.toJSON()` gives. It signs whatever it is asked to, so it is for tests only.

```ts
import { createAuthenticator } from "@codenhub/webauthn/testing";

const authenticator = createAuthenticator();
const registration = rp.registrationOptions({ user });
const registered = await rp.verifyRegistration(await authenticator.register(registration.options), {
  challenge: registration.challenge,
  userHandle: user.id,
});

const signIn = rp.authenticationOptions();
const response = await authenticator.signIn(signIn.options); // the newest credential it holds for the RP ID
```

By default it makes passkeys: discoverable, with the user verified, no signature counter, and not synced. `verifiesUser: false`, `synced: true` and `counter: true` change that, `algorithms` limits the keys it makes, and `origin` changes the origin it reports, which is `https://` and the RP ID otherwise. Like a browser, `register` rejects with a `DOMException` named `InvalidStateError` when the options exclude a credential it holds, and `signIn` with one named `NotAllowedError` when it holds no credential the options allow. A response is a plain object, so a test can change any member of it to check a refusal.

## Imports

| Import                       | What it is for                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@codenhub/webauthn`         | `createRelyingParty` and `createUserHandle`, with the options, result, issue and credential record types.                          |
| `@codenhub/webauthn/testing` | `createAuthenticator`, a software authenticator for tests, with its options and the response types it returns. Not for production. |
