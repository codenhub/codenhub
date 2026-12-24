---
status: DRAFT
last_updated: 2026-12-24
scope: What `@codenhub/webauthn` needs before its 0.1.0 release, and what it leaves for later.
---

# Roadmap

## Purpose

This records what stands between the implemented 0.0.1 and a 0.1.0 that Symbolon builds its passkeys on (codenhub/symbolon#146). The scope, invariants and decisions are in [scope.md](scope.md). It is a draft until the maintainer reviews it.

## Current Focus

0.1.0 is released when:

- **The public docs are complete.** Met: one page per step of the reading path, covering the relying party, registration, the browser side, sign-in, the credential record, issues and testing.
- **An audit has found no blocker.** Met; its findings were fixed in #1102. Each invariant of scope.md section 3 and each case of its hostile-input list has a test.
- **Real authenticators are recorded.** Not met, and the only condition left. The list in scope.md section 6: Chrome with Google Password Manager, Safari with iCloud Keychain, Windows Hello with RS256, Android, Bitwarden, and a security key with ES256 and one with EdDSA, recorded with `pnpm hub debug webauthn` into `tests/integration/fixtures/recorded/`. Other password managers may follow in a patch release, since a recording adds a test and changes no surface.
- **Symbolon has built on it.** Met: a spike registered, signed in and stored the credential record through the public API alone, in SQLite on Node.js and D1 on workerd, without an API change ([results](https://github.com/codenhub/symbolon/issues/146#issuecomment-7789921819)). It ran before `verifyAuthentication` required `userHandle` (11702eb4d), so Symbolon's code has to pass it. The record is a stored format, the costliest thing to change after release.

## Planned

Nothing beyond 0.1.0 is scheduled. Each item below names what it waits on.

## Later / Possible

- **The `prf` extension**, for deriving encryption keys from a passkey. Deferred until a consumer needs it (scope.md decision 11).
- **ES384, ES512 and PS256.** Waiting on an authenticator that uses them (decision 12).
- **Verifying attestation statements**, with certificate chains and the FIDO Metadata Service. Waiting on a consumer that must restrict which authenticators register (decision 3).
- **Conditional create.** Waiting on a consumer that plans it; Symbolon does not (decision 8).

## Not Planned

- **RS1 (SHA-1) signatures.** Never (scope.md section 2).
- **Storage, sessions, challenge expiry, rate limiting and account recovery.** The caller's (invariant 8).
- **Browser-side code, Related Origin Requests and the Signal API**, which belong to the browser.
