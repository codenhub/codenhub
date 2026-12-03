---
status: DRAFT
last_updated: 2026-12-02
scope: What follows the `@codenhub/oidc` 0.2.0 release.
---

# Roadmap

## Purpose

This records what comes after 0.2.0, the release the SSO application (Symbolon) builds on. The scope, invariants and decisions are in [scope.md](scope.md); the design is in [architecture.md](architecture.md). It is a draft until the maintainer reviews it.

An item below that changes a contract, such as a record the store persists, a client record field, an option, or a recorded decision, is a proposal until the maintainer approves it, and its approval is recorded in scope.md section 8 with its reasons and the alternatives it rejected. An item that reverses a decision names what that decision did not weigh, as `docs/guidelines/documentation.md` asks.

## Current Focus

- **The SSO application builds on 0.2.0.** It is the package's first real consumer, and 0.1.0 was the judgment that it can build on the package without a breaking change (`docs/specs/packages-lifecycle.md`, "Versioning"). 0.2.0 ships what it found missing in 0.1.0 (scope.md decisions 110 to 113), none of it breaking. What it finds that the public API needs ships in the release that makes it, as a breaking change if it is one. Its `OidcStore` adapters, its endpoints and its logout are where the record shapes and options are first used for real.
- **Waiting for the next release: scope.md decision 114.** `createProvider` now refuses an `http` loopback endpoint beside an `https` issuer under `allowInsecureLoopback`, a configuration no client accepted. It narrows what 0.2.0 accepts, so the next release is a minor one and lists it under Changed.
- **Translations, once people use the package.** A package people use is translated into every supported locale (`docs/specs/packages-translations.md`). Until the SSO application runs on it, translation stays optional, since the surface may still change.

## Later / Possible

Pairwise subject identifiers shipped as the `subjectTypes` option (scope.md decision 60).

## Not Planned

- Implicit and hybrid flows, the password grant, and PKCE `plain` (scope.md section 2, "Never supported").
- Tracking client assertion `jti` values (scope.md decision 23).
- A non-consuming refresh token lookup, unless a real client needs it (scope.md decision 20).
- Loopback redirect URIs with variable ports, PAR, front-channel logout and session management. Each waits for a consumer and its case (scope.md decision 38). Back-channel logout shipped (decision 53), and so did pairwise subjects (decision 60).
- Device flow, CIBA, DPoP, mTLS, dynamic client registration, request objects, JWE-encrypted tokens and token introspection (scope.md section 2).

## Notes

- **Userinfo reads the token only from the `Authorization` header.** The Basic OP plan's `oidcc-userinfo-post-body` warns on the `401` rather than failing (2026-11-26 run), so nothing changes: RFC 6750 §2.2 makes the body method optional, and a token in a form body is where logs and caches see it.
- **The SSO application's docs are behind this package.** Its scope says 0.0.1 has no logout support, and the first step of its roadmap is logout here. 0.0.1 has RP-initiated logout (decision 37), and 0.1.0 adds back-channel logout (decision 53).

### The OpenID conformance suite

The 0.1 criterion (scope.md decision 39) was that the provider passes the Basic OP and Config OP plans, and it does. Both plans ran on 2026-11-26 on the certification suite, against [`packages/oidc/conformance`](../../conformance/docs/runbook.md) deployed from `main` at `faa666c2` with the host's login page added, @codenhub/oidc 0.0.1 in `package.json` and unreleased:

- **Config OP** (plan `EDo9oul75c76q`): passed.
- **Basic OP** (plan `NXWZdJ2wDezl7`): 26 of 35 modules passed. `oidcc-ensure-request-without-nonce-succeeds-for-code-flow` failed, as argued below. Four modules end in REVIEW with the screenshot the suite captured, the second login of `oidcc-prompt-login` and `oidcc-max-age-1` and the error page for an unregistered redirect URI in two more. Three warn: userinfo refuses a token in the body (Notes), the ID token has no `acr` because the host passes none, and `oidcc-claims-essential` asks through the `claims` parameter, which discovery says is unsupported. The request object module skips on `request_not_supported`. The runbook's "What to expect" has each.

No module failed for a reason that is a provider defect, so the run found nothing to change in the package.

The client's RP plans, which section 7 of scope.md asks for where practical, ran on 2026-11-27 from [`src/rp-run.ts`](../../conformance/src/rp-run.ts), on `main` at `2c4c5ce5` with that script added. The suite's provider never calls the relying party, so the script plays the browser and the client from one machine and nothing is deployed. They ran before the release because a client defect found after it would stay in a version that cannot be replaced:

- **Basic RP** (plan `a99mjrzUIkMz4`): 13 of 14 modules passed, and each module that sends a bad ID token or userinfo response was refused for the reason it tests.
- **Config RP** (plan `KMoHMpn7sh2d1`): 5 of 6 modules passed, the key rotation among them.
- In both, `oidcc-client-test-idtoken-sig-none` skips: the client refuses an unsigned ID token, which the suite accepts.

Both RP plans ran again on 2026-11-29 on the 0.1.0 release commit, `1f5213ea`, as plans `ot6jil69Zm2lJ` (Basic RP) and `uSCoWC8upykPV` (Config RP), with every module's result and the client's issue in each module identical to the first run. The OP plans were not run again, since that needs a deploy.

No module found a client defect. The runbook's "What to expect from the RP plans" has each module's outcome. Discovery's `id_token_signing_alg_values_supported` must list `RS256` for the Config OP plan, so the conformance host signs with an RS256 key. That key is this plan's, not a recorded decision; scope.md decisions 30 and 39 record only that the run waits for a deployable host and stays the 0.1 criterion.

**PKCE.** Most modules of the Basic OP plan send no `code_challenge`, so the suite's clients are registered with `requirePkce: false` (scope.md decision 52), and one control client keeps it on; the host fails if the control client accepts a request without PKCE. `oidcc-ensure-request-without-nonce-succeeds-for-code-flow` sends neither PKCE nor a `nonce` and is a known failure, argued in the certification submission.

## References

- [The SSO application's scope](https://github.com/codenhub/symbolon/blob/main/docs/scope.md) and [roadmap](https://github.com/codenhub/symbolon/blob/main/docs/roadmap.md).
- PKCE in the conformance plans, from other providers' runs: [hearth-auth/hearth#780](https://github.com/hearth-auth/hearth/issues/780), [fells-code/seamless-auth-oidc-provider#29](https://github.com/fells-code/seamless-auth-oidc-provider/pull/29), [Tjeerd-menno/open-identity-stack#303](https://github.com/Tjeerd-menno/open-identity-stack/issues/303), [clavis-id/clavis#45](https://github.com/clavis-id/clavis/pull/45).
- [OpenID Connect Back-Channel Logout 1.0](https://openid.net/specs/openid-connect-backchannel-1_0.html).
