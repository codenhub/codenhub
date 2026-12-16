---
title: Registration
description: Add a passkey to an account, from the user handle and options to the credential record you store.
order: 2
---

# Registration

Registration adds a credential to an account: the authenticator makes a new key pair, and your server checks the response and keeps the public key. This page walks through it on the server, for a user who is already signed in, such as one adding a passkey from their account settings or right after signing up. [The browser side](browser.md) shows the page's half.

It takes two requests. The first returns options; the second sends the response back.

## The user handle

Every account that has credentials needs a _user handle_: a random ID the authenticator stores beside the credential, and hands back at sign-in to say which account the passkey belongs to. Make one per account with `createUserHandle`, the first time the account registers a credential, and keep it on the account for good:

```ts
import { createUserHandle } from "@codenhub/webauthn";

const userHandle = account.webauthnUserHandle ?? createUserHandle();
```

It is 64 random bytes in base64url. Do not use the account's database ID, email address or username instead: the authenticator keeps the user handle, and may show it to anyone holding the device. It never changes, since every credential of the account carries the same one.

## Step 1: the options

```ts
const { options, challenge } = rp.registrationOptions({
  user: { id: userHandle, name: account.email, displayName: account.name },
  exclude: await db.credentials.listByUser(userHandle),
});

session.registration = { challenge, userHandle, expires: Date.now() + 5 * 60_000 };
return Response.json(options);
```

- `user.id` is the user handle, `user.name` tells the user's accounts apart in the browser's prompts, usually the email address, and `user.displayName` is the name they go by, which may be empty.
- `exclude` lists the account's credentials already registered, as their stored records or any objects with an `id` and optional `transports`. The browser then refuses to register a second credential on an authenticator that already holds one, which keeps a user from collecting three identical passkeys for the same password manager. Leave it out for an account with none.
- `options` is the JSON the browser's `PublicKeyCredential.parseCreationOptionsFromJSON()` takes. Send it as it is.
- `challenge` is a fresh random 32-byte value, in base64url, that is also inside `options`. Keep it on the server, with the session that asked for it. The user handle goes with it, since step 2 needs both.

The options give the user five minutes (`timeout: 300000`). Expire the stored challenge on about the same schedule: the package does not know when you made it.

Both values come back frozen. `registrationOptions` throws a `TypeError` when the user handle is not one from `createUserHandle`, the name is empty, or an excluded credential has no valid ID: those are mistakes in the calling code, not in anything a user sent.

## Step 2: checking the response

The browser sends back the credential as `credential.toJSON()` gives it. Pass the parsed request body to `verifyRegistration` as it is, whatever it holds:

```ts
const pending = session.registration;
delete session.registration; // one use, whatever happens next
if (pending === undefined || pending.expires < Date.now()) {
  return new Response("Start again", { status: 400 });
}

const result = await rp.verifyRegistration(await request.json(), {
  challenge: pending.challenge,
  userHandle: pending.userHandle,
});
if (!result.ok) {
  return new Response("Registration refused", { status: 400 });
}

const { credential } = result.value;
if (await db.credentials.findById(credential.id)) {
  return new Response("Registration refused", { status: 400 });
}
await db.credentials.insert(credential);
await db.accounts.update(account.id, { webauthnUserHandle: pending.userHandle });
```

Delete the challenge before checking, not after a success. A challenge that survives a failed attempt can be tried again, and a challenge is only worth anything because it is used once.

`verifyRegistration` takes the response as `unknown`, so a body that is not a registration response at all is just another failed result. It runs every step of WebAuthn Level 3 §7.1 that applies:

- The credential's type, and that its `id` and `rawId` agree.
- The client data: a registration rather than a sign-in, your challenge, a listed origin, and no embedding unless the top origin is listed in `topOrigins`.
- The authenticator data: your RP ID, the user present, the user verified when `userVerification` is `"required"`, and backup flags that make sense together.
- The new credential: its ID matches the response's, its key uses an algorithm you offered, and the key is valid for that algorithm.

The first check that fails gives `{ ok: false, error: { issues } }`. [Issues](errors.md) lists every code, what causes it and what to do. Telling the user "Registration refused" and logging the code is usually right: most failures are a stale page, a cancelled prompt in another tab, or someone poking at your API.

It throws a `TypeError` only when `expected` does not hold a challenge and a user handle in the form `registrationOptions` makes them, which is a bug in your code.

## What you store

`result.value.credential` is the [credential record](credential-record.md): a frozen, plain JSON object with the credential ID, the public key, and what the authenticator reported about itself. Store it as it is, in a JSON column or as separate columns, and look it up by `id` at sign-in. It also needs to be findable by `userHandle`, to list an account's credentials.

Two checks are yours, since they need your database:

- **Refuse a credential ID you already store**, as the example does, whether it belongs to this account or another. A real authenticator never makes the same ID twice, so a repeat is someone replaying a credential.
- **Register only to the account in the session.** The user handle you pass comes from the session, never from the request.

## Discoverable or not

`result.value.discoverable` is `true` or `false` when the browser reported whether the credential is discoverable, through the `credProps` extension the options ask for, and `undefined` when it did not say. With the default `residentKey: "required"` the browser already refused anything else, so it matters for `"preferred"`, when you might want to know that this credential can sign in only after the user gives their username.

## Attestation

Attestation is the authenticator proving its make and model with a certificate. The options ask for none (`attestation: "none"`), and most browsers then strip any statement the authenticator made. A few clients pass one through anyway. This package accepts such a statement without checking it, as if there were none, and records its format in `attestationFormat`. A format outside WebAuthn's registry fails with `unsupported_attestation`.

The record's `aaguid` names the authenticator model, such as a particular password manager, and is useful for showing "iCloud Keychain" next to a passkey in account settings. Without verified attestation it is a claim, not a fact: any authenticator can send any AAGUID, so never base a security decision on it.

Next: [The browser side](browser.md), the code on the page that runs between these two steps.
