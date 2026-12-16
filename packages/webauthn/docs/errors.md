---
title: Issues
description: The failed result, every issue code with what causes it and what to do, the size limits, and the mistakes that throw.
order: 6
---

# Issues

Everything that reads a response the browser sent returns a result instead of throwing. Responses arrive over the network, from pages you do not control, so a broken or forged one is an ordinary event to handle, not an exception. This page describes the failed result, lists every issue code, gives the size limits, and lists the mistakes in your own code that throw instead.

## The failed result

```ts
const result = await rp.verifyAuthentication(body, { challenge, credential, userHandle: null });
if (!result.ok) {
  const [issue] = result.error.issues;
  log.warn("passkey sign-in refused", { code: issue.code, path: issue.path });
}
```

A result is `{ ok: true, value }` or `{ ok: false, error: { issues } }`, the same shape as the other `@codenhub` packages. `issues` is never empty, and holds the first check that failed: the checks run in order and stop there. Each issue has:

- `code`: which check failed, from the list below. Branch on it rather than on any message.
- `path`: where in the response, such as `["response", "clientDataJSON"]`, or absent when the issue is about the response as a whole.
- `params`: facts from this package's limits, such as `{ maximum: 4096 }` on `too_large`, or absent.

**An issue never holds a value from the response.** No challenge, origin, credential ID, user handle or key appears in it, so issues are safe to log as they are. It names the check that failed, not what the response claimed.

Results and their values are frozen.

## What to tell the user

Almost nothing. "Sign-in refused, please try again" covers every code. The details help an attacker more than a user, and the user can act on none of them, with two exceptions: `wrong_challenge` usually means the page sat open too long, so offer a fresh start, and `counter_regressed` deserves a message to the account owner through another channel (see [Sign-in](sign-in.md#the-signature-counter)).

Log the code. A sudden run of `wrong_origin` after a deploy is your configuration; a steady trickle of `bad_signature` is someone else's hobby.

## Codes

A minor release may add a code when a new check needs its own name; an existing code never changes meaning. Treat a code you do not know as a failure like any other.

### The response's form

| Code                     | Cause and fix                                                                                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `malformed`              | The body is not a response of the expected kind, or a part of it cannot be read: base64url that is not canonical, client data that is not a JSON object or repeats a key, CBOR that is not well formed, authenticator data with missing or extra bytes. Send `credential.toJSON()` as it is. |
| `too_large`              | A part of the response is over its limit (see [Limits](#limits)). `params.maximum` gives the limit in bytes when the part was refused before decoding it.                                                                                                                                    |
| `wrong_credential_type`  | `type` is not `"public-key"`.                                                                                                                                                                                                                                                                |
| `credential_id_mismatch` | `id` and `rawId` disagree, or, at registration, the new credential's ID differs from `rawId`.                                                                                                                                                                                                |

### Client data

| Code              | Cause and fix                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrong_ceremony`  | A sign-in response sent to registration, or the reverse. Usually two endpoints mixed up on the page.                                                                                        |
| `wrong_challenge` | The challenge is not the one you passed. A stale page, a second tab that replaced the session's challenge, or a replayed response. Start again with fresh options.                          |
| `wrong_origin`    | The page's origin is not in `origins`. After a deploy, compare it with your list character by character; the browser writes it as scheme, host, and a port only when it is not the default. |
| `cross_origin`    | The call came from inside an iframe, or named a top-level page, whose origin is not in `topOrigins`.                                                                                        |

### Authenticator data

| Code                | Cause and fix                                                                                                                                                                                                                                  |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wrong_rp_id`       | The credential is for another RP ID. The page passed a different `rp.id` or `rpId` than this relying party's, or the response came from somewhere else.                                                                                        |
| `user_not_present`  | The authenticator did not confirm a user was there. Real authenticators always do in a normal ceremony.                                                                                                                                        |
| `user_not_verified` | `userVerification` is `"required"` and the user was not verified, such as with a security key that has no PIN set. The user sets one up, or you relax the requirement on purpose (see [The relying party](relying-party.md#userverification)). |
| `invalid_flags`     | The flags contradict each other: backed up but not backup eligible, or, at sign-in, the flag that says a new credential was made.                                                                                                              |

### The credential's key, at registration

| Code                      | Cause and fix                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsupported_algorithm`   | The key uses an algorithm this package does not support. The browser should have refused it, since the options do not offer it.                                                                                                                                                                                                           |
| `algorithm_not_offered`   | The key uses a supported algorithm that your `algorithms` list does not include.                                                                                                                                                                                                                                                          |
| `invalid_key`             | The key does not fit its algorithm: the wrong key type or curve, an EC point that is not on the curve, an Ed448 key, an RSA modulus outside 2048 to 8192 bits, or an RSA exponent that is even, below 3, or over 4 bytes. Cloudflare Workers also refuses RSA exponents other than 3, 17 and 65537, which real authenticators do not use. |
| `unsupported_attestation` | The attestation statement's format is not one WebAuthn defines.                                                                                                                                                                                                                                                                           |

### The stored credential, at sign-in

| Code                         | Cause and fix                                                                                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `credential_not_allowed`     | The response is for another credential than the record you passed, or the record belongs to another account than the `userHandle` you passed. Check the lookup.       |
| `wrong_user`                 | The response's user handle is not the record's, or a discoverable sign-in's response carries none.                                                                    |
| `backup_eligibility_changed` | The response's backup eligibility differs from the record's, which never changes for a real credential.                                                               |
| `bad_signature`              | The signature does not verify with the stored public key. A forged response, or a record that belongs to another credential.                                          |
| `counter_regressed`          | The signature counter did not move forward (see [Sign-in](sign-in.md#the-signature-counter)). A sign of a cloned authenticator: refuse it and warn the account owner. |

## Limits

Every part of a response is checked against its limit before it is decoded, so an oversized response fails quickly and cheaply. A real registration with no attestation is a few hundred bytes, so these leave plenty of room.

| Part                            | Limit                     |
| ------------------------------- | ------------------------- |
| `clientDataJSON`                | 4096 bytes                |
| `authenticatorData`             | 4096 bytes                |
| `attestationObject`             | 16384 bytes               |
| `signature`                     | 1024 bytes                |
| Credential ID                   | 1023 bytes, and not empty |
| User handle                     | 64 bytes                  |
| Nesting in client data and CBOR | 8 levels                  |
| `transports` kept in the record | 8, of up to 32 characters |

Transports over those limits are dropped rather than failing the registration, since they are only hints.

## Mistakes that throw

A `TypeError` means a bug in your code or your store, not a bad response, so it is thrown as early as possible instead of returned:

- `createRelyingParty` with an invalid or unknown option (see [The relying party](relying-party.md#mistakes-that-throw)).
- `registrationOptions` with a user handle that is not one from `createUserHandle`, an empty `user.name`, a `displayName` that is not a string, or an `exclude` entry without a valid ID.
- `authenticationOptions` with an `allow` entry without a valid ID.
- `verifyRegistration` without a challenge from `registrationOptions` and a valid user handle.
- `verifyAuthentication` without a challenge from `authenticationOptions`, without a `userHandle` (pass `null` for a discoverable sign-in), with one that is not valid base64url, or with a credential record that is not as the package returned it.

Next: [Testing](testing.md), checking all of this without a browser.
