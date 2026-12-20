# @codenhub/jwt

JwtKit signs and verifies JSON Web Tokens with Web Crypto, imports and exports JSON Web Keys, and picks verification keys from a local set or from an issuer's JWKS URL. It is written for the side that receives tokens it did not issue:

- **The algorithm comes from the key, never from the token.** Every key is bound to one algorithm when it is generated or imported, and `none` is not an algorithm here in any casing.
- **Claims are never read from an unverified token.** There is no `decode`; only the header can be read before verification, to choose a key, and, when `keys` is a function, the `iss` it routes by, which stays untrusted until the signature verifies.
- **Bad input is cheap and never throws.** A token's length is capped before it is decoded, JSON is parsed strictly and to a bounded depth, and a remote JWKS is fetched with a timeout, a size cap and a cooldown.
- **Issues never hold a value of the input**, so logging a failed verification cannot log a token or a key.

ES256, ES384, ES512, EdDSA, Ed25519, RS256, RS384, RS512, PS256, PS384, PS512, HS256, HS384 and HS512 are supported, keys are imported as JWK, PEM or Web Crypto keys, and DPoP proofs can be signed, with no dependencies.

> **Experimental:** no real application has run on this API yet. Function names, option names, issue codes and their `params` are meant to hold, but a real consumer may still show that one of them must change; a breaking change ships in a new minor version, and the [changelog](docs/changelog/index.md) lists it with its migration. The security behavior above will not be weakened.

## Installation

```sh
pnpm add @codenhub/jwt
```

## Usage

Verify tokens from an issuer that publishes its keys, such as an OpenID Connect provider:

```ts
import { createRemoteKeySet, createVerifier } from "@codenhub/jwt";

const verify = createVerifier({
  keys: createRemoteKeySet({ url: "https://issuer.example/.well-known/jwks.json" }),
  issuer: "https://issuer.example",
  audience: "api",
  requiredClaims: ["sub"],
});

const result = await verify(token);

if (result.ok) {
  console.log(result.value.payload.sub); // verified, and present since it is required
} else {
  result.error.issues; // e.g. [{ code: "expired", path: ["payload", "exp"] }]
}
```

Create the verifier once and call it for every token. It accepts any value and never throws for a token; an invalid option throws a `TypeError` when the verifier is created.

Sign tokens with a key you generate or import:

```ts
import { createKeySet, createVerifier, generateKeyPair, sign } from "@codenhub/jwt";

const { privateKey, publicKey } = await generateKeyPair({ alg: "ES256", kid: "2026-10" });

const token = await sign({
  payload: { sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300 },
  key: privateKey,
});

const result = await createVerifier({ keys: createKeySet([publicKey]) })(token);
```

Times in claims are seconds since the Unix epoch. `sign` adds only the claims you ask for, such as `iat` with `issuedAt: true` and `exp` with `expiresIn: 300`. A verifier requires `exp` unless `maxAge` is set, and refuses a token that names an audience when you named none.

## Documentation

- [Documentation overview](docs/index.md)
- [Verifying tokens](docs/verifying.md)
- [Signing tokens](docs/signing.md)
- [Keys](docs/keys.md)
- [Key sets](docs/key-sets.md)
- [Key rotation](docs/rotation.md)
- [Issues](docs/errors.md)
- [API reference](docs/reference/index.md)
- [Changelog](docs/changelog/index.md)

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto, `TextEncoder` and `TextDecoder`, plus `fetch`, `AbortController` and `setTimeout` for remote key sets. No Node.js API is used, so browsers, Deno, Bun and Cloudflare Workers work too.
- `EdDSA` and `Ed25519` need Web Crypto's Ed25519 support: Node.js 26, Chrome 137, Firefox 129 or Safari 17.
- ESM-aware package resolution. The package is ESM only and marked `sideEffects: false`.
- TypeScript 5.7 or newer, when you type-check against the package: its declarations use generic typed arrays such as `Uint8Array<ArrayBuffer>`, which earlier versions report as errors unless `skipLibCheck` is on.

## Notes

- **Hostile input gets an issue code, never a crash.** `alg: none` in any casing, an HMAC token against an RSA public key, a header that names a member twice, a 10 MB token, and a forged signature are each refused with their own code, and a thousand tokens with invented `kid`s cost the issuer one JWKS request, not a thousand. [The order checks run in](docs/verifying.md#the-order-checks-run-in) and [Issues](docs/errors.md) have every case.
- **Choosing it over `jose`.** [`jose`](https://github.com/panva/jose) implements the same standards, covers all of JOSE, and has years of scrutiny and wide use; this package is checked against it, and tokens signed by either verify with the other. Choose this one for failures returned as results with issue codes, as the other `@codenhub` packages return them, and for stricter defaults, such as a required `exp` and audience and refused unknown options. Otherwise `jose` is the safer default.
- **Only compact JWS.** No encrypted tokens (JWE), no JWS JSON serialization, no unencoded payloads (`b64`), and no `crit` header extensions; tokens using them are rejected.
- **Claim checks are generic.** Issuer, audience, `typ`, times, maximum age and required claims are checked here. Protocol rules such as OpenID Connect's `nonce` or `azp` are left to the code above; `tokenHash` computes the `at_hash` and `c_hash` it compares.
- **Clock tolerance defaults to 0 seconds**, and is capped at 300. Set `clockTolerance` when the issuer's clock may differ from yours. `nbf` and `iat` always allow at least 60 seconds, so a token checked the moment it is issued passes on a clock slightly behind the issuer's.
- **One verifier for several issuers needs issuer-bound keys.** Pass `issuer` to each issuer's key set, so one issuer's key cannot verify a token claiming another, and route tokens to those sets with a function as `keys`; [Key sets](docs/key-sets.md#keys-of-several-issuers) explains.
- **Algorithms and issue codes may be added in a minor release.** Give a `switch` over an `alg` or a `code` a default branch.

## License

Licensed under [Apache-2.0](LICENSE).
