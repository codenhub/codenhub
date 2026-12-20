---
status: APPROVED
last_updated: 2026-12-20
scope: What `@codenhub/jwt` covers, the invariants it keeps, and the decisions that shape it.
---

# `@codenhub/jwt`: package scope

> Section 3's invariants and section 5's decisions bind work while they stand; every one is maintainer-approved. A better shape is proposed as `docs/guidelines/documentation.md` asks for reversing a decision. The display name is `JwtKit`; the design is in [architecture.md](architecture.md), what comes next in [roadmap.md](roadmap.md).

## 1. Context

`@codenhub/jwt` is JWS and JWK on Web Crypto, the base of `@codenhub/oidc` (client and provider) and of the SSO application, Symbolon, a self-hosted, open-source identity provider. `xml`, `xmldsig` and `saml` may follow, only if needed. A feature joins when decision 84 allows.

### Why build it instead of depending on an existing library

`panva/jose` is excellent, and it is the reference and an interop devDependency, never a runtime dependency, because:

- The SSO project must not depend on a core it does not own; it stays free and open indefinitely, and its consumers should not inherit someone else's maintenance decisions.
- The needed scope is much smaller than full JOSE.
- It follows codenhub's conventions and "trust no input" posture, as `@codenhub/validation` and `@codenhub/error` do.

## 2. Scope

### In scope

