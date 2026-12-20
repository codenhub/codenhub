---
status: APPROVED
last_updated: 2026-12-20
scope: What `@codenhub/oidc` covers, the invariants it keeps, and the decisions that shape it.
---

# `@codenhub/oidc`: package scope

> Section 4's invariants and section 7's decisions bind work while they stand; every one is maintainer-approved. A better shape is proposed as `docs/guidelines/documentation.md` asks for reversing a decision. The display name is `OidcKit`; the design is in [architecture.md](architecture.md), what comes next in [roadmap.md](roadmap.md).

## 1. Context

`@codenhub/oidc` is OpenID Connect for both sides, the client (Relying Party) and the provider (OpenID Provider), built on `@codenhub/jwt`. Its first real consumer is the SSO application, a self-hosted, open-source identity provider whose user data belongs to the user's account rather than to each app. SAML may follow, only if needed.

It covers both sides on purpose: it is a general OIDC toolkit, apps integrating with the SSO get a client written by the provider's authors, and both sides share metadata types, error codes, PKCE and token validation rules.

`@codenhub/jwt` does all JWS/JWK work. When `oidc` needs something `jwt` lacks, the change goes to `jwt` rather than a workaround here, and nothing `jwt` does is reimplemented.

## 2. Scope

### Shared (root export)

- Types for discovery metadata (OpenID Connect Discovery, RFC 8414), authorization, token and error responses, and standard claims.
- OAuth and OIDC error codes (RFC 6749 §4.1.2.1 and §5.2, OIDC Core §3.1.2.6) as typed values.
- PKCE (RFC 7636, `S256` only) and `at_hash`, as internal modules both sides import (decision 6).

### Client (`@codenhub/oidc/client`)

