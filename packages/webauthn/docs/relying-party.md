---
title: The relying party
description: Configure the RP ID, origins and requirements once, and what each setting changes for your users.
order: 1
---

# The relying party

In WebAuthn's terms, your site is the _relying party_: it relies on the user's authenticator to prove who they are. `createRelyingParty` takes the few facts every check depends on, checks them once, and returns the object that builds options and checks responses. This page covers each setting and what changing it does.

## The smallest setup

```ts
import { createRelyingParty } from "@codenhub/webauthn";

export const rp = createRelyingParty({
  id: "example.com",
  name: "Example",
  origins: ["https://example.com"],
});
```

Create it once, when your server starts, and share it. A mistake in the configuration throws a `TypeError` right here, so a typo in an origin stops the deploy instead of failing every sign-in afterwards with a perfectly accurate `wrong_origin`.

The defaults are for passkeys: the user must be verified with a fingerprint, a face or a PIN, the credential must be discoverable so the user can sign in without typing a username, and the keys may use EdDSA, ES256 or RS256.

## `id`: the RP ID

The RP ID is the domain your credentials belong to, such as `example.com`. The authenticator stores it inside every credential it makes, and only hands that credential to pages on that domain or its subdomains. That binding is what makes a passkey useless on a phishing site.

- It is a bare domain in lowercase: no scheme, no port, no path, no trailing dot. An IP address is refused, since WebAuthn does not accept one.
- Every web origin you list must be the RP ID itself or a subdomain of it.
- **It cannot change later.** Every credential registered under `example.com` works only for `example.com`; moving to `example.org` makes all of them unusable, and every user registers again.

A site at `app.example.com` usually sets the RP ID to `example.com`, so the same passkeys also work on `www.example.com` and any other subdomain you add later. Choose the broadest domain you control and will keep.

`rp.id` gives the RP ID back.

## `name`

The site's name, such as `"Example"`. Some browsers show it while registering a passkey, and some password managers save it beside the passkey. It must not be empty.

## `origins`

Every origin a response may come from, written exactly as the browser serializes it: scheme, host, and a port only when it is not the default.

```ts
origins: ["https://example.com", "https://www.example.com", "http://localhost:5173"],
```

The browser writes the origin of the page that called it into every response, and the response is refused with `wrong_origin` unless that origin is listed exactly. So:

- `https://example.com/` with a trailing slash, `https://Example.com` and `https://example.com:443` are all refused when you create the relying party: none is how a browser writes an origin, so none would ever match.
- `https:` is required, except `http:` on `localhost` and its subdomains, for development. Browsers allow WebAuthn on `localhost` without TLS, and nowhere else.
- A web origin whose host is not the RP ID or a subdomain of it throws, since no browser would make a credential for it.
- **Android apps** sign in from an origin of the form `android:apk-key-hash:` followed by the SHA-256 hash of the app's signing certificate, in unpadded base64url. List it like any other origin. The hash must decode to 32 bytes, or creating the relying party throws.

For local development, list your local origin beside the real one, and set the RP ID to `localhost` in that environment: the RP ID has to match the host the page runs on.

## `topOrigins`: credentials inside an iframe

A page can call WebAuthn from inside an iframe that another site embeds, when that site allows it. The response then says so (`crossOrigin: true`) and names the page on top (`topOrigin`). Such a response is refused with `cross_origin` unless its top origin is listed:

```ts
topOrigins: ["https://shop.example.net"],
```

Top origins need not be under the RP ID, since the point is to be embedded by another site. They are written like `origins`, with `https:`, or `http:` on `localhost`. The default is none, which refuses every embedded call. Leave it that way unless you embed your sign-in on purpose: a page that frames yours can dress it up as anything.

## `userVerification`

Whether the authenticator must verify the user, with a fingerprint, a face or a PIN, rather than only check that someone touched it.

- `"required"`, the default, refuses a response without verification, with `user_not_verified`. Use it whenever the passkey is the only thing the user presents: without verification, a passkey proves only that someone is holding the device.
- `"preferred"` asks for verification and accepts a response without it. The result's `userVerified` reports what happened, so you decide, such as asking for a password too.
- `"discouraged"` asks the authenticator not to verify, and accepts either. Use it for a security key that is a second factor after a password, where a PIN prompt adds friction for little gain.

The value goes into the options the browser receives, so the browser and the server agree on what was asked.

## `residentKey`

Whether the credential must be discoverable. A discoverable credential is stored on the authenticator together with the account it belongs to, so the user can sign in without first telling you who they are: the browser lists their passkeys for your site, and the response names the account. Passkeys are discoverable by definition.

- `"required"`, the default, asks the browser for a discoverable credential, and the browser fails the registration when the authenticator cannot make one.
- `"preferred"` asks for one when the authenticator can make it.
- `"discouraged"` asks for a credential that is not discoverable, which a security key can make without spending one of its few storage slots.

The browser enforces this, not the server: a response does not prove whether the credential is discoverable. The registration result's `discoverable` reports what the browser said (see [Registration](registration.md)). A credential that is not discoverable can only sign in when you list it in `allow`, so the user has to be known first, such as by a username and password.

## `algorithms`

The signature algorithms you accept, most preferred first. The authenticator picks the first one it supports.

| Name        | COSE number | What it is                                                                   |
| ----------- | ----------- | ---------------------------------------------------------------------------- |
| `"EdDSA"`   | -8          | Ed25519 keys. Ed448 keys share this number and are refused as `invalid_key`. |
| `"Ed25519"` | -19         | The same Ed25519 keys under the newer, fully-specified name from RFC 9864.   |
| `"ES256"`   | -7          | ECDSA on the P-256 curve with SHA-256: most passkeys and security keys.      |
| `"RS256"`   | -257        | RSA PKCS #1 v1.5 with SHA-256, 2048 to 8192 bits: Windows Hello on many PCs. |

The default is `["EdDSA", "ES256", "RS256"]`, the order the specification uses in its examples. Leaving out `ES256` or `RS256` locks out authenticators that support nothing else, which is most of them for `ES256`, so change the list only for a reason. It must hold at least one algorithm, and none twice.

A credential's algorithm is recorded when it registers, and every later sign-in is checked with that algorithm, never one the response names. Removing an algorithm from the list later stops new registrations with it, and leaves existing credentials working.

## Security keys as a second factor

A site that signs in with a password and then asks for a security key sets the two requirements a passkey needs and a second factor does not:

```ts
export const secondFactor = createRelyingParty({
  id: "example.com",
  name: "Example",
  origins: ["https://example.com"],
  residentKey: "discouraged",
  userVerification: "discouraged",
});
```

Its sign-ins always list the user's credentials in `allow`, since the user is known from the password step. The same site can keep a second relying party with the defaults for passkeys; both read the same credential records.

## Mistakes that throw

Creating the relying party throws a `TypeError` for:

- An option it does not know, so a misspelled `userVerfication` fails instead of quietly keeping the default.
- An `id` that is not a lowercase domain.
- An empty `name`.
- An empty `origins`, or an origin that is not written as a browser writes it, uses `http:` outside `localhost`, is not under the RP ID, or is an Android origin without a 32-byte hash.
- An `algorithms` list that is empty, repeats an algorithm, or names one this package does not support.
- A `userVerification` or `residentKey` other than `"required"`, `"preferred"` or `"discouraged"`.

Next: [Registration](registration.md), adding the first passkey to an account.