- JWS compact serialization: sign and verify.
- Algorithms: `ES256`, `ES384`, `ES512`, `EdDSA` and `Ed25519`, `RS256`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`, `HS256`, `HS384`, `HS512` (decision 27). HMAC keys are the distinct `SecretKey` kind (decision 1).
- JWK import and export, public, private and secret; PEM and certificate import (decisions 31, 41, 48); `CryptoKey` import (decision 49); RFC 7638 thumbprints (decision 30).
- Key generation, local and remote key sets, issuer-routed verifiers (decision 47), and an issuer's key ring (decision 61).
- Claim validation: `exp`, `nbf`, `iat`, `iss`, `sub`, `aud`, `typ`, max age, required claims, and a Standard Schema for custom claims.
- Header-only inspection, to route by `kid`.
- Signing a DPoP proof (RFC 9449) with an embedded key, and the thumbprint its token binds to (decision 30).

### Out of scope

- What decision 84 defers: JWE, JWS of any payload, the DPoP proof helpers, KMS or HSM signing, PEM export and thumbprint URIs.
- The JWS JSON serialization and unencoded payloads, which RFC 7519 and RFC 7797 keep out of JWTs.
- Other algorithms, such as `ES256K` and `Ed448`.
- Verifying with a key the payload carries (SIOPv2 `sub_jwk`, OpenID Federation `jwks`): an OIDC profile, done by importing the key and verifying with a one-key verifier, which runs every check again (invariant 3).
- OIDC semantics such as `nonce` and `azp`, which belong in `@codenhub/oidc`; this package makes them easy there (decision 14).

## 3. Invariants

1. **The algorithm comes from the key, never from the token.** A key is bound to one `alg` at import or generation; a header `alg` that differs fails. This closes `alg: none` and RS/HS confusion.
2. **`none` is never supported.**
3. **No unverified payload access.** No `decode()` returns claims. The only unverified reads are the header, for key selection, and, when `keys` is a function, the payload's `iss`, which only routes the token (decision 47).
4. **Untrusted input never throws.** Verification and import return results; programmer errors throw `TypeError`, at creation where possible; the caller's own code, such as a throwing `claims` schema, propagates (decision 10).
5. **Bounded cost.** Token length is capped before decoding, JSON depth and size are bounded, remote JWKS responses are capped in size and time, and failing input is cheap.
6. **Issues never contain input values**: no token content, claim values or key material in issues, messages or logs. Exceptions: a `claims` schema's issue paths (decision 11), and a custom key set's own issues (decision 16).
7. **Strict parsing.** Canonical base64url only; exactly three segments; header and payload are JSON objects with duplicate keys refused; any `crit` refused; numeric dates finite.
8. **Key hygiene.** RSA moduli of at least 2048 bits; a verification import never accepts private members; curve and key type match the `alg`; exporting private material is a separately named operation.
9. **Frozen results**: headers, payloads, keys and key sets.
10. **Runtime-agnostic.** Web Crypto and standard globals only, on Node 26+, Workers, Deno, Bun and modern browsers; `fetch` injectable wherever used.
11. **Zero runtime dependencies.**
12. **Codenhub conventions.** `{ ok: true, value } | { ok: false, error: { issues } }`, as `@codenhub/validation`; ESM only, `sideEffects: false`, tree-shakable named exports.

Behavior that follows from them: a header `kid` selects by `kid`, and without one a set must hold exactly one compatible key, filtered by `alg`, `use` and `key_ops`; keys are never tried in turn. A remote JWKS is cached, refetched once on an unknown `kid` under a cooldown, with concurrent misses sharing one request. `aud` may be a string or an array, `typ` can be required to tell token types apart, and secret-dependent comparisons outside Web Crypto are constant-time.

## 4. Testing and acceptance

- **Official vectors**: RFC 7515 appendices, RFC 7520 for the supported algorithms, RFC 8037 for EdDSA.
- **Interop**: tokens signed here verify with `panva/jose`, and the reverse.
- **Hostile input**, each case asserting the exact result: `alg: none` and its case variants; swapped `alg` (RS256 ↔ HS256, ES256 ↔ RS256); duplicate JSON keys; non-canonical base64url; oversized tokens and deep JSON; unknown `crit`; wrong `kid`; expired, not-yet-valid and future-`iat` tokens; audience arrays; a slow, huge or flapping JWKS endpoint; `kid`-miss floods against the cooldown.
- **Leaks**: serialized failures never contain token or key contents.
- **Runtimes**: Node.js, browsers (Chromium, Firefox, WebKit) and workerd (decision 3).

## 5. Decisions

Each entry is the current decision under a stable number that code, tests and `@codenhub/oidc` cite; numbers with no entry were superseded or are deferred by decision 84. Option signatures and limits are in the public docs and reference. Reversing a decision edits its entry and lists the old choice as rejected.

### Scope and compatibility

- **84. A feature joins when Symbolon, `@codenhub/oidc`, or an application integrating with them needs it, in a jwt minor released before the feature that uses it.** A published export can be deprecated but never withdrawn, and adding a function in a minor breaks nobody. Deferred this way, each with its design, tests and rejected alternatives at ab719efe (#620), returning by reverting that commit with its decisions restored: compact JWE and its key kinds, codes, key sets and key ring (decisions 63 to 69, 71 to 73, 77, 82); the DPoP proof helpers (62, 79); JWS of any payload (70, 80); `createExternalSigningKey` (54); PEM export, `jwkThumbprintUri` and `certificateThumbprint` (81), with the issue codes only they returned. Signing a DPoP proof stays (decision 30). Rejected: shipping everything built, to sit beside a full JOSE library; leaving the rule unwritten.
- **9. The npm name is `@codenhub/jwt`**, fixed by the first publish.
- **8. This document is `docs/internal/scope.md`**, with the design in [architecture.md](architecture.md).
- **4. The display name is `JwtKit`**, per `docs/guidelines/package-naming.md`.
- **3. The runtime matrix is Node.js, Playwright's Chromium, Firefox and WebKit, and workerd**, the runtimes whose Web Crypto and `fetch` differ; Deno and Bun use the same globals, untested.
- **21. `JwtResult` is package-local**, mirroring `@codenhub/validation`'s shape without depending on it (`docs/specs/errors.md`, invariant 11).
- **27. Every JWS algorithm Web Crypto signs with is supported, and the algorithm unions, JWK and header types and default `algorithms` may widen in a minor**, documented so an exhaustive `switch` needs a default branch; issuers and `private_key_jwt` clients use `ES384` and `RS512`. Rejected: adding algorithms one at a time, each a breaking change; only the first four.
- **44. Issue codes and `params.reason` values may gain members in a minor**; a meaning never changes, and a new failure gets a new code. Rejected: freezing them, which forces new checks into a major or a wrong code; a catch-all `other`.
- **56. The schema failure code is `schema_failed`**, not `invalid_claims`, one letter from `invalid_claim`. Rejected: the near-collision.
- **75. The build is one file per module (`tsdown --unbundle`)**, so bundlers drop unused tables, and JWK-only key sets import through an internal JWK path; `size.json` records each entry point's cost. Rejected: `/* @__PURE__ */` on one file, which left a floor and grew the bundle; subpath exports.

### Keys

- **1. HMAC keys are a distinct `SecretKey` kind**, never selected for an asymmetric `alg`, never imported from a JWKS, and at least as long as the hash output; `@codenhub/oidc` needs them for `client_secret_jwt`. Rejected: deferring HMAC, which would later widen the key unions and `KeySet` contract.
- **2. `EdDSA` and `Ed25519` are both supported, each key bound to one**, so a key answers to one `alg` (invariant 1), and a JWKS entry without `alg` becomes one key per identifier; RFC 9864 deprecates `EdDSA`, but issuers still publish it. Rejected: `Ed25519` only; aliases of one key.
- **13. `PS256` is included**: one row of the algorithm table.
- **14. `tokenHash` computes `at_hash` and `c_hash`, and the algorithm lists, guards and base64url are exported.** The half-hash follows from the `alg` table this package owns, and a copy in `oidc` had fallen behind it; the lists answer "may I pass this `alg`?" for configuration values. Rejected: leaving the helper to `oidc` because OIDC defines it.
- **15. `importSecretKey` accepts an empty `kid`, and a secret JWK's `key_ops` does not restrict the key**: anyone holding an HMAC secret can compute the MAC, so verify-only protects nothing. Rejected: a verify-only secret kind; refusing `key_ops` without `sign`.
- **24. `importSecretKey` takes `Uint8Array | object`**, so a string secret is a compile error, still `invalid_key` at runtime. Rejected: `unknown`.
- **25. `importKeyPair` loads a pair from one private JWK** and returns `invalid_key` unless the public half verifies a probe signature, since a mismatched pair issues tokens nobody can verify. Rejected: `importPublicKey` stripping private members (invariant 8); leaving pairing to the app.
- **31. The import functions take a PEM `PUBLIC KEY` or `RSA PUBLIC KEY` for a public key (decision 41 adds `CERTIFICATE`), and a `PRIVATE KEY`, `RSA PRIVATE KEY` or `EC PRIVATE KEY` for a private one**, read into a JWK that every JWK check then sees, with a `kid` option, since keys often arrive as PEM. PKCS#1 and SEC 1 blocks are wrapped into SPKI or PKCS#8 with a fixed AlgorithmIdentifier, and an `EC PRIVATE KEY` must name its curve; a block is at most 16384 characters, and a private key block given for a public key is `unexpected_private_key`. An encrypted key is `invalid_key` with `{ reason: "encrypted" }`, and a label this package does not read is `{ reason: "unsupported_format" }`. Rejected: `importPublicPem`-style functions, which double the import surface; refusing PKCS#1 and SEC 1, since OpenSSL's traditional output is common and the strict DER reader decision 74 requires reads them anyway; encrypted PEM, which needs a KDF.
- **48. A PEM may hold whitespace anywhere inside, and `\n` and `\r` escapes count as line breaks** (RFC 7468 §3 lax parsing), since environment variables and JSON secrets mangle line breaks; the base64 stays canonical and only whitespace may surround the block. Rejected: asking callers to restore line breaks; text around the block.
- **74. Key import refuses before Web Crypto what runtimes disagree on or what costs more than its size**: one DER element with minimal lengths, RSA private members no longer than `n` with `p·q = n`, no `y` on an `OKP` key. Rejected: a half-length bound on RSA members, which refuses valid unbalanced primes.
- **78. A PEM key is strict DER all the way down**: every element definite and minimal, exactly filling its parent, integers minimal and non-negative, no unused BIT STRING bits, nesting at most 16, PKCS#8 tails only `[0]` and `[1]`, because engines import malformed inner DER differently, even as another key. Rejected: checking the outer element only; a full ASN.1 schema per key type.
- **41. `importPublicKey` takes a PEM `CERTIFICATE`** and reads its SPKI by a bounded walk of the fields before it (RFC 5280 §4.1), checking nothing else, for Firebase and Auth0 keys; path validation is a separate job, and a certificate given out of band is trusted as a bare key would be. Rejected: an `importX509` function; reading `x5c` from a JWKS.
- **49. The import functions take a `CryptoKey` or `CryptoKeyPair`**, keeping a pair's private key as given, never exported, checked through its public half and the probe signature; a public `CryptoKey` must be extractable, a lone private one is read as a JWK only when extractable, and an HMAC `CryptoKey` is kept after its hash, usages and length are checked, so a browser can store a signing key it cannot read, such as a DPoP client's. Rejected: separate functions (decision 31's reason); exposing a key object's `CryptoKey`; a KMS signer callback (decision 84).
- **40. Every private key carries its proven public half**, `importPrivateKey` included, so `jwkThumbprint` takes a private key. The cost is one probe signature per import. Rejected: thumbprints of extractable keys only; an unproven public half.
- **50. `getPublicKey(privateKey)` returns that half**, the same object each call; `exportPublicJwk` given a private key names it. Rejected: `exportPublicJwk` taking private keys; dropping `importPrivateKey`.
- **51. The `kid` option also names a JWK without one; a JWK whose own `kid` differs is `invalid_key` at `["kid"]`.** Key objects are frozen, so a stored JWK without `kid` otherwise could not be named; the same `kid` in both is accepted. Rejected: either side silently winning; a `withKid` function; a separate `thumbprintKid` option.
- **60. Every import function and `generateKeyPair` take `kid: "thumbprint"`**, naming the key by its RFC 7638 thumbprint (of the secret for `oct`), with decision 51's rule for a JWK's own `kid`; a non-extractable secret `CryptoKey` is `invalid_key`. Rejected: the literal meaning different things across functions; the option overriding a JWK's own `kid`.
- **52. JWK `key_ops` with a repeated operation is `invalid_key`, and with one other than `sign` and `verify` is `wrong_use`**, for every kind, per RFC 7517 §4.3's rule against cross-protocol keys. Rejected: asymmetric keys only; ignoring unknown operations.
- **46. `generateKeyPair` retries an OKP generation that fails with `OperationError`, up to three times**, for Linux WebKit's libgcrypt bug (`AGENTS.md` has the trap and when to remove it); each attempt draws a new key. Rejected: telling consumers to retry; retrying every algorithm, which hides real failures.

### Signing

- **20. `sign` takes one `{ payload, key, header }` object and refuses `undefined` and every value JSON cannot carry exactly**, and checks registered claim types; `{ aud: undefined }` would otherwise sign a token with no audience. On verification an ill-typed registered claim is one `invalid_claim`. Rejected: `JSON.stringify` semantics; positional arguments.
- **36. `sign` is generic over its payload** (`SignInput<TPayload>`, registered claims typed, members JSON-compatible), so an `interface` compiles and a `Date` does not. Rejected: `object`; `Record<string, unknown>`.
- **18. A JWT's `b64` header is `malformed`, and `jwk`, `jku`, `x5u` and `x5c` are never used to select a key**; `sign` refuses them, `crit` and `b64` in `header`. A token never chooses its own key (invariant 1). Rejected: honoring embedded or linked keys.
- **30. `sign({ embedKey })` writes the `jwk` header from a public key this package created, proven to be the signer's pair, and `jwkThumbprint` computes `cnf.jkt`**, so DPoP proofs can be signed and bound; a server reads the header, imports `header.jwk` for its `alg` and verifies with a one-key set, choosing to trust it. Decision 18 still holds: `header` never takes `jwk`, and a verifier never selects a key from a token. Rejected: a caller-written `jwk` member, which lets private members through; a verifier option trusting embedded keys, which reopens invariant 1.
- **45. `sign` refuses `exp`, `nbf` or `iat` above 253402300799**, almost always milliseconds by mistake; verifiers accept any finite value other issuers sign. Rejected: a verifier-side bound.
- **55. `sign` takes `issuedAt`, `notBefore`, `expiresIn`, `jti` and `now`**, durations as whole seconds up to ten years so `Date.now()` and multi-day millisecond values throw; an option whose claim the payload also sets throws; decision 45's bound still holds for a hand-written payload. The cost: a millisecond duration under four days, such as `expiresIn: 300_000`, still signs. Rejected: leaving every claim to the caller; absolute-time options; time strings like `"5m"`; basing `exp` on the payload's `iat`.

### Verifying

- **7. The verifier has one stage**: structure, signature and claims in one call, with `oidc` checking its own claims on the frozen result. Rejected: separate stages, which allow claim checks on an unverified payload.
- **19. Option durations are seconds and `now` returns milliseconds**, matching the claims and `Date.now`. Rejected: one unit for both.
- **6. The default clock tolerance is 0 seconds, at most 300**, so a default never extends a token's life. Rejected: 30 or 60 seconds for every claim.
- **26. `nbf` and `iat` get at least 60 seconds of future leeway; `exp` and `maxAge` keep `clockTolerance`.** An issuer stamps `iat` from its own clock, so fresh tokens failed at random, and early acceptance does not extend a life `exp` bounds. `maxAge` counts from `iat`, so a token stamped ahead is accepted until `iat + maxAge + clockTolerance` inclusive, and a replay store keeps each `jti` until then. The floor has no option. Rejected: a default tolerance for every claim; a `futureTolerance` option; counting `maxAge` from `min(iat, now)`.
- **23. A non-finite `now()` rejects with `TypeError`**, in the verifier and a remote key set (which the verifier then reports as `key_set_error`), since `NaN` disabled every time check. Rejected: an issue, which hides a caller bug; leaving it, which fails open.
- **10. A throwing `claims` schema propagates.** It is caller code. The cost: an uncaught rejection answers 500 instead of 401. Rejected: a `schema_failed` issue.
- **11. A `claims` schema only checks**: the payload returned is the token's own, frozen; schema messages are dropped and paths kept (invariants 6 and 9). Rejected: returning the schema's output; forwarding messages.
- **32. A verifier requires `exp` unless `maxAge` is set, and refuses a token with `aud` when no `audience` is given** (RFC 7519 §4.1.3); `requireExpiration: false` and `audience: false` waive them. Otherwise an issuer minting for several services makes each accept the others' tokens, and a dropped `exp` never expires. Rejected: documenting the defaults; requiring `audience`; no waiver for `exp`.
- **33. `allowExpired` accepts a token whose `exp` passed, every other check still run**, for an OpenID Provider's `id_token_hint`. Rejected: a per-call `now`; a larger `clockTolerance`.
- **34. `type` takes an array, and `null` in it accepts a missing `typ`**, for "absent or `at+jwt`". Rejected: a separate optional-`typ` option.
- **57. `subject` restricts `sub` like `issuer` restricts `iss`**, failing with `wrong_subject`, for client assertions and service tokens. `jti` needs no option. Rejected: a schema, which hides which check failed; checking `sub` in a route.
- **47. `keys` may be a function from the claimed `iss` to a key set**, since `iss` is the only routing signal when issuers choose their own `kid`s. The `iss` read is bounded, refused before the call when `issuer` does not list it, handed to nothing else, and checked again after the signature with decision 43's binding. Rejected: a `decode()` export; trying each issuer's set; passing the whole payload; custom key sets alone, which cannot see `iss`.
- **53. A `keys` function may return a route `{ keys, audience, type }`, and `onKeySetError` receives a key set's thrown value**, so tenants with their own client IDs share a verifier and a failed lookup has a cause. A route's `audience` and `type` are validated each time, an invalid one being `key_set_error`, and a key set is recognized by `select` first, so a `LocalKeySet` is never read as a route. Rejected: the error in the issue (decision 16); a per-issuer options map; routes overriding other options.
- **16. A custom key set that throws or returns anything but a result with a key this package created gives `key_fetch_failed` with `reason: "key_set_error"`**; a failed result with issues passes through, re-frozen. Rejected: propagating the exception.
- **43. A key may be bound to an issuer, and a bound key requires that `iss`**, set by `createKeySet`, `importKeySet` and `createRemoteKeySet` with `issuer`. Without it, a verifier holding several tenants' keys accepted tenant A's key claiming tenant B. Binding the key survives composing key sets. Rejected: a set-level issuer, lost in composition; one verifier per issuer; a key-to-issuer callback.
- **35. A key without `kid` stands in for a header `kid` no key has**, when exactly one such key has the header's `alg` (several is `ambiguous_key`), for PEM keys from Clerk or Supabase. A remote set refetches first, under the unknown-`kid` cooldown, and falls back only when the refetched JWKS still lacks the `kid` or the fetch fails, so a rotated-in `kid` never meets the wrong key; the cost is one refetch per cooldown while tokens name a `kid` the set never lists. The caller chose to trust the key and the signature still verifies. Rejected: a `createVerifier({ key })` form; trying every key.
- **76. ECDSA malleability is documented, not refused**: an ES* token has a second valid signature, so revocation and replay key on `jti`. A remote JWKS's content type is not checked, since only the configured URL is fetched. Rejected: refusing high-S signatures, which fails about half of other signers' tokens.

### Key sets

- **12. In a JWKS, a JWK without `alg` is bound to every allowed algorithm its type fits; `oct` keys are never imported; unusable entries are skipped; `algorithms` defaults to every asymmetric algorithm; at most 100 keys.** Many issuers omit `alg`, and an encryption key must not break verification. Rejected: refusing entries without `alg`; failing the whole import.
- **39. `createKeySet` and `importKeySet` return a `LocalKeySet` listing its frozen keys**, so an issuer publishes what it verifies with. Rejected: an `exportJwks(set)` helper, which must guess about secrets and multi-bound RSA keys.
- **61. `createKeyRing` schedules an issuer's signing keys**: each key is published `publishAhead` before it signs and `publishAfter` after it stops, `signingKey()` throws when none signs, and the ring is itself a `KeySet` over its published keys. It stores nothing and reads `now` each call; times are whole seconds bounded as decision 45, and a record of numbers survives JSON. Keys need unique `kid`s; `rotation.md` and the reference own the rest. `sign({ key: ring.signingKey() })` is the signing path, with no convenience that would duplicate every `sign` option. Rejected: computing only the current key, which keeps two lists; separate set and JWKS objects; a result instead of a throw; checking at creation, which downs verification too; a retired newest key falling back to the one it replaced; `Date` or milliseconds; a `Cache-Control` helper; secret keys.
- **5. A remote key set serves stale keys for `maxStale` after its TTL while refetching fails**, so an issuer outage does not take down its consumers, and a removed key stops being trusted at most `cacheTtl` plus `maxStale` after the last success. A cache up to a minute in the future counts as fresh, since NTP steps back. Rejected: never stale; stale without a bound.
- **17. Remote fetch limits**: cooldown `min(30, cacheTtl)` by default, a `select` starts at most one fetch, a header without `kid` never refetches, the TTL counts from completion, credentials in the URL are refused. `cooldown: 0` gives up the limit, leaving one fetch in flight. The cost: after a rotation, tokens without `kid` signed by the new key fail until the cache expires.
- **29. An `http:` JWKS is accepted on a loopback host** (`localhost`, `127.0.0.0/8`, `[::1]`, as the URL parser normalizes them), since loopback traffic never leaves the host and local identity providers run on `http://localhost`. Rejected: an `allowHttp` option; HTTPS only.
- **37. An expired cache within `maxStale` answers at once while a fetch runs in the background**; only an unknown key waits. The cost: a removed key is accepted for one more fetch after `cacheTtl`, within decision 5's bound. A fetch unsettled a second past `timeout` and past the cooldown no longer blocks a new one, and one that settles after being replaced changes nothing. Rejected: an option to wait.
- **42. `waitUntil` keeps the background fetch alive on Workers, and a joining `select` waits only until the fetch's deadline**, then fetches once itself, since Workers cancel I/O of ended requests and a joined fetch from an ended request rejects or hangs. Rejected: detecting the runtime; opt-in background refresh; a per-`select` hook.
- **38. `seed` starts a set from a stored `{ url, jwks, fetchedAt }` snapshot, and `onFetch` and `onFetchError` report fetches**, so serverless isolates skip the first fetch and operators see failures `maxStale` hides. An invalid seed is ignored; callback errors are swallowed; a returned promise goes to `waitUntil`. Rejected: a cache method; a cache-store interface.
- **58. A JWKS fetch that imports no usable key fails with `no_usable_keys`**, keeping the cache, since an empty JWKS is an outage, not a rotation; a seed like it is ignored. The cost: an issuer that empties its JWKS on purpose is trusted until decision 5's bound. Rejected: accepting it; an option.
- **59. A snapshot records its URL, fetches use `cache: "no-cache"`, and a response's `max-age` shortens the TTL.** A seed is used only when its `url` normalizes to the set's own, so shared store keys cannot cross issuers; `no-cache` stops a browser cache from serving a rotated-out JWKS; a seed without `url` is ignored; `max-age` never goes below `cooldown` or above `cacheTtl`, and `no-store` or `no-cache` gives `cooldown`. A runtime that rejects `cache` is retried without it only when the message names `cache` (`AGENTS.md` trap). Rejected: a `Cache-Control` request header, which forces CORS preflights; retrying every rejection; recording `max-age` in the snapshot.
- **83. A remote key set's `url` supplied by someone else**, such as a client's `jwks_uri`, **is the caller's to check**, since the package cannot tell internal hosts from public ones; refusing loopback alone would leave private addresses open. A seeded set keeps keys for `cacheTtl`, not `max-age`, which bounds how long a removed key stays trusted.

### Options

- **22. Unknown options throw `TypeError`**, naming the member cut at 64 characters, even when its value is `undefined`; symbol keys are ignored. A typo turned off audience or issuer checks. Rejected: ignoring unknown options.
- **28. Decision 22 covers every function that takes options**, since a typo elsewhere falls back to a default silently, such as `{ extractible: true }`. Rejected: two rules for one mistake.