- Discovery, validated with an exact `issuer` match; or metadata given by hand (decision 5).
- Authorization requests with `state`, `nonce` and PKCE `S256`, returning a serializable pending object the app stores; the client holds no state.
- The callback: `state`, error responses, the RFC 9207 `iss` parameter, and the code exchange.
- ID token validation: signature through `jwt` and the provider's JWKS, `iss`, `aud`, `azp` for several audiences, `exp`, `iat`, `nonce`, `auth_time` under `max_age`, and `at_hash` when present.
- Refresh, userinfo (its `sub` must equal the ID token's), revocation, client credentials, RP-initiated logout URLs and back-channel logout tokens.
- Client authentication: `client_secret_basic`, `client_secret_post`, `private_key_jwt`, `client_secret_jwt`, and `none` for public clients with PKCE.

### Provider (`@codenhub/oidc/provider`)

- Endpoints: discovery, JWKS, authorization, token, userinfo, revocation (RFC 7009) and end-session.
- Authorization in a begin and a complete step, since login and consent UI belong to the app.
- Grants: `authorization_code`, `refresh_token` and `client_credentials`.
- Verification of every client authentication method the client supports.
- `prompt`, `max_age` with `auth_time`, and scopes mapped to claims. The app performs login and consent (decision 3) and the provider checks the outcome it reports (decision 16).
- The `iss` authorization response parameter (RFC 9207), advertised in discovery.
- RP-initiated and back-channel logout (decisions 37 and 53).
- Refresh tokens rotate on every use; reuse revokes the family, and a replayed code revokes every token issued from it (decision 10).
- JWT access tokens (RFC 9068) beside the default opaque ones (decision 36).
- The `OidcStore` interface the app implements (section 5), and an in-memory reference store under `@codenhub/oidc/testing`, not for production.

### Out of scope

These are left out to keep the surface small, not because they are bad.

- **Never supported:** implicit and hybrid flows, the password grant (ROPC), and PKCE `plain`.
- **Not planned:** device flow, CIBA, PAR (decision 38), DPoP, mTLS, dynamic client registration, request objects (JAR), JWE-encrypted tokens, front-channel logout and session management, token introspection, and deriving pairwise subjects in the provider (decision 60).

## 3. Design direction

- **Fetch API everywhere.** The provider takes a `Request` and returns a `Response`; the client uses an injectable `fetch`. It runs unchanged on Workers, Node 26+, Deno, Bun and inside any framework.
- **The package owns the protocol; the app owns everything else**: users, passwords, MFA, sessions and cookies, login and consent pages, persistence. The provider renders no HTML but the `form_post` page (decision 85) and never decides how a user authenticates.
- **Opinionated.** Secure choices are defaults or the only option, and rejected input is rejected loudly.
- **The client stays small.** Importing `oidc/client` never pulls in provider code.

## 4. Invariants

1. **PKCE `S256` is required by default**, confidential clients included; a missing or `plain` challenge is refused. A confidential client may go without it when it sends a `nonce` (decision 52); a public client never can, and a challenge that is sent is always enforced.
2. **`redirect_uri` matches byte for byte** against a registered value: no normalization, wildcards, prefixes or variable loopback ports (decision 38).
3. **No open redirects.** The provider redirects only to a redirect URI it verified for that client, and the types separate "send this error to the client" from "render an error yourself".
4. **Authorization codes** are single-use, consumed atomically, short-lived (60 seconds by default), and bound to the client, `redirect_uri`, PKCE challenge, `nonce`, scopes and the subject, `auth_time`, `amr` and `acr` the app reports. Tying the interaction to the browser's session is the app's job, by keeping the interaction in that session.
5. **Exact issuer matching** in discovery, ID tokens and the `iss` parameter. The one opt-in exception is a `{tenantid}` issuer template (decision 79).
6. **No token type confusion.** ID, access, refresh and logout tokens are never accepted for one another; `typ` and `aud` keep them apart.
7. **Client secrets** are verifiable without the provider seeing them in plaintext, and compared in constant time.
8. **Untrusted input never throws.** Requests, callbacks, discovery documents, token responses and JWKS produce results; programmer errors (bad options, an invalid store record) throw `TypeError`, at creation where possible.
9. **Bounded cost.** Request bodies, parameter counts and lengths are capped before parsing; duplicate parameters are refused, except `resource` (decision 59); outbound fetches are capped for size and time.
10. **Nothing secret leaks.** Codes, tokens, secrets, verifiers and claim values never appear in issues, logs, diagnostics or error responses, which are generic.
11. **HTTP hygiene.** Token and userinfo responses carry `Cache-Control: no-store`; the token endpoint accepts only a form `POST`; CORS follows decision 13, never on the authorization endpoint.
12. **Randomness** comes from `crypto.getRandomValues`, at least 128 bits for `state`, `nonce`, codes, verifiers and tokens.
13. **Codenhub conventions**, as in `jwt`: `{ ok: true, value } | { ok: false, error: { issues } }` results, frozen; ESM only, `sideEffects: false`, subpath exports.
14. **Dependencies.** The only runtime dependency is `@codenhub/jwt` (decision 19); no third-party runtime dependency. An injectable `fetch` and clock keep it runtime-agnostic.

## 5. The store interface

`OidcStore` (`src/provider/types.ts`) is where most real-world bugs live, so its TSDoc is a precise contract and `docs/store.md` explains it. Clients are found by `client_id`; interactions, codes and refresh tokens are saved and consumed by an atomic mark-as-used, so a replay is recognized and names its grant (decision 10); `revokeGrant` must also hide tokens of that grant saved after it. Plain Cloudflare KV is not atomic, so an adapter there needs D1 or Durable Objects. The provider hashes every code, token and interaction identifier before the store sees it (decision 8). The in-memory store implements the contract faithfully, and `storeConformanceCases` checks any adapter against it (decision 29).

## 6. Testing and acceptance

- **Interop**, devDependencies only: this client against panva's `oidc-provider`, this provider against panva's `openid-client`, and this client against this provider end to end.
- **OpenID conformance.** The provider passes the Basic OP and Config OP plans, and the client the RP plans where practical ([runbook](../../conformance/docs/runbook.md)).
- **Hostile input**, each case asserting the exact result: missing or `plain` PKCE; a wrong `code_verifier`; code reuse, which revokes its tokens; an expired code; a code used by another client or `redirect_uri`; `redirect_uri` variants (trailing slash, case, extra query, fragment, encoding, port, scheme); an unknown `client_id`, which must not redirect; duplicate parameters; oversized bodies and parameters; wrong content types and methods; refresh reuse, which revokes the family; an ID token as an access token; a mismatched discovery issuer; ID tokens with a wrong `nonce`, `aud`, `azp` or `iss`; an `iss` or `state` mismatch in the callback; slow, huge or malformed provider responses.
- **Leaks.** No token, code, secret or verifier appears in issues, logs, diagnostics or error responses.
- **Concurrency.** Two simultaneous redemptions of one code or refresh token: exactly one succeeds.
- **Runtimes.** Node and workerd, the latter against the built package.

### Checked and found sound

Audits checked these; do not raise them again without new evidence.

- Every provider option, grant, `authenticate` option, `backchannelLogout` request, client entry point and nested record object refuses unknown members, per `accessToken` format too.
- Both `*_auth_signing_alg_values_supported` members are `@codenhub/jwt`'s `JWS_ALGORITHMS`; `id_token_signing_alg_values_supported` comes from the signing keys.
- Every list read from the app or the store refuses holes and empty values, and the mirrored lists (prompt values, response modes, grant types, auth methods) agree.
- `metadata` cannot override a computed member, and prototype keys, depth and size are bounded.
- `authenticate` answers each RFC 6750 case with the documented status, challenge and code, `no-store` and no CORS.
- Revocation answers `400` for another client's token and `200` for an unknown one, reporting neither unknown token.
- The back-channel logout token and request meet Back-Channel Logout 1.0, `sid` included under `sessionRequired`.
- Diagnostics carry no token or secret.
- A non-canonical issuer or endpoint is refused, and a failed JWKS export is not cached.
- Duplicate parameters, invalid UTF-8 escapes, the pair, value, URL and body caps, a lying `content-length` and media types with parameters are refused on every endpoint that reads a form or query.
- A client assertion is checked for `iss`, `sub`, a single-string `aud` equal to the issuer, `jti` and the capped `exp`; secret and PKCE comparisons are constant-time, and a method mismatch reads as a wrong secret.
- The client compares `state`, `nonce` and `at_hash` in constant time, checks `iss` before `error`, substitutes and restricts `tid`, refetches keys for an unknown `kid` at most once per 30 seconds, and reads deeply nested JSON without overflowing the stack.
- `end_session` redirects only to a URI registered for the client the hint names, and ignores a hint of another `typ`.
- `URL`, `Request`, `Response` and `Headers` are detected structurally in every client method.
- The tarball carries no internal docs, conformance host, tests or source.
- An `http` loopback issuer: `@codenhub/jwt`'s peer floor accepts an `http` loopback JWKS; loopback detection matches `jwt`'s and refuses `http://127.1`, `http://LOCALHOST` and `http://localhost:80`.
- Without `client_id`, the claimed `iss` reaches only `findClient`, as a non-empty, well-formed string, and `iss` and `sub` must still verify as that client.
- A narrowed discovery list must be a subset of the computed one.
- `checkClient` follows `findClient`'s rules, never freezes the caller's objects, and drops members the provider does not read.

Open: whether the `form_post` page's `form-action` should allow the redirects a callback may follow, and whether `backchannel_logout_supported` should follow whether the app sends logout requests at all.

## 7. Decisions

Each entry is the current decision under a stable number that code and tests cite; numbers with no entry were superseded. Option signatures and limits are in the public docs and reference. Reversing a decision edits its entry and lists the old choice as rejected, as `docs/guidelines/documentation.md` asks.

### API shape and conventions

- **5. `discover` returns a result; `createClient` is synchronous and takes the metadata.** A discovery failure is then a result (invariant 8), and an app caches discovery by keeping the client. `createProvider` returns `{ metadata, handle, beginAuthorization, completeAuthorization, … }`; `handle` answers `null` for any URL it does not route, including authorization, which the app routes. Rejected: an async `createClient` that discovers, which must throw for untrusted input or return a result instead of a client.
- **6. The root export is types only.** PKCE and `at_hash` are internal; no consumer needs them, and exporting them later is additive.
- **17. Store, `claims` and callback failures propagate.** A throw or rejection makes the provider call reject. Rejected: answering `invalid_grant` for an outage, which hides it and signs users out.
- **19. `@codenhub/jwt` is a peer dependency.** Its keys are recognized only by the copy that created them, so the app and this package share one copy.
- **25. `OidcIssueCode` lists only codes an operation returns**; an OAuth code a provider sends stays in `provider_error`'s `params.error`. Rejected: the wide union kept as reserved, since narrowing after publishing breaks and widening does not.
- **40. A `POST` whose body was already read throws `TypeError`**, in `beginAuthorization`, `endSession`, token and revocation, before any check, since middleware that parsed the form is the app's bug. Rejected: `invalid_request` plus documentation, which leaves a generic refusal to debug; accepting parsed parameters, more surface for a mistake one rule prevents.
- **95. `createProvider` refuses a member that is not an option**, at the top level and in `endpoints`, `ttl` and `accessToken` (per `format`), naming it cut to 64 characters, because a misspelt lifetime or endpoint silently keeps the default. A client record's top level stays open, since a store may return whole rows. Rejected: a warning through `onDiagnostic`, which fires too late; checking client records whole.
- **98. A grant, `authenticate`'s options and `backchannelLogout`'s request refuse unknown members**, after `completeAuthorization`'s denial branch so the interaction is kept; a misspelt `sessionID` or `scope` otherwise drops `sid` or skips a check. `backchannelLogout` holds `sessionId` to visible ASCII. Rejected: leaving them open like `ClientRecord`, whose whole-row reason does not apply to objects the app writes in code.
- **103. Every client entry point refuses an unknown option** (`createClient` with `auth` per method, `backchannelLogout` and `tenantIssuer`; `discover`, `authorize`, `refresh`, `clientCredentials`, `userinfo`, `revoke`, `endSessionUrl`), quoting the name only when it looks like an identifier. `metadata` and `previous` are data and stay open. Rejected: checking some entry points only, which makes one typo an error in one call and silent in its neighbour.
- **105. A client record's `ttl` and `backchannelLogout` refuse members the provider does not read**, named as decision 95 names them; the record's top level stays open. Rejected: checking the whole record (decision 95); leaving nested objects open, which keeps a misspelt `ttl.acessToken` or `sessionRequried` silent.
- **101. `PendingAuthorization.nonce` is optional**, since plain OAuth clients send none. Rejected: a separate pending type and overload for those clients.
- **109. `ResponseMode` is not exported from `/provider`**; `InteractionRecord["responseMode"]` names it, and exporting it later is additive.
- **102. The public docs keep a plain voice.** They tell an operator how to keep tokens, subjects and secrets safe, often mid-incident, where a joke beside a security rule makes it easier to skim past. Rejected: the voice on pages without a security rule, which splits one reference into two registers.

### URLs and issuers

- **7. Issuer, endpoints, `jwks_uri` and back-channel logout URIs are `https`**, except an `http` loopback issuer (decision 111). Redirect URIs may use any scheme but `javascript:`, `data:`, `vbscript:` and `file:`, so native apps can register custom schemes.
- **22. URLs are visible ASCII, and client caps mirror the provider's.** Issuers, endpoint URLs and redirect URIs, on both sides, are `!` to `~` without `\`, because the URL parser rewrites the rest (spaces, controls, IDNA) and byte-for-byte matching (invariants 2 and 5) would then compare a string with a different URL; internationalized URLs are written as punycode and percent-encoding. The client refuses list, length and `maxAge` values the provider would refuse, so a caller's mistake fails at the call instead of as an unredirected error page; an `access_token` that is not printable ASCII is `invalid_token_response` (RFC 6749 §A.12). Rejected: leaving caps to the provider; comparing serialized forms of non-ASCII URLs.
- **24. `authorize` refuses an encoded URL over the provider's URL limit**, since per-value caps count characters before encoding. Rejected: lowering per-value caps to the worst encoding, which refuses legitimate ASCII values.
- **41. `endSessionUrl` puts no length cap on `idTokenHint`**: the provider issued it and decides what it accepts, and `client_id` is always sent. The other values and the URL limit still apply. Rejected: dropping an over-long hint silently; throwing on input the app does not control; raising this provider's cap only for its own short ID tokens.
- **96. The issuer and every configured endpoint must equal their WHATWG serialization**, except an empty path the parser turns into `/`, because a relying party compares `iss` against its own normalized copy and routes would never match. Rejected: normalizing silently, so `iss` differs from what was configured; allowing dot segments.
- **111. An `http` issuer on a loopback host is accepted behind `allowInsecureLoopback`** (off by default) on the provider; the client accepts one without an option, and only under it may endpoints be `http` on loopback, so a production document cannot downgrade a client. Loopback is `localhost`, `127.0.0.0/8` or `[::1]`, `@codenhub/jwt`'s definition (its decision 29), copied, and the string must be in serialized form. Local development has no TLS in Node.js and a self-signed certificate makes browsers warn (#707, #744). Rejected: `https` only; an unrestricted `allowHttp`, which a deployment can leave on; names under `localhost`, which resolve to loopback only by convention; a client option.
- **114. A provider endpoint may be `http` only when the issuer is an `http` loopback issuer**, so `createProvider` throws at startup for a combination every client refuses. A client record's `backchannelLogout.uri` is the relying party's URL and is unaffected. Rejected: publishing a document that fails at the first sign-in.
- **79. A multi-tenant `{tenantid}` issuer template is accepted, opt-in, as the one exception to invariant 5.** Microsoft Entra ID's multi-tenant endpoints publish a template no exact match can pass, and apps that work around it disable the issuer check entirely. `discover(…, { tenantIssuer: true })` and `createClient`'s `tenantIssuer` accept it; after the signature, `tid` must be a plain identifier (and listed, when `tenants` is given) and `iss` must equal the template with it substituted, for ID tokens, logout tokens, signed userinfo and the callback's `iss`. A template is never accepted by default, and the substitution is a fixed string. Rejected: a caller-supplied issuer predicate; accepting any issuer whose JWKS verified, which lets one tenant pass as another; a wildcard or regex issuer; requiring `tenants`.

### Authorization

- **1. The interaction handle is an opaque 256-bit identifier, kept server-side** and consumed atomically, so an interaction completes at most once. Rejected: a signed JWT handle in a cookie or form, which needs a key, replays until it expires, and grows with the request.
- **43. The app keeps the whole frozen `AuthorizationInteraction`** in its server-side session, since its pages need `clientId`, `scopes`, `prompt` and the rest. Rejected: a `findInteraction` store method, a required method for a value the app already has; reopen only for a flow that reaches consent without the app's session, as an optional method.
- **3. Consent belongs to the app**, which passes the granted scopes to `completeAuthorization`. Rejected: a provider-side consent store, a table and policy the app owns anyway.
- **16. `completeAuthorization` throws `TypeError` when the app's outcome contradicts the request**: scopes not requested or no `openid`, or an `authTime` failing `prompt=login` or `max_age`. These are login-flow bugs, and a code would silently skip the step the client asked for.
- **32. `max_age` is measured at the request, on both sides**, as OIDC Core §3.1.2.1 judges it; the provider compares with the interaction's `createdAt` and the client with `PendingAuthorization.requestedAt`. Measured later, `maxAge: 0` fails every sign-in. Rejected: refusing `maxAge: 0`; a clock tolerance as the remedy, which loosens every other check.
- **50. `acr_values`, `claims_locales` and `display` reach the app** on the interaction, for it to honor; the `acr` it reports says what it did. The `claims` parameter stays unsupported.
- **52. A confidential client may go without PKCE when it sends a `nonce`** (`ClientRecord.requirePkce`, `true` by default, never `false` for a `none` client). A code issued without a challenge refuses a token request with a `code_verifier` (RFC 9700 §2.1.1). Turning it off is the operator's assurance that the client checks the `nonce` (OAuth 2.1 §7.5.1.1); the OpenID conformance plans and many relying-party libraries send no challenge. Rejected: a setting that waives the `nonce` too; requiring PKCE always, which fails most conformance modules.
- **62. A sign-in honors the client's record as it is at completion.** A removed client, redirect URI or `authorization_code` grant answers `interaction_not_found` without a redirect; the code and the first tokens hold only the scopes and resources the record still lists (decisions 56 and 59), so an admin's edit takes effect at once (invariant 3). Rejected: failing the sign-in when a scope or resource was removed.
- **70. An `id_token_hint` at authorization is verified and handed to the app as `idTokenHint`, not enforced.** A hint issued to another client redirects with `invalid_request`; one that does not verify is ignored. The app compares it with its session, since the provider keeps none. Rejected: enforcing it in the provider; saving it on `InteractionRecord`.
- **72. A subject is 1 to 255 characters of visible ASCII** (OIDC Core §2), refused with `TypeError` otherwise, because relying parties compare it byte for byte and a lookalike names another user. Rejected: any non-empty string.
- **85. The provider answers `response_mode=form_post` with a fixed page, the one HTML it renders.** Relying parties such as ASP.NET's middleware default to it, and the query leaks codes into history, logs and `Referer`. The mode applies to every response once the redirect URI is verified, and is saved as the optional `InteractionRecord.responseMode`. The page escapes every value and carries a strict CSP with the script's hash and `form-action` of the redirect origin, left out when a CSP source cannot express the host. Rejected: returning parameters for the app to render, an XSS-prone template; the fragment mode; JARM.
- **86. `prompt=create` reaches the app, and unrecognized parameters reach it as `extensions`**, a frozen own-property record within the front-channel limits, absent when empty, so an app can tell a sign-up request from a login. Rejected: an always-present `{}`; passing `claims` through; a configurable allow-list.
- **87. The app can deny with `temporarily_unavailable`, `server_error` or `unmet_authentication_requirements`**, so an outage or an unmet `acr` is not reported as `access_denied`. Rejected: any string, which lets a typo reach clients as an unknown code.

### Client authentication

- **9. Client secrets are random 256-bit values stored as SHA-256 digests**, compared in constant time; a fast hash suffices for a value nobody chooses. Rejected: a password hash such as PBKDF2, a deliberate delay on every token request for no gain. `client_secret_jwt` needs the secret itself, as `SecretKey`s in the record (decision 82).
- **48. A secret method holds `secretHashes`, a non-empty list**; every entry is compared, so timing does not tell which matched, and rotation adds the new digest before removing the old. Rejected: `string | string[]`, an either-or persisted shape; a single `previousSecretHash`.
- **82. `client_secret_jwt` registers a non-empty `keys` list**, each verified through its own key set and all tried, for rotation like `secretHashes`; `@codenhub/jwt` picks one key per `alg` without a `kid`. Rejected: `key | keys` side by side; a `kid` on each key.
- **15. The provider never decodes an unverified assertion payload.** It finds the client from `client_id` or, without one, from the assertion's claimed `iss` (decision 110), then verifies with that client's keys.
- **110. An assertion may omit `client_id`** (RFC 7521 §4.2): the claimed `iss` reaches `findClient` through the `keys` function of `@codenhub/jwt`'s verifier (its decision 47), and `iss` and `sub` must verify as that client; a missing or malformed `iss` is `client_credentials_missing` without a store call. Rejected: requiring `client_id`, which refuses libraries that omit it (#615).
- **66. An assertion's `aud` must be the issuer as a single string**, per draft-ietf-oauth-rfc7523bis, since a token endpoint URL is the value a server posing as another can claim. The client signs the issuer by default; `ClientAuth.audience: "token_endpoint"` serves providers that refuse it. Rejected: accepting both audiences; signing the token endpoint by default.
- **23. Assertions get 60 seconds of clock tolerance and an `exp` at most 300 seconds ahead (RFC 7523 §3), and `jti` is required but not tracked.** A replay within the window only authenticates the client, and for a `client_credentials` client mints access tokens for up to 360 seconds, which the docs state; decision 66 confines capture to this provider's token endpoint over TLS. Rejected: a `jti` table, a write per token request in every adapter; no tolerance, which fails honest clients.
- **93. A `private_key_jwt` header may carry only `x5t` and `x5t#S256`**, of exact lengths, so Entra ID finds a certificate credential. Rejected: an open header, partly refused by `jwt` and able to contradict the key; computing thumbprints from certificates; hex thumbprints.
- **99. Advertised assertion algorithms are `@codenhub/jwt`'s `JWS_ALGORITHMS`**, the verifier's own list, so the two cannot drift. Rejected: a separate list; narrowing the verifier.

### Tokens and grants

- **2. Access tokens are opaque by default**, 256 random bits stored hashed, revocable at the store. Rejected: JWT by default, which cannot be revoked before expiry.
- **36. JWT access tokens (RFC 9068) are an option**, `accessToken: { format: "jwt", audience }`, signed with the first signing key and typed `at+jwt`; they are stored by digest too, so userinfo and revocation work, and a resource server sees a revocation only at expiry, bounded by `ttl.accessToken`. Rejected: a verifier helper here, which `jwt` already is; leaving them out of the store.
- **8. The provider hashes before it calls the store**: codes, tokens and interaction identifiers arrive only as base64url SHA-256 digests.
- **10. A replayed code or reused refresh token revokes its grant.** A code exchange starts a grant that every later token joins; consumption is an atomic mark-as-used so a replay names the grant, and `revokeGrant` also covers tokens saved afterwards by requests in flight.
- **91. A lost refresh response signs the user out**, as decision 10 requires; the client docs say to persist a rotated token before use and not to retry blindly. Rejected: a grace period for the previous token (RFC 9700 §4.14.2), which needs more store state and reopens the replay window.
- **27. Revocation (RFC 7009) uses the existing store methods**: an access token is found with `findAccessToken`, a refresh token spent with `consumeRefreshToken`, and either revokes its whole grant (§2.1). Unknown tokens get `200` (§2.2), `token_type_hint` is ignored, and another client's token is `invalid_request`, its spent refresh token's grant still revoked since it has leaked. Rejected: a revoke-by-token store method; a non-consuming lookup (decision 20).
- **11. A refresh family keeps the code exchange's expiry**, so it lives at most `ttl.refreshToken`; a refresh token is issued only when `offline_access` is granted.
- **20. A code or refresh token is consumed before any check that needs its record.** The store offers only atomic consumption, so checks needing only the request run first (verifier shape, `openid`, scopes and resources the client's record does not list) and record checks after, burning the value. Rejected: a non-consuming lookup, a store method and a read-then-write window; reopen only for a real client that sends such requests.
- **31. Settled behaviors.** A refresh `scope` must include `openid`, checked before consumption, and userinfo answers `insufficient_scope` for a token without it (OIDC Core §5.3). A failing `Authorization` header gets the Basic challenge (RFC 6749 §5.2). A registered redirect URI's query is kept byte for byte. Invalid percent-encoded UTF-8 is `malformed`, not U+FFFD. Empty `ui_locales` entries are dropped. The client strips a JSON byte order mark, accepts metadata that reuses objects, type-checks every typed claim, and refuses an assertion key whose algorithm the provider does not advertise.
- **35. Client credentials (RFC 6749 §4.4) is gated per client by `grantTypes`**, only for a client that authenticates. Without `scope` it gets every scope of the client but `openid` and `offline_access`; the subject is the client (RFC 9068 §2.2); no ID or refresh token is issued; each token is its own grant. The client's `redirectUri` is optional. Rejected: `refresh_token` as its own grant type, which `offline_access` already decides; a separate record type for service clients.
- **12. ID tokens carry protocol claims, and scope claims come from userinfo** (OIDC Core §5.4), unless the client opts in (decision 55): `typ: JWT`, `auth_time`, `nonce`, `amr`, `acr`, `sid` and `at_hash` when they apply.
- **51. ID tokens are signed with the client's `idTokenSigningAlg`, else the first `RS256` key, else the first key**, because OIDC requires `RS256` support and Registration makes it the default. Rejected: the first signing key, which broke `RS256`-only relying parties; always `RS256`, which forbids a provider without RSA keys.
- **55. `ClientRecord.idTokenClaims` puts scope claims in that client's ID tokens**, for relying parties that never call userinfo (Kubernetes' OIDC authenticator, many "Sign in with" integrations). Protocol claim names are dropped from the callback's result, and claims are fetched before a refresh token is saved, so a failing callback leaves no token the client never receives. Rejected: a provider-wide option, which puts personal data in every client's tokens; both a default and an override.
- **47. A grant carries the app's `sessionId`, emitted as `sid`** in every ID token of the grant and kept through rotation, so the app can end one session's tokens and back-channel logout can name it. Rejected: returning `grantId` for the app to map, a second table without `sid`.
- **49. Token lifetimes may be set per client** in `ClientRecord.ttl`, within the provider's bounds; the interaction lifetime stays provider-wide.
- **54. `onRefresh` lets the app refuse a refresh** after the record checks; `false` answers `invalid_grant` and revokes the grant, so a disabled user stops refreshing at once. Rejected: revoking grants on every access-ending action, which one forgotten path breaks; a store method listing grants by subject.
- **80. `onRefresh` receives the sign-in's `authTime`, `amr`, `acr`, the family's `resources`, `issuedAt` and `expiresAt`**, so idle-timeout and step-up policies need no store read; `RefreshTokenRecord.issuedAt` is optional and set at each rotation. Rejected: an `idleTimeout` option, one policy where a callback serves all.
- **56. Configuration changes by rebuilding the provider, a client may hold scopes the provider does not list, and a refresh narrows to the record.** `createProvider` does no I/O and keeps no state, so apps rebuild it when keys, scopes or options change; a scope the client's record lists is accepted, and releases claims only when the `scopes` option names it. A refresh issues only the family's scopes the record still lists, and the family keeps its stored scopes so relisting restores them. Rejected: setters or a reload method, mutable state Worker isolates would not share; revoking the family when the record loses a scope; leaving narrowing to `onRefresh`.
- **108. A family keeps rotating after the record drops `offline_access`**, though no new family starts. Rejected: revoking every family of the client on its next refresh, which `revokeGrant` and `onRefresh` already allow.
- **58. `accessTokenClaims` adds the app's claims to JWT access tokens**, minus every claim the token sets or could set; it runs before the next refresh token is saved, and is a `TypeError` with opaque tokens. A resource server verifying offline learns the user's roles without a call back. Rejected: claims by scope, which ties roles to consent; a per-client option, since the audience names the resource server; storing claims on the record.
- **59. Resource indicators (RFC 8707) restrict a token's audience**, the one parameter that may repeat. `ClientRecord.resources` lists what a client may name; authorization redirects with `invalid_target` otherwise; the token endpoint checks the client's list before consumption and the grant's after. The audience is the request's resources, else the grant's, else `accessToken.audience` for a JWT. A refresh with none narrows to the family's resources the record still lists. The client takes a `resource` option on `authorize`, `refresh` and `clientCredentials`. A token for one API that another accepts is a confused deputy. Rejected: naming at the token endpoint a resource authorization did not, which grants what the user never saw; narrowing in `completeAuthorization`; leaving refresh narrowing to `onRefresh`.
- **81. An access token record carries `grantType`, `authTime`, `amr` and `acr`**, returned by `authenticate`, so an API can tell a client's token from a user's and a step-up sign-in from a password one; the claims callbacks receive `grantId` and `sessionId`. Rejected: deriving `grantType` from `subject === clientId`, which breaks when they collide.
- **84. `verificationKeys` are published and accepted but never sign**, so a rotation pre-publishes the new key, swaps it into `signingKeys`, and later drops the old one without loading retired private keys. Their algorithms are not advertised for ID tokens. Rejected: a per-key `use: "verify"` flag in `signingKeys`; advertising them.

### Resource servers

- **57. `authenticate` checks a bearer token for the app's own API**: digest lookup, expiry, audience, then scopes, returning the record or a ready RFC 6750 response and a `reason`; audience first, so a token for another API learns nothing of this one's scopes. It reports nothing to `onDiagnostic`. Rejected: a provider-routed resource endpoint; a boolean or bare record; reporting API traffic as diagnostics.
- **63. Userinfo does not check an access token's audience.** `callback` names no resource, so its token's audience is the grant's, and refusing it would break sign-in; the docs tell the app to list in `resources` only servers it trusts with those claims. Revisit when a consumer lists a server it does not operate.
- **74. A token whose client the store no longer finds is refused** at userinfo and `authenticate` (`access_token_client_unknown`), so disabling a client cuts off its opaque tokens at once, for one store read. Rejected: revoking a client's grants on removal, which needs a listing method and still misses tokens in flight.

- **46. A remote key set in a client record is one object per client**, reused across `findClient` calls, so its cache and cooldown hold; and a resource server compares `sub` with `client_id` before taking it for a user, since a client credentials token's `sub` is the client (RFC 9068 §5). Rejected: caching key sets in the provider, keyed on records the store owns.

### Logout

- **37. RP-initiated logout is a stateless validation step.** `endSession(request)` returns who asked and a verified `redirect`, or a failure the app renders; a `post_logout_redirect_uri` must match the client's `postLogoutRedirectUris` byte for byte. A hint must verify as this provider's ID token (`typ: JWT`); one issued to another client than `client_id` is `invalid_request`, and one that does not verify is ignored. `endSessionUrl` always sends `client_id`. Rejected: a store-backed logout interaction.
- **45. An expired `id_token_hint` is accepted when expiry is its only fault**, verified with `@codenhub/jwt`'s `allowExpired` (its decision 33), whatever its age, while its key is among the provider's; a hint whose `exp` precedes its `iat` is refused. Logout 1.0 asks providers to accept expired hints, and relying parties that send only the hint otherwise lose their redirect. Rejected: decoding an unverified payload; a limit on how long ago it expired, which key rotation already provides; requiring `client_id` of every relying party.
- **69. `id_token_hint` is as long as an ID token the client accepts**: exempt from the parameter cap and verified with decision 64's limit, with a larger body allowed at the authorization and end-session endpoints. Rejected: raising the cap for every parameter.
- **75. `EndSession.sessionId` names the hint's `sid`**, so the app can end that session only. Rejected: leaving the app to decode the hint.
- **53. Back-channel logout is a request the app sends.** `backchannelLogout({ clientId, subject?, sessionId? })` returns a `POST` `Request` with a `logout_token` signed like that client's ID tokens, typed `logout+jwt`, with `redirect: "manual"` so a bearer credential never follows a redirect; the app tracks sessions and owns sending, timeouts and retries, so the provider makes no outbound requests. On the client, `readBackchannelLogout` and `verifyLogoutToken` run Back-Channel Logout 1.0 §2.6 with the ID token's key set; `typ` must be `logout+jwt`, `nonce` is refused, and the ID token check refuses `logout+jwt`. Replay tracking and the response are the app's. Rejected: the provider sending requests; accepting a token without `typ`, since tightening later breaks; a `jti` store in the client; `sessionRequired` per call; a separate key set; a response helper before apps show what they need.

### Discovery and HTTP

- **13. Discovery, JWKS, token and userinfo answer any origin**, preflights included; none reads ambient credentials, so another origin can do nothing it could not do from a server. The authorization endpoint never has CORS.
- **14. Error responses never carry `error_description`**: a bare code, a `WWW-Authenticate` challenge, or a redirect with `error`, `state` and `iss`.
- **42. Parsing details.** Userinfo accepts `Bearer` with `1*SP` (RFC 6750 §2.1) and exposes `WWW-Authenticate` to cross-origin readers. Form `POST`s refuse a charset other than UTF-8. A special-scheme URL needs `//` after the scheme, since the parser rewrites `https:app.example/cb` into a URL a browser resolves against the provider's origin. A `scopes` option given as an array is a `TypeError`. Rejected: a conformance case racing consumption against revocation, which cannot tell a correct adapter from a broken one; cases for records past `expiresAt`, which fail adapters that purge or set a TTL as the contract allows.
- **88. `metadata` adds discovery members the provider does not compute**, deep-frozen JSON data within depth and size bounds, such as `ui_locales_supported`. Rejected: overriding computed members, which lets the document drift from what endpoints enforce; typed options per member.
- **112. `metadata` may narrow five computed lists** (grant types, both auth-method lists, scopes, prompt values) to a subset, keeping `authorization_code` and `openid`; a prompt value it leaves out is refused with `invalid_request`, per Initiating User Registration §4.1, so a relying party does not pick a feature the app does not offer. Grants, auth methods and scopes stay advertised only; client records decide. Rejected: top-level `grantTypes`, `authMethods` and `prompts` options, whose names suggest enforcement; enforcing them per request.
- **60. `subjectTypes` advertises pairwise subjects the app derives**; the provider never derives or checks a subject, and `provider.md` shows an OIDC Core §8.1 derivation. `ClientRecord` has no `subjectType`, since the choice is the app's where it computes the subject. Rejected: deriving in the provider from a salt, which lacks the sector identifier and the mapping back; a `subjectType` field checked against the option.

### Store and records

- **26. The in-memory store keeps every record, has no clock, and saves and returns copies, every client record list included**, so a provider on a test clock behaves predictably. Rejected: documenting a clock it must share; a `purgeExpired` method.
- **29. `storeConformanceCases` runs with any test runner**: each case is a name and `run(createStore)` rejecting with an `Error` naming the broken rule. The contract states that saves never overwrite, the revocation check is atomic with consumption, and adapters purge expired rows while keeping replay and revocation markers as long as they matter. Rejected: a suite bound to one runner.
- **33. The cases seed clients through `createStore({ clients })`**, so `findClient` is tested. Rejected: documenting that it is not.
- **65. What the cases check of a client record, and what they cannot**: every optional field, and a `client_secret_jwt` key that still verifies; no `private_key_jwt` seed, since a `KeySet` cannot be exported; no proof of atomicity against an adapter whose single connection serializes queries, as `store.md` says. `authenticate`'s `audience` stays optional.
- **100. The cases ignore a store's own members on every record**, so whole rows pass; listed fields still compare exactly.
- **106. The cases read a client field holding its default as absent** (`grantTypes` of `["authorization_code"]`, empty lists, `ttl: {}`, `requirePkce: true`, `idTokenClaims: false`, `sessionRequired: false`), for SQL columns with defaults. Rejected: requiring nullable columns; not comparing those fields, which would hide PKCE turned off.
- **68. `findClient` matches the identifier byte for byte**, and the provider treats a record with another `clientId` as no client, so a case-insensitive collation cannot answer `APP` with `app`'s record. Rejected: normalizing identifiers in the provider.
- **71. `CodeRecord` has no `maxAgeRequested`**, which nothing read. Rejected: keeping it for a future reader.
- **76. The provider reads `null` as absent in the optional fields of interaction, code, access token and refresh token records**, through a compile-checked list per type, since SQL adapters return `NULL` for unset columns. Client records stay strict: they are configuration, and a loud `TypeError` finds a bad row where `null`-as-absent would quietly change behavior. Rejected: the same for client records; refusing `null` in token records; normalizing in each handler.
- **104. Those four records, and the consumption answers, are type-checked when read back**; a malformed field, including a `null` required one, throws `TypeError` naming the store method and field, never the value; a replay must name its `grantId`. The provider's clock is checked too. An `expiresAt` kept as text otherwise never expired, and a list kept as a string matched scopes by substring. Rejected: fail-closed comparisons alone; relying on the conformance cases.
- **113. `provider.checkClient(record)` applies `findClient`'s rules** and returns the resolved copy or one `invalid_client_record` issue with a `path`, from one internal source, so an admin form refuses what would otherwise fail every sign-in (#709) and apps stop copying rules that drift (#546). Rejected: a standalone function taking algorithms; exporting single validators; every failure instead of the first; a message field.
- **90. Ending a user's, session's or client's grants is the adapter's indexed sweep plus `revokeGrant` per grant**, with the race it leaves and two ways to close it, documented in `store.md`. Rejected: `revokeSubject`, `revokeSession` and `revokeClient` methods, which every adapter would carry and which still miss grants in flight.

### Diagnostics

- **28. `onDiagnostic` reports why the token, userinfo and revocation endpoints refused a request**, as a frozen `{ endpoint, reason, status, clientId? }` from a fixed vocabulary, awaited so a throw propagates; values come only from store records, never the request. Authorization failures already return issues. Rejected: logging inside the package; reasons in `error_description`.
- **61. `onDiagnostic` receives the request as its second argument**, so an audit log can record the user agent and address; `provider.md` says what never to log. Rejected: copying chosen headers into the diagnostic; an unread clone of the body, which hands over the secrets.
- **89. A diagnostic names the `grantId` and `subject` of record, and a revocation is reported as `token_revoked`**, since a revocation is what an audit log most needs; `provider.md` and `security.md` note that a subject is personal data. Rejected: a separate `onEvent` callback; leaving out `subject`.

### Client

- **21. A refresh whose ID token fails validation returns no tokens**, since the response cannot be trusted. Rejected: tokens beside the issues.
- **34. `userinfo` throws `TypeError` for an access token that is not printable ASCII**, which `fetch` would reject as a retryable network failure.
- **44. The client's clock tolerance defaults to 60 seconds**, the provider's for assertions, because with 0 every `iat` from a provider a second ahead failed; it applies to `max_age` too, and `clockTolerance: 0` restores the exact bound. `@codenhub/jwt` keeps 0. Rejected: 0, following `jwt` decision 6, which fails honest providers; changing `jwt`'s default.
- **64. The client accepts an ID token of up to 65536 characters**, `jwt`'s ceiling and the response cap, since an `idTokenClaims` token with a few hundred groups failed after the code was spent. Rejected: refusing large tokens at the provider; documenting the limit only.
- **73. A callback URL that is not absolute throws `TypeError`, and an `expires_in` of one to ten digits as a string is read as a number**, since refusing it after the code is spent locks users out. Rejected: RFC 6749 §5.1's strict number.
- **77. `authorize` sends the remaining OIDC request parameters, takes provider-specific ones through `extraParameters`, and refuses a name it sets or an option covers**, because overriding one breaks PKCE, `state` or validation, and `request`/`request_uri` would replace the whole request. A built URL stays within the provider's parameter count. `claims_parameter_supported` is not checked, since providers that honor it often do not advertise it. Rejected: unchecked extras; an extra overriding an option; a separate length cap; checking `claims_parameter_supported`.
- **78. `responseMode: "form_post"` is supported, and `callback` takes the `Request`**, whose method must match `pending` before any body is read; the body is read under the back-channel limits. `SignIn.parameters` carries the other response parameters, unvouched for. Rejected: accepting either channel, which lets an attacker choose; `code` in `parameters`; parsing Apple's `user`.
- **83. `createClient({ openid: false })` is a plain OAuth 2.0 client** without ID tokens, nonce or logout methods. A token response with `error` is `provider_error` at any status, and requests send `Accept: application/json` (GitHub). Comma-separated `scope` is kept unsplit. Rejected: a separate `createOAuthClient`; inferring the mode from missing metadata; splitting on commas.
- **92. A refreshed ID token is checked against `previous`**, the session's claims, per OIDC Core §12.2: same `sub`, `iss`, `aud` as a set, `azp`, and `auth_time` when both carry one, as `id_token_mismatch` or `subject_mismatch`; a present `nonce` must match. Rejected: `subject` beside `previous`; requiring `auth_time` on both; ordered `aud`.
- **94. A signed userinfo response (`application/jwt`) is verified** with the provider's keys and ID token algorithms; it must carry `iss` and `aud` (OIDC Core §5.3.2, errata set 2), checked as for ID tokens, while `exp` is not required. A JWE is `invalid_userinfo` with `reason: "encrypted"`. Plain OAuth clients accept JSON only. Rejected: decoding without verifying; `iss` and `aud` optional, as errata set 1 read; JWE support.
- **107. `callback` reads a URL by its `href`**, so structural `URL`s such as Next.js's `nextUrl` work; `readBackchannelLogout` uses the same shape check. Rejected: narrowing the type, which TypeScript cannot make nominal.

### Not planned

- **38. Not planned until a consumer brings its case:** loopback redirect URIs with variable ports (RFC 8252 §7.3), since the exact match of invariant 2 is simpler and the SSO application's clients are web apps; PAR (RFC 9126), since no client sends large or sensitive parameters; front-channel logout and session management, which need the provider to reach browsers. Rejected: keeping them as "later".
