---
title: Sign-in
description: Check a sign-in against the stored credential record, for a discoverable passkey or a user you already know.
order: 4
---

# Sign-in

Signing in proves the user holds the private key of a credential you stored at registration. Your server sends a challenge, the authenticator signs it, and `verifyAuthentication` checks that signature with the stored public key, along with everything around it. This page covers the two ways a sign-in starts, finding the stored record, the checks, and what to store afterwards.

## Two kinds of sign-in

- **Discoverable:** you do not know who is signing in. The browser lists the user's passkeys for your site, the user picks one, and the response names the account through its user handle. This is the passkey sign-in, from a button or the browser's autofill.
- **Known user:** you already know the account, such as after a password step, and the options list that account's credentials. Security keys used as a second factor sign in this way, and so does any credential that is not discoverable.

## Step 1: the options

For a discoverable sign-in, ask for options without arguments:

```ts
const { options, challenge } = rp.authenticationOptions();
session.signIn = { challenge, expires: Date.now() + 5 * 60_000 };
return Response.json(options);
```

For a known user, list their credentials in `allow`, as their stored records or objects with an `id` and optional `transports`, and remember who they are:

```ts
const credentials = await db.credentials.listByUser(account.webauthnUserHandle);
const { options, challenge } = rp.authenticationOptions({ allow: credentials });
session.signIn = { challenge, userHandle: account.webauthnUserHandle, expires: Date.now() + 5 * 60_000 };
```

As with registration, the challenge is fresh, 32 random bytes, kept on the server for one use, and the options give the user five minutes. `authenticationOptions` throws a `TypeError` only when a listed credential has no valid ID.

A known-user sign-in that starts from a username can tell an attacker whether an account exists and which credentials it has, from whether `allow` is empty. When that matters, answer an unknown username the same way as a known one without credentials.

## Step 2: finding the record

The response says which credential signed it, but the record to check it against is in your database. `readAuthentication` reads the credential ID and user handle the response claims, without checking anything else, so you can look the record up:

```ts
const pending = session.signIn;
delete session.signIn; // one use, whatever happens next
if (pending === undefined || pending.expires < Date.now()) {
  return new Response("Start again", { status: 400 });
}

const body = await request.json();
const claimed = rp.readAuthentication(body);
if (!claimed.ok) {
  return new Response("Sign-in refused", { status: 400 });
}
const stored = await db.credentials.findById(claimed.value.credentialId);
if (stored === undefined) {
  return new Response("Sign-in refused", { status: 400 });
}
```

Nothing it returns is verified yet. Use the credential ID only for this lookup and the user handle not at all: they are whatever the request said, until step 3 says otherwise. A failed result here means the body is not a sign-in response, or its ID or user handle is malformed or too long.

When no record has that ID, refuse the sign-in. That happens in real life when a user deleted a passkey from your site but not from their password manager, which keeps offering it.

## Step 3: checking the response

```ts
const result = await rp.verifyAuthentication(body, {
  challenge: pending.challenge,
  credential: stored,
  userHandle: pending.userHandle ?? null, // null for a discoverable sign-in
});
if (!result.ok) {
  return new Response("Sign-in refused", { status: 400 });
}

await db.credentials.replace(result.value.credential);
signInAs(result.value.credential.userHandle);
```

It runs every step of WebAuthn Level 3 §7.2 that applies:

- The response is for the stored credential: its `id` and `rawId` agree and equal the record's `id`.
- **The account.** For a known user, the record must belong to the user handle you pass, or the sign-in fails with `credential_not_allowed`. For a discoverable sign-in, the response must carry a user handle equal to the record's, or it fails with `wrong_user`. A known user's response may leave the user handle out, and when it carries one, it must match.
- The client data: a sign-in rather than a registration, your challenge, a listed origin, and no embedding unless the top origin is listed.
- The authenticator data: your RP ID, the user present, the user verified when `userVerification` is `"required"`, and backup flags that make sense and agree with the record.
- The signature, over the authenticator data and the client data, with the public key and the algorithm stored at registration. The algorithm is never taken from the response.
- The signature counter, described below.

Pass the record exactly as you stored it. A record that is not one `verifyRegistration` or an earlier sign-in returned, such as one with a field missing or a public key that does not match its algorithm, throws a `TypeError`: that is a bug in your code or your store, not something a user sent.

After a success, sign in the account whose user handle is in the returned record, never one taken from the request.

`userHandle` is required, and `null` is a choice. Passing `null` makes the check a discoverable sign-in, which accepts any credential your lookup finds, including another account's, and trusts the response to name the account. For a known user that would let someone complete account A's second-factor step with account B's security key, so pass the user handle from the session, and the sign-in fails with `credential_not_allowed` when the credential belongs to anyone else. Leaving `userHandle` out throws a `TypeError`, so forgetting it fails your tests instead of your users.

## What to store afterwards

`result.value.credential` is the record updated by this sign-in: the new signature counter, the current backup state, and `uvInitialized` set once the user has been verified. Store it in place of the old one. Skipping this step works fine right up until the counter check refuses the next sign-in.

Two sign-ins with the same security key can run at once, such as in two tabs. To keep the newer counter, update the record only when its `signCount` is still the one you read, and treat a conflict as a failed sign-in.

`result.value.userVerified` says whether the user was verified in this sign-in. With `userVerification: "required"` it is always `true`; with `"preferred"` or `"discouraged"`, it is what you decide on, such as asking for a password when it is `false`. The record's `uvInitialized` tells you whether this credential has ever verified the user, so a credential that has can be required to keep doing it.

## The signature counter

Some authenticators, mostly hardware security keys, count their signatures and report the count with each one. A copy of the key would count separately, so a count that goes back is the specification's sign of a cloned authenticator. Synced passkeys keep no counter and report zero every time.

The rule, applied on every sign-in:

- Both the stored and the new counter are zero: fine. That is every synced passkey, every time.
- Otherwise the new counter must be greater than the stored one, or the sign-in fails with `counter_regressed`. That includes a zero after a stored non-zero counter, which is what a clone that keeps no counter would send.

When it fails, refuse the sign-in and treat the credential as suspect: tell the user, and consider disabling the credential until they register a new one. There is no option to accept it, since a server that warns and continues is only a server that signs in clones.

## Backup flags

A credential is _backup eligible_ when it can be synced, as passkeys in a password manager are, and _backed up_ when it currently is. Eligibility is fixed when the credential is made, so a sign-in that reports a different value than the record fails with `backup_eligibility_changed`: it comes from a different credential or a broken authenticator. The backup state may change, such as when the user turns on sync, and the updated record carries it.

Next: [The credential record](credential-record.md), every field you store.
