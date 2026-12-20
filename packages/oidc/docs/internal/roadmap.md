---
status: DRAFT
last_updated: 2026-12-20
scope: What follows the `@codenhub/oidc` 0.3.0 release.
---

# Roadmap

## Purpose

This records what comes after 0.3.0, the release the SSO application (Symbolon) builds on. The scope, invariants and decisions are in [scope.md](scope.md); the design is in [architecture.md](architecture.md). It is a draft until the maintainer reviews it.

An item below that changes a contract, such as a record the store persists, a client record field, an option, or a recorded decision, is a proposal until the maintainer approves it, and its approval is recorded in scope.md section 7 with its reasons and the alternatives it rejected. An item that reverses a decision names what that decision did not weigh, as `docs/guidelines/documentation.md` asks.

## Current Focus

- **The SSO application builds on 0.3.0.** It is the package's first real consumer, and 0.1.0 was the judgment that it can build on the package without a breaking change (`docs/specs/packages-lifecycle.md`, "Versioning"). 0.2.0 ships what it found missing in 0.1.0 (scope.md decisions 110 to 113), none of it breaking, and 0.3.0 refuses an `http` loopback endpoint beside an `https` issuer, a configuration no client accepted (decision 114). What it finds that the public API needs ships in the release that makes it, as a breaking change if it is one. Its `OidcStore` adapters, its endpoints and its logout are where the record shapes and options are first used for real.
- **Translations, once people use the package.** A package people use is translated into every supported locale (`docs/specs/packages-translations.md`). Until the SSO application runs on it, translation stays optional, since the surface may still change.

## Not Planned

- Implicit and hybrid flows, the password grant, and PKCE `plain` (scope.md section 2, "Never supported").
- Tracking client assertion `jti` values (scope.md decision 23).
- A non-consuming refresh token lookup, unless a real client needs it (scope.md decision 20).
- Loopback redirect URIs with variable ports, PAR, front-channel logout and session management. Each waits for a consumer and its case (scope.md decision 38).
- Device flow, CIBA, DPoP, mTLS, dynamic client registration, request objects, JWE-encrypted tokens and token introspection (scope.md section 2).

## Notes

- **Userinfo reads the token only from the `Authorization` header.** The Basic OP plan's `oidcc-userinfo-post-body` warns on the `401` rather than failing, so nothing changes: RFC 6750 §2.2 makes the body method optional, and a token in a form body is where logs and caches see it.
- **OpenID conformance.** The provider passes the Basic OP and Config OP plans, and the client the Basic RP and Config RP plans except `oidcc-client-test-idtoken-sig-none`, which it skips by refusing an unsigned ID token. The [runbook](../../conformance/docs/runbook.md) has each module's outcome and the argument for the nonce module.

## References

- [The SSO application's scope](https://github.com/codenhub/symbolon/blob/main/docs/scope.md) and [roadmap](https://github.com/codenhub/symbolon/blob/main/docs/roadmap.md).
- PKCE in the conformance plans, from other providers' runs: [hearth-auth/hearth#780](https://github.com/hearth-auth/hearth/issues/780), [fells-code/seamless-auth-oidc-provider#29](https://github.com/fells-code/seamless-auth-oidc-provider/pull/29), [Tjeerd-menno/open-identity-stack#303](https://github.com/Tjeerd-menno/open-identity-stack/issues/303), [clavis-id/clavis#45](https://github.com/clavis-id/clavis/pull/45).
- [OpenID Connect Back-Channel Logout 1.0](https://openid.net/specs/openid-connect-backchannel-1_0.html).
