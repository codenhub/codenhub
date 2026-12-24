# @codenhub/webauthn

WebAuthnKit checks WebAuthn and passkey registrations and sign-ins on the server. It builds the options the browser takes, runs every check the WebAuthn specification requires on the response the browser sends back, and returns the credential to store, on Web Crypto alone, so the same code runs on Node.js, Cloudflare Workers, Deno and Bun.

> **Experimental:** Registration and sign-in are complete, checked against the WebAuthn test vectors and `@simplewebauthn/server`, and [Symbolon](https://github.com/codenhub/symbolon/issues/146) has built on them in a trial, but no application runs them in production yet, and responses from real authenticators are checked only for the ones recorded in the tests. The API may change if production use finds something it cannot do; credential records stored now stay readable.

## Installation

```sh
pnpm add @codenhub/webauthn
```

## Usage

Configure the relying party once. A mistake in the configuration, such as an origin outside the RP ID, throws a `TypeError` here rather than failing every response later.

```ts
import { createRelyingParty, createUserHandle } from "@codenhub/webauthn";

const rp = createRelyingParty({
  id: "example.com",
  name: "Example",
  origins: ["https://example.com"],
});
```

Register a passkey in two requests. The first builds the options for the browser:

```ts
const userHandle = createUserHandle(); // once per account, stored on it
const { options, challenge } = rp.registrationOptions({
  user: { id: userHandle, name: "ada@example.com", displayName: "Ada" },
  exclude: storedCredentials, // the user's credential records, if any
});
// Keep `challenge` with the session, and send `options` to the browser.
```

The browser creates the credential and sends it back:

```ts
const credential = await navigator.credentials.create({
  publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
});
await fetch("/register", { method: "POST", body: JSON.stringify(credential.toJSON()) });
```

The second request checks the response and returns the record to store:

```ts
const result = await rp.verifyRegistration(body, { challenge, userHandle });
if (!result.ok) {
  // result.error.issues[0].code names the check that failed, such as "wrong_origin".
  return;
}
// Refuse the registration if result.value.credential.id is already stored, then store the record.
await saveCredential(result.value.credential);
```

Delete the challenge before checking, so it is used once.

Sign in in two requests as well. Without `allow`, the user picks a passkey, including from the browser's autofill:

```ts
const { options, challenge } = rp.authenticationOptions();
// Keep `challenge` with the session, and send `options` to the browser.
```

```ts
const credential = await navigator.credentials.get({
  publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
});
await fetch("/sign-in", { method: "POST", body: JSON.stringify(credential.toJSON()) });
```

The response names its credential, so read that first to find the stored record, then check the response against it:

```ts
const claimed = rp.readAuthentication(body); // unverified: only for the lookup
if (!claimed.ok) return;
const stored = await findCredential(claimed.value.credentialId);
if (stored === undefined) return;

const result = await rp.verifyAuthentication(body, { challenge, credential: stored, userHandle: null });
if (!result.ok) return;
// Store the updated record, with its new counter, and sign in the account that owns it.
await saveCredential(result.value.credential);
```

When the user is known before signing in, pass their credentials as `allow`, and their user handle as `userHandle` to `verifyAuthentication` instead of `null`, so a credential of another account is refused.

For your own tests, `createAuthenticator` in `@codenhub/webauthn/testing` registers and signs in without a browser.

## Documentation

- [Documentation overview](docs/index.md): what the package does and the order to read the pages in
- [The relying party](docs/relying-party.md): the RP ID, origins and requirements
- [Registration](docs/registration.md) and [Sign-in](docs/sign-in.md): both ceremonies on the server
- [The browser side](docs/browser.md): the page code, including autofill sign-in
- [The credential record](docs/credential-record.md): what you store
- [Issues](docs/errors.md): every issue code, the size limits, and what throws
- [Testing](docs/testing.md): a software authenticator for your tests

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto: Cloudflare Workers, Deno or Bun.
- ESM-aware package resolution.
- No runtime dependencies.

## License

Licensed under [Apache-2.0](LICENSE).
