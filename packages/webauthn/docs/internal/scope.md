---
status: DRAFT
last_updated: 2026-12-16
scope: What `@codenhub/webauthn` 0.1 covers, the invariants it keeps, its proposed API, and the questions to settle before building it.
---

# `@codenhub/webauthn`: package scope

> **How to read this document.** It is a draft for the maintainer's review, written before any code. Section 3 lists the **invariants**, the security and design commitments that hold unless there is a strong, explained reason to break them. Sections 1, 2, 4 and 6 are the proposed scope of 0.1. Section 5 is an API **proposal**, to be changed wherever building it finds a better shape. Section 7 holds the questions the maintainer settles before the build starts, each with a recommendation; once answered, they become the decisions of this document and its status becomes `APPROVED`. Reversing a decision follows "Recording decisions" in `docs/guidelines/documentation.md`.
>
> The package is proposed as `@codenhub/webauthn`, with the display name `WebAuthnKit` (questions 1 and 2).

---

## 1. Context

A WebAuthn credential, called a passkey when it is discoverable and synced, lets a user sign in with a key their device keeps, unlocked by a fingerprint, a face or a PIN. The browser and the device do the cryptography on the user's side. The server, the _relying party_ in the specification, does three things: it builds the options the browser's `navigator.credentials.create()` and `.get()` take, it checks a new credential when one is registered and keeps its public key, and it checks every later sign-in against that key. Those checks are [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/) §7.1, "Registering a New Credential", and §7.2, "Verifying an Authentication Assertion": about twenty steps each, over JSON, CBOR, COSE keys and three signature formats, where skipping one step quietly opens an account.

This package does the server's part, on Web Crypto only, so the same code runs on Node.js, Cloudflare Workers, Deno and Bun. It reads the authenticator's response, runs every check the specification requires, and returns the credential to store or the updated credential after a sign-in. It stores nothing: the caller keeps the challenges and the credentials, as it keeps its users.

