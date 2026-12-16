---
title: The credential record
description: Every field of the record you store, what it means, and how to keep it across releases.
order: 5
---

# The credential record

The credential record is what your database keeps for each registered credential: a plain JSON object that `verifyRegistration` returns, and every successful sign-in returns updated. It is the only thing that carries a credential from registration to sign-in, so this page covers each field, which ones you may use and how, and how the record holds up over time.

## An example

```json
{
  "id": "x3RmT8Pq0yVfQ2Wl5kGz4A",
  "publicKey": "pQECAyYgASFYIJ3m…",
  "algorithm": -7,
  "userHandle": "Gv7pN0c…",
  "signCount": 0,
  "transports": ["hybrid", "internal"],
  "uvInitialized": true,
  "backupEligible": true,
  "backupState": true,
  "aaguid": "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4",
  "attestationFormat": "none"
}
```

## The fields

| Field               | What it is                                                                                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | The credential ID, in base64url, at most 1023 bytes. Unique: look the record up by it at sign-in.                                                                                                                                       |
| `publicKey`         | The public key, as the COSE key the authenticator sent, unchanged, in base64url.                                                                                                                                                        |
| `algorithm`         | The key's COSE algorithm number: `-7` (ES256), `-8` (EdDSA), `-19` (Ed25519) or `-257` (RS256). Every sign-in is checked with it.                                                                                                       |
| `userHandle`        | The user handle of the account the credential belongs to, in base64url. Index it, to list an account's credentials.                                                                                                                     |
| `signCount`         | The authenticator's signature counter, from 0 to 2³² − 1. It stays 0 for authenticators that keep no counter, as synced passkeys do.                                                                                                    |
| `transports`        | How the browser can reach the authenticator, such as `"internal"`, `"usb"`, `"nfc"`, `"ble"` or `"hybrid"` (a phone, through a QR code). Hints the browser uses to offer the right prompt; values it does not know are kept. At most 8. |
| `uvInitialized`     | Whether the user has been verified, at registration or any sign-in since. Once `true`, it stays `true`.                                                                                                                                 |
| `backupEligible`    | Whether the credential can be synced or backed up. Fixed for the life of the credential.                                                                                                                                                |
| `backupState`       | Whether it was backed up when last used. Updated by every sign-in.                                                                                                                                                                      |
| `aaguid`            | The authenticator model's ID, as a UUID, or all zeros when it gives none. Unverified.                                                                                                                                                   |
| `attestationFormat` | The format of the attestation statement, usually `"none"`. Recorded, not verified.                                                                                                                                                      |

The record has no name, creation date or last-used date. Keep those in your own columns beside it: they are yours, and the account settings page needs them to tell "MacBook" from "the YubiKey in the drawer".

## Fields you may show or act on

- **`backupEligible` and `backupState`** tell a synced passkey from one tied to a single device. A user whose only credential is not backed up loses the account with the device, so it is a good moment to suggest a second passkey or a recovery method.
- **`aaguid`** maps to a model name and icon through community lists of known authenticators, which is how an account page can show "iCloud Keychain" or "Google Password Manager". It is a claim the authenticator makes about itself, with nothing to check it against, so use it for display only.
- **`uvInitialized`** lets you require user verification from credentials that have shown they can do it, when the relying party only prefers it.
- **`transports`** is for passing back in `exclude` and `allow`, which is why those take records as they are.

Never decide anything about security from `aaguid` or `attestationFormat`: without verified attestation, any authenticator can claim to be any other.

## Storing it

- **Store it as it is**, in a JSON column or as one column per field. Every field is a string, a number, a boolean, or an array of strings, so it survives `JSON.stringify` and `JSON.parse` unchanged.
- **Pass it back as it was stored.** `verifyAuthentication` checks that the record has every field with a valid value, and that the public key matches the algorithm, and throws a `TypeError` otherwise. A store that drops a field or turns `signCount` into a string fails loudly here, instead of quietly skipping a check.
- **Replace it after each sign-in**, with the record the sign-in returned (see [Sign-in](sign-in.md)).
- **Delete it to remove a credential.** The passkey stays in the user's password manager, which keeps offering it, and its sign-ins then fail at your lookup, because no record has its ID.

The public key is not secret; the record needs no encryption for that. It does need integrity: anyone who can write a record into your database can attach their own key to any account, as with any credential store.

## Across releases

The record is a stored format, so its form is kept across releases: a record stored by one release is read by every later one, without migrating it.

Next: [Issues](errors.md), every way a response is refused.
