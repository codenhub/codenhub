---
status: DRAFT
last_updated: 2026-12-08
scope: What `@codenhub/jwt` needs before its 0.1.0 release.
---

# Roadmap

## Purpose

This records what stands between the implemented 0.0.1 and a 0.1.0 that `@codenhub/oidc` and the SSO application (Symbolon) build on. The scope and invariants are in [scope.md](scope.md); the design is in [architecture.md](architecture.md). It is a draft until the maintainer reviews it.

## Current Focus

0.1.0 is released when:

- **An audit has found no blocker.** A review of the package against scope.md section 3, with the hostile-input, leak, vector, interop, browser and workerd suites passing, and any finding that breaks an invariant fixed. Met: the audit's one blocker, unknown verifier options that silently turned a check off, is closed by decision 22, and its other defects are fixed with tests. It left nothing open; the release review of 0.1.0 is recorded in scope.md decisions 55 to 84.

Of what the SSO application plans, `importKeyPair` (decision 25) needed a change here, and it is in; so is DPoP support (decision 30), which neither it nor `@codenhub/oidc` now plans but other clients and servers need. A release review before 0.1.0 also added the remaining algorithms (decision 27), PEM import (decision 31), loopback `http:` JWKS URLs (decision 29), a 60-second floor of future leeway for `nbf` and `iat` (decision 26), and unknown options refused everywhere (decision 28). A release-readiness audit then made `exp` and a matching audience required by default (decision 32), and added `allowExpired` (33), `type` lists (34), the kid-less key fallback (35), a generic `sign` (36), `tokenHash` (14), stale-while-revalidate key sets with a seed and fetch callbacks (37 and 38) and a `waitUntil` hook for Workers (42), `LocalKeySet` (39), private-key thumbprints (40) and certificate import (41). A full audit then bound keys to their issuer for verifiers that serve several (decision 43), opened the issue codes to minor additions (44), bounded `sign`'s time claims to catch milliseconds (45), and moved the Linux WebKit Ed25519 retry into `generateKeyPair` (46), let a verifier choose its key set by the token's issuer (47), read PEMs flattened onto one line (48), imported Web Crypto keys, non-extractable ones included (49), and added `getPublicKey` (50). Decision 84 then set what belongs here, what Symbolon, `@codenhub/oidc` or their integrators need, and left JWE, JWS of any payload, the DPoP proof helpers, the KMS signer, PEM export and thumbprint URIs out of 0.1.0. Its needs found so far land in `@codenhub/oidc` ([oidc's roadmap](../../../oidc/docs/internal/roadmap.md)). Should one of those designs need a primitive this package lacks, the change is proposed here rather than worked around there (oidc scope.md section 1).

## Planned

Each arrives in the jwt minor released before the Symbolon or `oidc` feature that needs it (scope.md decision 84). Their implementations, with tests, are at ab719efe (#620); each returns by reverting the commit that removed it.

- **The DPoP proof helpers**, `createDpopProof` and `createDpopVerifier`, before Symbolon issues DPoP-bound tokens, so its clients and resource servers can make and check proofs.
- **Compact JWE**, before Symbolon or `oidc` encrypts ID tokens or request objects, or accepts encrypted ones. It also gets the curve check of an EC point that Web Crypto on WebKit skips, on branch `fix/jwt-jwe-on-curve`.
- **JWS of any payload**, before a feature signs something that is not a JWT, such as a webhook body.
- **`createExternalSigningKey`**, before a Symbolon deployment keeps its signing key in a KMS or HSM.
- **PEM export and thumbprint URIs** (`exportPublicPem`, `exportPrivatePem`, `jwkThumbprintUri`, `certificateThumbprint`), before a feature hands keys to PEM tools or binds tokens to a certificate (RFC 8705).

The changelog starts at 0.1.0 ([docs/changelog](../changelog/index.md)); there is no page for 0.0.1, the first release, which preceded any consumer.

## Later / Possible

- **ML-DSA signatures (RFC 9964): `ML-DSA-44`, `ML-DSA-65`, `ML-DSA-87` and the `AKP` key type.** Added once an issuer that Symbolon or a consumer verifies signs with ML-DSA, or once Symbolon wants to issue post-quantum tokens. It was recorded after the December 2026 NSA, CISA, OpenAI and Anthropic statements on weaknesses found in classical public-key cryptography. Those statements named no algorithm and call none of them an immediate threat. Status as of 2026-12-08: RFC 9964 was published in May 2026. Web Crypto supports ML-DSA in Node.js 24.7 and later, Chrome, and Cloudflare Workers behind the `webcrypto_modern_algorithms` flag. Firefox and Safari support is unconfirmed, so browsers would need a fallback or the feature would be server-only. Among libraries, `jose` ships it; among identity providers, Keycloak and Duende IdentityServer are working on it, and no large hosted provider has announced it. Until it lands, an `AKP` entry in a JWKS is skipped like any other entry whose `alg` is not allowed (decision 12), so an issuer that adds one does not break verification. The cost to weigh when it is added: a signature of 2,420 to 4,627 bytes, which makes an ML-DSA-65 token about 4.6 KB, more than many cookie and header limits allow.

## Not Planned

- **Unverified payload decoding.** Invariant 3.
- **`none`.** Permanently (invariant 2).
- **JWS JSON serialization and RFC 7797 unencoded payloads for JWTs.** RFC 7519 and RFC 7797 keep JWTs compact and encoded.
- **JWE JSON serialization, `zip`, `RSA1_5`, `PBES2-*` and 192-bit AES**, when JWE arrives. Its design rejects them; see ab719efe.
- **OIDC-specific checks** (`nonce`, `azp`, `at_hash`, `c_hash`). They belong in `@codenhub/oidc` (decisions 7 and 14).

## Notes

- **`@codenhub/oidc` is not a release criterion.** It is built on `KeySet`, `VerifiedJwt`, the key unions and the issue codes without needing a breaking change here.
- **The SSO application's signing keys** are generated with `generateKeyPair`, persisted with `exportPrivateJwk`, loaded again with `importKeyPair` (decision 25), and encrypted at rest by the application with Web Crypto directly, so no JWE is needed for it. It chooses its own `kid` values, or uses `jwkThumbprint` for them; the same helper gives the `jkt` a DPoP-bound token carries (decision 30).
