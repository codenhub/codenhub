---
title: Overview
description: What WebAuthnKit does on the server, how a passkey sign-in works, and the order to read these pages in.
---

# Passkeys, checked on the server

`@codenhub/webauthn` (WebAuthnKit) is the server half of WebAuthn, the browser standard behind passkeys and security keys. It builds the options the browser needs to make or use a credential, checks the response the browser sends back with every step the WebAuthn specification requires, and gives you a small JSON record to store. It runs on Web Crypto alone, so the same code works on Node.js, Cloudflare Workers, Deno and Bun.

The checks are the reason it exists. Registering a credential and verifying a sign-in are about twenty steps each in [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/), over JSON, CBOR, COSE keys and three signature formats, and skipping any one of them quietly opens an account. None of them fails loudly when it is missing: a server that forgets to check the origin still signs people in, including people on someone else's page.

It stores nothing. Challenges, credentials and accounts live in your database, as they already do for passwords, and the package tells you what to keep and when.

## How a passkey sign-in works

A passkey is a key pair. The private key stays on the user's device, or in their password manager, which syncs it between their devices; your server keeps only the public key. Signing in is the server sending a random challenge, the device signing it after the user unlocks it with a fingerprint, a face or a PIN, and the server checking that signature with the public key it stored. Nothing secret ever crosses the network, which is why there is nothing to phish.

Both ceremonies, as the specification calls them, have the same shape:

1. **The server makes options** with a fresh challenge, keeps the challenge, and sends the options to the browser.
2. **The browser asks the authenticator**, the device or password manager holding the keys, and the user approves.
3. **The browser sends the response back**, and the server checks it against the challenge it kept.

Registration makes a new key pair and gives the server its public key. Sign-in uses an existing one and proves the user holds it. This package does steps 1 and 3; the browser's own API does step 2, and [The browser side](browser.md) shows the few lines it takes.

## Reading path

Read in this order the first time. Each page builds on the one before, around one running example: a site at `example.com` adding passkeys to its accounts.

1. [The relying party](relying-party.md): the one object you configure, with your domain, origins and requirements, and what each setting changes.
2. [Registration](registration.md): adding a passkey to an account, from the options to the record you store.
3. [The browser side](browser.md): the code on the page that calls the authenticator, including sign-in from the browser's autofill.
4. [Sign-in](sign-in.md): checking a sign-in against the stored record, for a user you know and for one the passkey names.
5. [The credential record](credential-record.md): every field you store, what it means, and how to keep it.
6. [Issues](errors.md): every way a response is refused, what each code means, and the mistakes that throw instead.
7. [Testing](testing.md): a software authenticator, so your tests register and sign in without a browser.

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto: Cloudflare Workers, Deno or Bun. The tests run on Node.js and on workerd, the Cloudflare Workers runtime; Deno and Bun are expected to work but are not tested.
- ESM-aware package resolution.
- No runtime dependencies.

## Setup

```sh
pnpm add @codenhub/webauthn
```

| Import                       | What it is for                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `@codenhub/webauthn`         | `createRelyingParty` and `createUserHandle`, with the options, result, issue and credential record types.                          |
| `@codenhub/webauthn/testing` | `createAuthenticator`, a software authenticator for tests, with its options and the response types it returns. Not for production. |

## What it does not do

- **It does not verify attestation.** Attestation is the authenticator vouching for its own make and model with a certificate. A site that accepts any passkey, as passkeys are meant to be used, has no use for it, and the options this package builds ask for none. When a browser passes a statement along anyway, it is accepted without being checked, and the record notes its format. A site that must allow only specific hardware, such as the security keys a company issues, needs a library that checks certificate chains and the FIDO Metadata Service.
- **It supports four algorithms:** ES256, EdDSA, Ed25519 and RS256. Those cover the passkey providers and security keys in use today. A key in any other algorithm, such as ES384, is refused at registration with `unsupported_algorithm`.
- **It supports one extension**, `credProps`, which reports whether a new credential is discoverable. Others, such as `prf` for deriving encryption keys from a passkey, are not supported; their results in a response are ignored.
- **It keeps no state.** Expiring challenges, using each one once, rate limiting, sessions and account recovery are yours. The pages say where each one fits.
- **It has no browser code.** The browser's own `PublicKeyCredential` API is the client, and [The browser side](browser.md) shows how to call it.

Start with [The relying party](relying-party.md).
