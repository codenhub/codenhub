---
status: DRAFT
last_updated: 2026-12-16
scope: What `@codenhub/webauthn` needs before its 0.1.0 release, and what it leaves for later.
---

# Roadmap

## Purpose

This records what stands between the implemented 0.0.1 and a 0.1.0 that Symbolon builds its passkeys on (codenhub/symbolon#146). The scope, invariants and decisions are in [scope.md](scope.md). It is a draft until the maintainer reviews it.

## Current Focus

0.1.0 is released when:

- **The public docs are complete.** Met: one page per step of the reading path, covering the relying party, registration, the browser side, sign-in, the credential record, issues and testing.
- **An audit has found no blocker.** Met: the audit before 0.1 found one blocker, an RSA key with an unusual exponent that threw on workerd instead of failing with `invalid_key`, fixed in #1102 with the rest of its findings. Each invariant of scope.md section 3 and each case of its hostile-input list has a test, and any finding that breaks an invariant is fixed.
- **Real authenticators are recorded.** Chrome with Google Password Manager, Windows Hello with RS256, Android, and at least one security key, recorded with `pnpm hub debug webauthn` into `tests/integration/fixtures/recorded/`. A password manager's passkeys, a second security key, and Safari with iCloud Keychain may follow in a patch release, since a recording adds a test and changes no surface.
- **Symbolon has built on it.** Met: a spike in Symbolon, against a build packed from 3e97adc, registered, signed in and stored the credential record through the public API alone, in SQLite on Node.js and in D1 on workerd, and found nothing that changes the API ([its results](https://github.com/codenhub/symbolon/issues/146#issuecomment-7789921819)). It was required because the record is a stored format and the costliest thing to change after release (scope.md section 6, "0.1 is done when").

## Planned

Nothing beyond 0.1.0 is scheduled. Each item below names what it waits on.

## Later / Possible

- **The `prf` extension**, for deriving encryption keys from a passkey. Deferred by the maintainer's decision (scope.md decision 11) until a consumer needs it.
- **ES384, ES512 and PS256.** Waiting on an authenticator that uses them (decision 12).
- **Verifying attestation statements**, with certificate chains and the FIDO Metadata Service. Waiting on a consumer that must restrict which authenticators register (decision 3).
- **Conditional create.** Waiting on a consumer that plans it; Symbolon does not (decision 8).

## Not Planned

- **RS1 (SHA-1) signatures.** Never (scope.md section 2).
- **Storage, sessions, challenge expiry, rate limiting and account recovery.** The caller's (invariant 8).
- **Browser-side code, Related Origin Requests and the Signal API**, which belong to the browser.