[Symbolon](https://github.com/codenhub/symbolon), the identity provider built on `@codenhub/jwt` and `@codenhub/oidc`, is its first consumer: it adds passkeys as a sign-in method and second factor in 0.2 ([codenhub/codenhub#1090](https://github.com/codenhub/codenhub/issues/1090), [codenhub/symbolon#146](https://github.com/codenhub/symbolon/issues/146)). What it asks for is what most relying parties want from passkeys: discoverable credentials, user verification required, no attestation, any authenticator including synced passkeys, sign-in from the browser's autofill, and a refused sign-in when a security key's counter goes back. The package is designed for relying parties in general, as `jwt` and `oidc` are, and section 2 draws its line by what a relying party needs, not by what Symbolon uses.

### Why build it instead of depending on an existing library

[`@simplewebauthn/server`](https://simplewebauthn.dev/) is widely used, maintained, and runs on Web Crypto. We are not building this because it is bad. We are building it because:

- An identity provider's signature checks should not rest on a dependency outside the packages built and tested for them, nor on the packages that dependency brings for CBOR and ASN.1. Symbolon's scope rejects it for that reason ("The verification code" in its `docs/scope.md`).
- The scope a relying party needs for passkeys is much smaller than everything WebAuthn allows: no attestation verification, three algorithms, one extension (section 2).
- It should follow codenhub's conventions and its "trust no input" posture: the result shape, strict parsing, bounded cost and issues that never echo input, as `@codenhub/jwt` keeps them.

**Use `@simplewebauthn/server` as a reference** for edge cases, and as a **devDependency** for interop tests (section 6). It must never become a runtime dependency.

### Why its own package

WebAuthn is a protocol with its own wire formats, options and results, like JOSE, which has `@codenhub/jwt`, rather than a primitive like password hashing, which has `@codenhub/crypto`. A package of its own keeps `crypto` to primitives, as its decision 1 frames it, gives WebAuthn its own version and changelog, and does not make a relying party install the Argon2 WebAssembly core to check a passkey (question 1).

It depends on no other codenhub package. WebAuthn keys are COSE keys, not JWKs, and its ES256 signatures are DER-encoded, not the raw `r || s` of JWS, so `@codenhub/jwt`'s import and verify functions do not apply; what the two share is a base64url decoder, a few dozen lines, and depending on `jwt` for it would make every consumer install `jwt`.

---

## 2. Scope

### In scope (0.1)

- **Options.** Build the registration options (`PublicKeyCredentialCreationOptionsJSON`) and the sign-in options (`PublicKeyCredentialRequestOptionsJSON`) in the JSON form the browser's `PublicKeyCredential.parseCreationOptionsFromJSON()` and `parseRequestOptionsFromJSON()` take, with a fresh random challenge the caller stores. Defaults are for passkeys: a discoverable credential (`residentKey: "required"`), user verification required, attestation `none`, and the algorithms in the order WebAuthn Level 3 recommends. A relying party that wants security keys as a second factor sets `residentKey` and `userVerification` to what it needs. Registration excludes the user's existing credentials; sign-in either allows a list of credentials (the user is known) or none (a discoverable sign-in, including the browser's autofill).
- **Registration** (§7.1). Read the response JSON that `credential.toJSON()` gives, and check: the credential type, `id` against `rawId`, the client data's type (`webauthn.create`), challenge and origin, `crossOrigin`, the RP ID hash, the user-present and user-verified flags, the backup flags' consistency, the attested credential data, and the public key against the algorithms offered. The attestation statement is handled as question 3 settles. Return the credential record to store (section 5).
- **Sign-in** (§7.2). Read the response JSON, and check it against the stored credential record: the type, `id` against `rawId` and against the allowed list, the user handle against the credential's owner, the client data's type (`webauthn.get`), challenge, origin and `crossOrigin`, the RP ID hash, the flags, backup eligibility against the stored value, and the signature over the authenticator data and the client data's hash. Refuse a signature counter that does not move forward when both are non-zero (question 4). Return the updated credential record: counter, backup state, and whether user verification has been seen.
- **An unverified read** of a sign-in response's credential ID and user handle, so the caller finds the stored credential to check it against, as `jwt`'s `readHeader` routes a token to its key. Nothing it returns is trusted until the sign-in is verified (invariant 3).
- **Algorithms:** ES256 (COSE `-7`, P-256), EdDSA (COSE `-8`) and Ed25519 (COSE `-19`, RFC 9864's fully-specified name for the same keys), and RS256 (COSE `-257`) (question 5).
- **The `credProps` extension**, whose `rk` output tells the caller whether the credential is discoverable.
- **User handles.** A helper that makes a random user handle, since the specification wants one that is opaque, at most 64 bytes, and never an email or a username.
- **Hostile input.** Malformed JSON, CBOR and base64url, oversized fields, unknown algorithms and keys that do not match their algorithm are failed results, with a hostile-input suite like `jwt`'s and `oidc`'s (section 6).

### Out of scope (0.1)

- **Verifying attestation statements** (`packed`, `tpm`, `android-key`, `apple`, `fido-u2f`, `android-safetynet`), certificate chains, trust anchors and the FIDO Metadata Service. A relying party that must know which authenticator model made a credential, such as an enterprise that allows only its issued security keys, needs them; one that accepts any authenticator, as passkeys are meant to be used, does not. Added when a consumer needs them, without a breaking change (question 3).
- **Other algorithms:** ES384, ES512, PS256 and the rest of the COSE registry, until an authenticator a consumer meets uses one. RS1 (SHA-1) never.
- **Other extensions:** `prf`, `largeBlob`, `credProtect`, `minPinLength`, and `appid`/`appidExclude` for moving U2F credentials. `prf` is the likely next one, for deriving encryption keys from a passkey.
- **Conditional create** (Level 3's `mediation: "conditional"` on `create()`), which registers a passkey after a password sign-in with no user gesture, so its registration has no user-present flag (question 8).
- **Related Origin Requests** (the `/.well-known/webauthn` document that lets one credential serve several domains), and the Signal API, whose calls happen in the browser.
- **Storage of any kind**, sessions, challenge expiry and single use, rate limiting, and account recovery. These are the caller's.
- **Browser-side code.** The browser's own `parse…FromJSON()` and `toJSON()` are the client; the docs show the dozen lines that call them.

---

## 3. Invariants

1. **Every check runs.** Each applicable step of §7.1 and §7.2 runs on every call, and none is skipped by default. A check relaxes only through an option whose name says what it relaxes, such as `userVerification: "preferred"`, and the result then reports what was seen, such as `userVerified: false`, so the caller decides.
2. **The algorithm comes from the stored credential, never from the response.** A sign-in is checked with the algorithm recorded at registration, and registration accepts only a key whose algorithm was offered and whose type, curve and size match that algorithm.
3. **No unverified data is trusted.** The only unverified reads are the credential ID and user handle of a sign-in response, for finding the stored credential, and the user handle is then checked against the stored credential's owner.
4. **Untrusted input never throws.** A response that is malformed, oversized or fails a check gives a failed result. Programmer errors, such as an origin outside the RP ID or a challenge that is not a string, throw `TypeError`, as early as possible: when the relying party is created rather than when it is used.
5. **Bounded cost.** Each field's size is checked before it is decoded, CBOR nesting and item counts are bounded, RSA moduli are bounded, and the package makes no network request. Failing input fails cheaply.
6. **Strict parsing.** Canonical base64url only: no padding, no `+` or `/`, no non-zero trailing bits. Well-formed CBOR only: definite lengths, no duplicate map keys, no trailing bytes, and only the major types WebAuthn uses. Client data is a JSON object without duplicate keys. Authenticator data is consumed exactly: an extension-data flag with no data, or bytes after the last structure, fail.
7. **Issues never contain input values.** No challenge, origin, credential ID, user handle or key material appears in an issue, an error message or a log. Issues name which check failed (`wrong_origin`), never what the response said.
8. **The package stores nothing and keeps no state** between calls, beyond its own configuration.
9. **Frozen results.** Returned options, credential records and results are immutable.
10. **Runtime-agnostic.** Only Web Crypto and standard globals. It runs on Node.js 26+, Cloudflare Workers, Deno and Bun (question 9).
11. **Zero runtime dependencies.**
12. **Codenhub conventions.** The result shape `{ ok: true, value } | { ok: false, error: { issues } }`, with `issues` typed as never empty, as `@codenhub/jwt` and `@codenhub/crypto` type theirs. ESM only, `sideEffects: false`, tree-shakable named exports. The repository's docs, tooling and contribution standards (`AGENTS.md`, `docs/`).

---

## 4. Behavior details worth getting right

- **Origins.** The caller lists every origin it accepts, and the client data's `origin` must equal one exactly, compared as the browser serializes it: scheme, host, and port only when it is not the default. Each `https:` origin's host must be the RP ID or a subdomain of it, or creating the relying party throws; `http:` is accepted only on `localhost` and loopback addresses, for development. Android apps sign in with an `android:apk-key-hash:` origin, which the caller lists like any other.
- **Cross-origin calls.** A response whose client data has `crossOrigin: true`, from a credential call inside an iframe, is refused unless the caller allows the top-level origins it embeds under, checked against `topOrigin`.
- **Challenges.** 32 random bytes from `crypto.getRandomValues`, twice the specification's minimum of 16. The package compares the client data's challenge with the one the caller passes back, exactly, as bytes. Expiring a challenge and using it once are the caller's: the docs say to keep it beside the session that asked for it and delete it before verifying. A challenge is not secret, so the comparison need not be constant-time.
- **The counter.** A counter of zero means the authenticator keeps none, which synced passkeys do, and is never checked. When both the stored and the new counter are non-zero, a new counter that is not greater than the stored one is the specification's sign of a cloned authenticator (§6.1.1) (question 4).
- **Backup flags.** Backup state set without backup eligibility fails. Backup eligibility is fixed when a credential is made, so a sign-in whose eligibility differs from the stored value fails; backup state may change, and the updated record carries it.
- **User verification over time.** The record keeps `uvInitialized`, as Level 3's credential record does: once a sign-in has verified the user, the caller can require it from then on.
- **Credential IDs and user handles.** A credential ID is at most 1023 bytes and a user handle at most 64, as Level 3 sets; longer ones fail. Whether a credential ID is already registered, to the same user or another, is the caller's lookup, and the docs say to refuse the registration when it is.
- **Signatures.** ES256 signatures arrive DER-encoded and are converted, strictly, to the raw form Web Crypto verifies; EdDSA signatures are 64 raw bytes; RS256 is PKCS #1 v1.5 with SHA-256. Every signature is checked by Web Crypto over `authenticatorData || SHA-256(clientDataJSON)`.
- **Keys.** An EC2 key's coordinates are exactly 32 bytes and Web Crypto refuses a point off the curve; an OKP key is exactly 32 bytes; an RSA modulus is 2048 to 8192 bits with the exponent 65537 or another odd value of at most 4 bytes. The stored public key is the COSE key the authenticator sent, unchanged, so a record never depends on a conversion this package might later change.
- **Attestation.** With the default `attestation: "none"`, browsers usually replace the statement with `none` themselves, but not every client does. Question 3 settles what happens to a statement in another format.
- **Size limits** (proposed, fixed in 0.1, raised only by a release): client data 4 KiB, authenticator data 4 KiB, attestation object 16 KiB, signature 1 KiB (an 8192-bit RSA signature), CBOR nesting 8 levels. A real `none` registration is a few hundred bytes; a packed or TPM statement with its certificates is a few KiB.

---

## 5. API sketch (a proposal, change freely)

```ts
import { createRelyingParty, createUserHandle } from "@codenhub/webauthn";

// Programmer errors (an origin outside the RP ID, an unknown option) throw TypeError here.
const rp = createRelyingParty({
  id: "id.example.com",
  name: "Example",
  origins: ["https://id.example.com"],
  // userVerification: "required", residentKey: "required", algorithms: ["EdDSA", "ES256", "RS256"], timeout: 300_000
});

// Registration
const userHandle = createUserHandle(); // base64url, kept on the user from now on
const start = rp.registrationOptions({
  user: { id: userHandle, name: "ada@example.com", displayName: "Ada" },
  exclude: existingCredentials, // the user's stored records
});
// start.options → the browser's PublicKeyCredential.parseCreationOptionsFromJSON()
// start.challenge → the caller stores it with the session, for one use

const registered = await rp.verifyRegistration(body, { challenge }); // body: unknown, from credential.toJSON()
// ok    → { ok: true, value: { credential, discoverable } }  (frozen)
// error → { ok: false, error: { issues: [{ code: "wrong_origin" }] } }

// Sign-in
const signIn = rp.authenticationOptions(); // no allowed list: discoverable sign-in and autofill
const routing = rp.readAuthentication(body); // Result<{ credentialId, userHandle }>, unverified, to find the record
const signedIn = await rp.verifyAuthentication(body, { challenge, credential: stored });
// ok    → { ok: true, value: { credential: updatedRecord, userVerified } }
```

**The credential record** is the stored format, so it is a contract that outlives any one release: a plain JSON object the caller stores as it is, mirroring Level 3's credential record. `id`, `publicKey` (the COSE key) and `userHandle` as base64url, `algorithm` (the COSE number), `signCount`, `transports`, `uvInitialized`, `backupEligible`, `backupState`, `aaguid`, and `attestationFormat`. A `version` field is worth weighing, so a later release can read a record an earlier one wrote.

**Candidate issue codes:** `malformed`, `too_large`, `wrong_credential_type`, `credential_id_mismatch`, `wrong_ceremony` (a `webauthn.get` client data at registration, or the reverse), `wrong_challenge`, `wrong_origin`, `cross_origin`, `wrong_rp_id`, `user_not_present`, `user_not_verified`, `invalid_flags`, `unsupported_algorithm`, `algorithm_not_offered`, `invalid_key`, `credential_not_allowed`, `wrong_user`, `backup_eligibility_changed`, `counter_regressed`, `bad_signature`, `unsupported_attestation` (if question 3 is answered (a)).

**Questions worth reconsidering while building:**

- Should `verifyRegistration` and `verifyAuthentication` take the response as `unknown`, as above, so a parsed request body goes in unchecked, or only a string?
- Should the relying party be a configured object, as above, or should each function take the RP settings, as `@simplewebauthn/server` does? The object checks the origins once and keeps every call short.

---

## 6. Testing and acceptance

- **Specification vectors.** WebAuthn Level 3's test vectors, for the formats and algorithms 0.1 covers.
- **A software authenticator** in the tests, which makes registrations and sign-ins with Web Crypto keys for every algorithm, so each check is tested by changing one byte, one flag or one field of an otherwise valid response (question 6).
- **Recorded responses from real authenticators**, committed as fixtures: synced passkeys in Chrome (Google Password Manager), Safari (iCloud Keychain) and a password manager, Windows Hello (RS256 on many machines), a security key with ES256 and one with EdDSA, and Android. A maintainer records them against a local test relying party with throwaway accounts, since it needs the devices; no fixture holds personal data.
- **Interop.** Responses `@simplewebauthn/server` accepts are accepted here and the reverse, and both refuse the same broken ones, as a devDependency-only suite.
- **Hostile-input suite.** Each case asserts the exact result, cheaply:
  - CBOR: indefinite lengths, truncation, trailing bytes, duplicate map keys, deep nesting, lengths that claim gigabytes, floats and tags.
  - base64url: padding, `+` and `/`, non-zero trailing bits, empty values.
  - Client data: the wrong type, a challenge that differs by one byte, origins with a trailing slash, other case, an explicit default port, `http:`, a subdomain not listed, `crossOrigin: true`, duplicate keys, a non-object.
  - Authenticator data: a wrong RP ID hash, missing user-present or user-verified flags, backup state without eligibility, an extension flag without data, trailing bytes, a credential ID over 1023 bytes.
  - Keys: an unknown algorithm, an algorithm not offered, a key type or curve that does not match its algorithm, a short or oversized RSA modulus, an EC point off the curve.
  - Sign-in: `id` not matching `rawId`, a credential outside the allowed list, a user handle of another user, a counter going back, eligibility changing, a signature from another key, a DER signature with extra bytes or non-minimal integers.
- **Leak checks.** Serialized failures never contain a challenge, origin, credential ID, user handle or key.
- **Runtime matrix.** Node.js and workerd (through Miniflare) in CI; Deno and Bun as question 9 settles.

**0.1 is done when:**

- Everything in scope above works on every runtime in the matrix.
- Every invariant holds and has a test.
- The public docs cover registering, signing in, the credential record, the browser side, and what a caller stores and checks itself.
- Symbolon's passkeys (codenhub/symbolon#146) can be built on its public API without reaching around it.

---

## 7. Questions to settle before the build

Each needs the maintainer's answer; the recommendation is what this draft assumes.

1. **A package of its own, `@codenhub/webauthn`?** Recommended, for the reasons in section 1. Rejected: a module of `@codenhub/crypto`, which mixes a protocol into a primitives package and ties their versions; `@codenhub/passkeys`, which is the name users know but leaves out security keys used as a second factor, which the same code checks.
2. **Display name `WebAuthnKit`**, fused like `JwtKit` and `OidcKit`, keeping the capital A the specification writes. Rejected: `WebauthnKit`, which follows `JwtKit`'s casing but misspells the standard's name.
3. **An attestation statement in a format other than `none`.** (a) Refuse it, which is the least code, but fails a registration whenever a client passes the authenticator's statement through, as some security keys through some clients do. (b) Accept it without verifying it, as a credential with no attestation, and record its format; nothing is lost, since a relying party that asked for none trusts no statement anyway. (c) Verify `packed` and others, which needs X.509 parsing and trust anchors that no consumer has asked for. Recommended: (b), with (c) added when a consumer needs it.
4. **A counter that goes back.** (a) Refuse the sign-in with `counter_regressed`, always. (b) Refuse by default, with an option to accept it and report it instead. (c) Only report it. Recommended: (a), which is what Symbolon asks for and the safer default; an option to report instead is not breaking to add when a consumer asks.
5. **Algorithms ES256, EdDSA and Ed25519, and RS256** in 0.1, which Level 3 recommends a relying party offer and which cover the passkey providers and security keys in use. Recommended. ES384, ES512 and PS256 each cost a key check, a signature form and tests, and come when an authenticator needs them.
6. **A public software authenticator at `@codenhub/webauthn/testing`**, which a consumer's own tests use to register and sign in without a browser, as `@codenhub/oidc/testing` serves `oidc`'s consumers. The package writes it for its own tests anyway; exporting it adds a documented entry to keep stable. Recommended: yes, since Symbolon's tests need it and the alternative, Chromium's virtual authenticator, runs only in a browser. Rejected: keeping it internal, which leaves every consumer to write their own.
7. **Defaults for passkeys:** `residentKey: "required"`, `userVerification: "required"`, `attestation: "none"`. Recommended, since a library's defaults should be the secure choice for the common case, and a relying party using security keys as a second factor sets the two options it needs.
8. **Conditional create out of 0.1.** Its registration has no user-present flag, so supporting it is one option that relaxes that check (invariant 1). Recommended: out until a consumer plans it, since Symbolon does not; adding it is not breaking.
9. **Runtimes tested.** Node.js and workerd in CI, as `jwt` does, with Deno and Bun expected to work but not run. Recommended. Browsers are not a target: the package checks responses on a server, and running its suite in three browser engines would test Web Crypto's signature checks there and nothing this package does differently.
