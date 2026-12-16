---
title: Overview
---

# WebAuthnKit

`@codenhub/webauthn` checks WebAuthn and passkey registrations and sign-ins on the server, on Web Crypto alone.

It builds the options the browser's `navigator.credentials.create()` and `.get()` take, runs every check the WebAuthn specification requires on the response the browser sends back, and returns the credential record to store. It stores nothing; the caller keeps the challenges and the credentials, as it keeps its users.

This version is partly built: registration works, and signing in is not built yet.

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

`verifyRegistration` takes the response as `credential.toJSON()` gives it, as any value, and runs the checks of WebAuthn Level 3 §7.1 on it: the credential type, the ID, the ceremony, challenge, origin and cross-origin use in the client data, the RP ID hash and flags in the authenticator data, and the public key against the algorithms offered. An attestation statement is accepted without being verified, and its format is recorded. A response that fails a check gives `{ ok: false, error: { issues } }`, naming the first check that failed and never a value from the response.

What the caller does itself:

- Keep the challenge with the session that asked for it, and delete it before checking, so it is used once.
- Refuse a registration whose credential ID is already stored.
- Store the credential record as it is: a plain JSON object.

## Imports

All public symbols are imported from `@codenhub/webauthn`; there are no public subpath exports.
