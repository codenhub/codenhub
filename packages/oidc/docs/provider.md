---
title: Provider
description: Creating an OpenID Provider and its diagnostics, routing its endpoints, the authorization step, ending sessions with RP-initiated and back-channel logout, the token endpoint and its grants, userinfo, token revocation, the published metadata, and the CORS and error-response rules.
order: 2
---

# Provider

The provider is the OpenID Provider for one issuer. It answers the discovery, JWKS, token, userinfo and revocation endpoints itself, and it runs the authorization step in two calls the app makes from its own login and consent pages. The provider stores what it needs through the `OidcStore` you implement; see [Store](store.md). An app that registers clients at run time, such as through an admin form, checks each record with `provider.checkClient(record)` before storing it, by the same rules the provider holds the store's records to; see [Checking a record before storing it](store.md#checking-a-record-before-storing-it).

Import it from `@codenhub/oidc/provider`:

```ts
import { createProvider, generateClientSecret, hashClientSecret, type OidcStore } from "@codenhub/oidc/provider";
```

## Creating a provider

`createProvider(options)` returns a frozen provider. It validates every option once, so a misconfiguration throws `TypeError` at startup and not on the first request. The message names the option and never its value.

```ts
import { generateKeyPair } from "@codenhub/jwt";
import { createProvider, type OidcStore } from "@codenhub/oidc/provider";

declare const store: OidcStore; // the app's database adapter
declare function lookupEmail(subject: string): Promise<string>;

export async function createSsoProvider() {
  return createProvider({
    issuer: "https://sso.example",
    signingKeys: [await generateKeyPair({ alg: "ES256", kid: "2026-10" })],
    store,
    claims: async ({ subject }) => ({ email: await lookupEmail(subject) }),
    scopes: { "read:orders": ["order_count"] },
  });
}
```

| Option                  | Meaning                                                                                                                                                                                                         | Default                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `issuer`                | The issuer identifier: an `https` URL of visible ASCII, with no query, fragment or credentials, written as the URL parser serializes it. It is used byte for byte in `iss`, and a trailing slash is kept there. | Required                    |
| `allowInsecureLoopback` | Accepts an `http` issuer, endpoint or back-channel logout URI on a loopback host, for local development only. See [Local development](#local-development).                                                      | `false`                     |
| `signingKeys`           | Key pairs from `generateKeyPair`, or from `importPrivateKey` and `importPublicKey`. See [Signing keys](#signing-keys).                                                                                          | Required                    |
| `verificationKeys`      | Public keys that are published and accepted, but never sign: a key being introduced or retired. See [Rotating a signing key](#rotating-a-signing-key).                                                          | None                        |
| `store`                 | Where clients, codes, tokens and interactions are kept. An object with every method of `OidcStore`. See [Store](store.md).                                                                                      | Required                    |
| `claims`                | Returns the claims about a user for the scopes granted. See [Claims](#claims).                                                                                                                                  | Required                    |
| `scopes`                | Extra scopes and the claims each releases, merged over the standard scopes. See [Scopes](#scopes).                                                                                                              | Standard scopes only        |
| `ttl`                   | Token and interaction lifetimes in seconds. See [Lifetimes](#lifetimes).                                                                                                                                        | See [Lifetimes](#lifetimes) |
| `accessToken`           | How access tokens are issued: opaque, the default, or a signed JWT. See [JWT access tokens](#jwt-access-tokens).                                                                                                | `{ format: "opaque" }`      |
| `accessTokenClaims`     | Returns extra claims for each JWT access token. Needs `accessToken: { format: "jwt" }`. See [Claims for the resource server](#claims-for-the-resource-server).                                                  | None                        |
| `endpoints`             | The URLs of the authorization, end-session, token, userinfo, JWKS and revocation endpoints. See [Endpoints](#endpoints).                                                                                        | Paths under the issuer      |
| `onDiagnostic`          | Called with the reason, and the request, for each token, userinfo or revocation refusal, and for each revocation. See [Diagnostics](#diagnostics).                                                              | None                        |
| `onRefresh`             | Asked before each refresh issues tokens, so the app can end a family whose user is no longer entitled to it. See [Re-checking a refresh](#re-checking-a-refresh).                                               | Every refresh is issued     |
| `subjectTypes`          | The subject identifier types discovery advertises, `public`, `pairwise` or both. The app derives the subjects. See [Pairwise subjects](#pairwise-subjects).                                                     | `["public"]`                |
| `metadata`              | Extra members for the discovery document, such as `ui_locales_supported` or `op_policy_uri`, and narrower lists for five computed ones. See [Extra metadata](#extra-metadata).                                  | None                        |
| `now`                   | The current time in milliseconds since the Unix epoch. For tests.                                                                                                                                               | `Date.now`                  |

`createProvider` throws `TypeError` when:

- The options hold a member that is not an option, at the top level or in `endpoints`, `ttl` or `accessToken`, such as a misspelled `endpoint` or `ttl.acessToken`. The message names it, as `createProvider: ttl.acessToken is not an option`, so a typo is not silently ignored. A member whose value is `undefined` counts too.
- `allowInsecureLoopback` is given and is not a boolean.
- The issuer is not an `https` URL of visible ASCII with no query, fragment or credentials, nor with `allowInsecureLoopback` an `http` one on a loopback host, or is not written as the URL parser serializes it: a lowercase scheme and host, no default port such as `:443`, no `.` or `..` segment, and percent-encoding as the parser writes it. `https://op.example` is accepted, though the parser adds a `/` to it. A relying party compares `iss` byte for byte, so an issuer that the parser would rewrite would fail there in a way that is hard to trace.
- `verificationKeys` is not an array of at most 16 public keys from `@codenhub/jwt`, gives a key no `kid`, or repeats a `kid`, of another verification key or of a signing key.
- `metadata` is not a plain object of JSON data, names a member the provider computes other than the five it may narrow, narrows one wrongly, or is too large. See [Extra metadata](#extra-metadata).
- `signingKeys` is empty, is not an array of `{ privateKey, publicKey }` pairs, pairs a private and a public key of different algorithms, gives a pair's two keys different `kid`s, or repeats a `kid`.
- `store` is not an object, or one of its methods is not a function. The message names the first missing method, such as `store.findClient`.
- `claims` is not a function, or `now`, `onDiagnostic` or `onRefresh` is given and is not a function.
- `accessToken` is not `{ format: "opaque" }` or `{ format: "jwt", audience }`, or its `audience` is missing, empty or not well-formed Unicode. The message names `accessToken.format` or `accessToken.audience`.
- `subjectTypes` is not a non-empty array of `public` and `pairwise`, or repeats one.
- A lifetime is outside its range, an endpoint is not an `https` URL (or with `allowInsecureLoopback` and an `http` loopback issuer, an `http` one on a loopback host) written as the URL parser serializes it, two endpoints share an origin and path, or `scopes` breaks the rules under [Scopes](#scopes).

### Signing keys

The JWKS endpoint publishes the public key of every pair in `signingKeys`, then every key in `verificationKeys`. A verification key is a public key alone: it never signs, and it stays published and accepted, as the provider's own key, wherever the provider verifies a token it issued, such as an `id_token_hint`. It is how a new key becomes known before it signs and how a retired key stays verifiable while tokens it signed are still in circulation, without keeping its private half. Both keys of a pair carry the same `kid`, every verification key must have a `kid`, and the `kid` appears in each token's header, so a relying party can find the right key. [Rotating a signing key](#rotating-a-signing-key) has the steps.

Which pair signs a client's ID tokens depends on the client:

- A client record with `idTokenSigningAlg` gets the first pair of that algorithm. A record that names an algorithm none of the pairs has, or a value that is not one of `ES256`, `ES384`, `ES512`, `EdDSA`, `Ed25519`, `RS256`, `RS384`, `RS512`, `PS256`, `PS384` or `PS512`, makes the provider throw `TypeError` when it reads the record.
- A client without it gets the first `RS256` pair when there is one, and otherwise the first pair. The reason is that [OpenID Connect Core §15.1](https://openid.net/specs/openid-connect-core-1_0.html#Signing) requires every provider to support `RS256`, and [OpenID Connect Registration](https://openid.net/specs/openid-connect-registration-1_0.html#ClientMetadata) makes it the default for a client that registers no algorithm, so a relying party library that never asked for an algorithm expects it. Listing an `RS256` pair therefore changes the algorithm of every ID token of the clients that name none, even when another algorithm comes first in the list.
- JWT access tokens are signed with the first pair, whatever the client says. A resource server verifies each with the published key named by the `kid` in its header, which after a rotation is the retiring pair for a token issued before it.

Signing ID tokens with a key other than the first changes nothing for `id_token_hint`, at [authorization](#the-id_token_hint) and at [logout](#ending-sessions), which accept a token signed by any published key, a verification key included.

`importPrivateKey` and `importPublicKey` do not return keys. They return results, `{ ok, value }`, so unwrap each one and pair the two values yourself:

```ts
import { importPrivateKey, importPublicKey } from "@codenhub/jwt";

declare const privateJwk: unknown; // the private JWK, from the app's secret store
declare const publicJwk: unknown; // the public JWK, the same key published at the JWKS endpoint

const privateKey = await importPrivateKey(privateJwk, { alg: "ES256" });
const publicKey = await importPublicKey(publicJwk, { alg: "ES256" });
if (!privateKey.ok || !publicKey.ok) {
  throw new Error("The signing key could not be imported.");
}
const signingKeys = [{ privateKey: privateKey.value, publicKey: publicKey.value }];
```

The provider checks each pair's algorithm and `kid`, not that the two halves match. A pair built from the halves of two different key pairs issues ID tokens that nobody can verify, so pair only the two halves of one key pair.

Use one algorithm per pair. The provider publishes the algorithms of its signing keys as `id_token_signing_alg_values_supported`, and a relying party accepts only the asymmetric algorithms this package supports. A verification key's algorithm is not listed there, since no ID token is signed with it.

### Claims

`claims` is called by the userinfo endpoint, once per request, and for a client with [`idTokenClaims`](#scope-claims-in-the-id-token), once per ID token, with what the access token grants:

```ts
// The argument is a ClaimsRequest.
{
  subject: "user-1", // the user the token was issued for
  clientId: "my-app", // the client the token was issued to
  grantId: "Jx7…", // the grant the token belongs to
  sessionId: "9f2c41d0a7", // the app's session the grant was issued during, absent without one
  scopes: ["openid", "profile"], // the scopes granted to this token
  claims: ["name", "family_name"], // the claim names those scopes release
}
```

`grantId` and `sessionId` are what the store's records hold. An app that ends a session or a grant can check them here, so userinfo stops releasing claims at once rather than when the access token expires: return `{}` to answer with `sub` alone, or throw to make the request reject. [Revoking a user's, session's or client's grants](store.md#revoking-a-users-sessions-or-clients-grants) says when that matters.

It returns an object, or a promise of one, with the claims about the user. The package keeps only the names in `claims`, reading each as an own, enumerable data property, so a getter is never run. It then sets `sub` to `subject` last, so the callback cannot change which user the response is about. Claims for a scope the token does not hold are never returned, even when the callback has them.

If `claims` throws or rejects, the userinfo request rejects with the same error, so `handle` rejects too. The app's request handler must catch it, since the package does not turn a store or callback failure into a response. See [Store](store.md#errors).

### Scope claims in the ID token

By default an ID token carries only protocol claims, and the scope claims are released at userinfo, which is where OpenID Connect Core §5.4 puts them when the response also yields an access token. Some relying parties never call userinfo and read only the ID token: the Kubernetes API server's OIDC authenticator, and many "Sign in with" integrations that expect `email` there. A client's record opts in with `idTokenClaims: true`:

```ts
import type { ClientRecord } from "@codenhub/oidc/provider";

export const kubernetes: ClientRecord = {
  clientId: "kubernetes",
  redirectUris: ["http://localhost:8000"],
  scopes: ["openid", "email", "profile"],
  auth: { method: "none" },
  idTokenClaims: true,
};
```

Every ID token issued to that client then also carries the claims its granted scopes release: the code exchange, and every refresh for the scopes that refresh issues. They come from the same [`claims`](#claims) callback, once per ID token, with the same filtering as userinfo, so the callback receives the same `ClaimsRequest`, a claim outside the scopes' names is dropped, and a scope the provider does not define releases nothing. The callback's errors behave as at userinfo: a throw or rejection makes `handle` reject, and a result that is not an object is a `TypeError`. The `client_credentials` grant issues no ID token. Userinfo is unchanged.

The provider's own claims always win. A returned claim named `iss`, `sub`, `aud`, `exp`, `iat`, `auth_time`, `nonce`, `acr`, `amr`, `azp`, `at_hash`, `c_hash`, `sid`, `jti`, `nbf`, `events` or `cnf` is dropped, whether or not the token carries that claim, so a callback cannot forge a `nonce` or `sid` that the grant did not have.

Think before turning it on. The claims then travel in a token the client may log, keep in a cookie, or pass to other services, where at userinfo they sit behind an access token. A refresh adds one `claims` call, and an ID token for a user with many claims grows with them. This package's client accepts an ID token of up to 65536 characters, other relying parties may set a lower limit, and an ID token sent back as an `id_token_hint` at [logout](#ending-sessions) must fit in an 8192-character URL. Set it only for a client that needs it, and give that client only the scopes it uses. `idTokenClaims` must be a boolean when given; the provider throws `TypeError` when it reads a record that has anything else. See [Store](store.md#client-records).

### Scopes

The standard scopes release these claims, and a client may request them when its record lists them:

| Scope     | Claims released                                                                                                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile` | `name`, `family_name`, `given_name`, `middle_name`, `nickname`, `preferred_username`, `profile`, `picture`, `website`, `gender`, `birthdate`, `zoneinfo`, `locale`, `updated_at` |
| `email`   | `email`, `email_verified`                                                                                                                                                        |
| `address` | `address`                                                                                                                                                                        |
| `phone`   | `phone_number`, `phone_number_verified`                                                                                                                                          |

`openid` and `offline_access` are protocol scopes. They release no claims and cannot be given claims of their own. `openid` is required for every sign-in, and `offline_access` is what makes the provider issue a refresh token. Grant `offline_access` only when the user consented to it, even when the app skips the consent page for the client's other scopes: a refresh token keeps access going after the user leaves, which OpenID Connect Core §11 makes the user's call.

The `scopes` option adds scopes, each mapped to the claim names it releases. A scope with the same name as a standard one replaces it. Each key must be a scope token, and not `openid` or `offline_access`, and each claim name must be a non-empty string other than `sub`. What a client may request is what its record lists: a scope that the record lists and this option does not define is accepted and releases no claims, so an app-defined scope such as `data:<namespace>:read` can live only in the database, with no change to the provider's options and no rebuild. It still must be a scope token (RFC 6749 §3.3), and `openid` is still required for a sign-in. A request for a scope the client's record does not list is refused. This holds at authorization, for a refresh `scope`, and for `client_credentials`. Discovery's `scopes_supported` lists only the scopes this option and the standard ones define, so a scope that only a client record holds is not advertised. See [Authorization](#the-authorization-step).

### Lifetimes

All values are seconds.

| `ttl` key      | Default             | Allowed range       | What it limits                                                                                       |
| -------------- | ------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| `code`         | `60`                | 1 through 600       | An authorization code, from the moment the app completes the interaction.                            |
| `interaction`  | `1800`              | 60 through 86400    | An authorization request, from `beginAuthorization` until the app completes it.                      |
| `accessToken`  | `600`               | 60 through 86400    | An access token, opaque or JWT. It is also the `expires_in` the token endpoint returns.              |
| `idToken`      | `600`               | 60 through 86400    | An ID token's `exp`, counted from when it is issued.                                                 |
| `refreshToken` | `2592000` (30 days) | 60 through 31536000 | A refresh token family, counted from the code exchange that started it. Rotation does not extend it. |

A client can set its own `code`, `accessToken`, `idToken` and `refreshToken` in the `ttl` of its [client record](store.md#client-records), within the same ranges, and a lifetime it leaves out is the table's. The `interaction` lifetime is provider-wide. A client's lifetimes apply wherever the provider uses these for that client: the code, `expires_in`, the access token's `exp` and stored expiry, the ID token's `exp`, the refresh token family, and the `client_credentials` grant. A value out of range is a `TypeError` when the provider reads the record, not when the provider is created, since the store is the app's own code.

### Endpoints

The five endpoints the provider answers, and the authorization and end-session endpoints the app serves, default to paths under the issuer. The discovery document is always at `{issuer}/.well-known/openid-configuration`, and it cannot be moved. The authorization, token, userinfo, JWKS, revocation and end-session endpoints are all configurable.

| `endpoints` key | Default              |
| --------------- | -------------------- |
| `authorization` | `{issuer}/authorize` |
| `token`         | `{issuer}/token`     |
| `userinfo`      | `{issuer}/userinfo`  |
| `jwks`          | `{issuer}/jwks`      |
| `revocation`    | `{issuer}/revoke`    |
| `endSession`    | `{issuer}/logout`    |

Each value is an absolute `https` URL of visible ASCII (no spaces, control or non-ASCII characters, and no backslash, which the URL parser reads as a slash; use punycode hosts and percent-encoding), with no fragment or credentials, on any origin, or with `allowInsecureLoopback` and an `http` loopback issuer, an `http` URL on a loopback host (see [Local development](#local-development)). The seven URLs, including discovery, must each have their own origin and path, because a request is routed by origin and path. The query string is ignored when a request is routed.

### The published metadata

`provider.metadata` is the discovery document, frozen. Every value comes from the options, so it cannot drift from what the endpoints enforce:

- `issuer`, the endpoint URLs (`end_session_endpoint` among them), and `scopes_supported`, which lists the scopes the provider defines: the standard ones and those of the `scopes` option, not a scope that only a client record lists.
- `response_types_supported`: `["code"]`. `response_modes_supported`: `["query", "form_post"]`. `prompt_values_supported`: `["none", "login", "consent", "select_account", "create"]`.
- `grant_types_supported`: `["authorization_code", "refresh_token", "client_credentials"]`. `subject_types_supported`: the `subjectTypes` option, `["public"]` by default.
- `id_token_signing_alg_values_supported`: the algorithms of the signing keys.
- `token_endpoint_auth_methods_supported`: `client_secret_basic`, `client_secret_post`, `client_secret_jwt`, `private_key_jwt` and `none`. `token_endpoint_auth_signing_alg_values_supported`: every algorithm `@codenhub/jwt` verifies, which for its 0.1 releases is `ES256`, `ES384`, `ES512`, `EdDSA`, `Ed25519`, `RS256`, `RS384`, `RS512`, `PS256`, `PS384`, `PS512`, `HS256`, `HS384` and `HS512`. A client assertion signed with any of them is accepted when the client registered its key. The revocation endpoint publishes the same two lists as `revocation_endpoint_auth_methods_supported` and `revocation_endpoint_auth_signing_alg_values_supported`, and `revocation_endpoint` holds its URL.
- `claims_supported`: the ID token's claims, `sid` among them, and every claim the scopes release.
- `code_challenge_methods_supported`: `["S256"]`. `authorization_response_iss_parameter_supported`: `true`.
- `backchannel_logout_supported` and `backchannel_logout_session_supported`: `true`. See [Back-channel logout](#back-channel-logout).
- `claims_parameter_supported`, `request_parameter_supported` and `request_uri_parameter_supported`: `false`, because the package does not implement them.
- Then the members of the [`metadata`](#extra-metadata) option, last.

The `metadata` option may narrow `grant_types_supported`, `token_endpoint_auth_methods_supported`, `revocation_endpoint_auth_methods_supported`, `scopes_supported` and `prompt_values_supported`; a narrowed list keeps its place in the document. See [Narrowing computed members](#narrowing-computed-members).

#### Extra metadata

The `metadata` option adds members the provider does not compute, for what the app itself implements or publishes, such as the classes it can satisfy for `acr_values`, the languages of its pages, and its policy pages:

```ts
import { createProvider } from "@codenhub/oidc/provider";

export const provider = createProvider({
  // issuer, signingKeys, store, claims, ...
  metadata: {
    acr_values_supported: ["urn:example:loa:1", "urn:example:loa:2"],
    ui_locales_supported: ["en", "pt-BR"],
    op_policy_uri: "https://sso.example/privacy",
    service_documentation: "https://sso.example/docs",
  },
});
```

The members are copied and frozen when the provider is created, and added after the computed ones. The provider does not act on them: advertise only what the app does, since a relying party believes the document. They are checked only for their shape and against the computed members, so a member that claims a feature this package does not implement, such as `dpop_signing_alg_values_supported`, `pushed_authorization_request_endpoint` or `tls_client_certificate_bound_access_tokens`, is published as given, and a client that relies on it fails against the endpoints. `createProvider` throws `TypeError` when `metadata`:

- names a member the provider computes, such as `issuer`, `jwks_uri` or `response_modes_supported`, other than the five of [Narrowing computed members](#narrowing-computed-members). Those come from the options so they cannot drift from what the endpoints enforce; change the option instead.
- gives one of those five a value that is not a non-empty array of distinct strings, lists a value the provider does not compute for it, or leaves out `authorization_code` from `grant_types_supported` or `openid` from `scopes_supported`.
- is not a plain object, or holds a value that is not JSON data: only strings, finite numbers, booleans, `null`, arrays and plain objects, with no getter, no sparse array, no string that is not well-formed Unicode, and an empty member name only below the top level.
- nests deeper than 16 levels, or serializes to more than 16384 characters of JSON.

#### Narrowing computed members

The provider advertises every grant, client authentication method, standard scope and prompt it implements. An app that offers fewer, such as one that never registers a `client_credentials` client or has no sign-up page for `prompt=create`, sets the shorter list in `metadata`, so a relying party that reads the document does not pick a feature the app does not offer:

```ts
export const provider = createProvider({
  // issuer, signingKeys, store, claims, ...
  metadata: {
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["private_key_jwt", "none"],
    scopes_supported: ["openid", "offline_access", "profile", "email"],
    prompt_values_supported: ["none", "login", "consent", "select_account"],
  },
});
```

Each list must be a non-empty array of distinct strings, each one in the list the provider would publish without it: a scope of the `scopes` option counts, a scope only a client record lists does not. `grant_types_supported` must keep `authorization_code`, the grant of every sign-in, and `scopes_supported` must keep `openid`. Otherwise `createProvider` throws `TypeError`.

- **Grants, client authentication methods and scopes are advertised, not enforced.** The client record still decides what a client may use: a client whose record allows `client_credentials` still gets a token after `grant_types_supported` leaves it out. Narrow the records too.
- **The token and revocation endpoints share client authentication.** When only one of `token_endpoint_auth_methods_supported` and `revocation_endpoint_auth_methods_supported` is given, the other is narrowed to the same list. Give both to publish different ones. A list with neither `client_secret_jwt` nor `private_key_jwt` leaves out its `*_auth_signing_alg_values_supported` member, since no method in it signs.
- **Prompt values are enforced.** A request whose `prompt` holds a value `prompt_values_supported` does not list is refused with `invalid_request`. See [Prompt and max_age](#prompt-and-max_age).
- `claims_supported` is not narrowed with `scopes_supported`: it still lists the claims of every scope the provider defines.

### Changing configuration

A provider's options are fixed when it is created. To change one, such as adding a signing key, a scope, a lifetime or `onRefresh`, create a new provider with the new options and route requests to it. Rebuilding is cheap and safe:

- `createProvider` is synchronous. It validates the options and does no I/O: it makes no store call, no `fetch`, and does not call `claims`. Keys are exported to JWK on the first JWKS request, not at creation.
- The provider keeps no state of its own. Codes, interactions, access tokens, refresh tokens and revocations all live in the store, and the signing keys and issuer come from the options. A provider built anew over the same store and keys accepts the codes, refresh tokens and access tokens the previous instance issued, completes an interaction it began, and still sees a code that instance spent as a replay.

So a long-running server can rebuild when its configuration changes and swap the new provider in, and a Cloudflare Workers app can build one per request from its bindings. Each Worker isolate holds its own instance, so a change is visible only once every isolate has rebuilt: until then, requests may be answered by a provider with the old options. Plan a rotation, below, with that gap in mind. Options that are read from the client's record, rather than from the options, take effect at once with no rebuild: a client's `scopes`, `ttl`, `idTokenClaims` and `grantTypes` among them. That includes an app-defined scope that appears in no `scopes` option, as [Scopes](#scopes) explains.

#### Rotating a signing key

A key moves through `verificationKeys` on its way in and on its way out. Do it in three rebuilds, each live in every instance before the next starts:

1. **Pre-publish** the new key: `signingKeys: [old], verificationKeys: [newPair.publicKey]`. The JWKS now publishes both, and `old` still signs. Relying parties and resource servers that cache the JWKS can learn the new key before any token carries it. Wait at least as long as they may cache it: the provider's JWKS response allows five minutes, and a library may keep it longer, but it also refetches on an unknown `kid`.
2. **Swap**: `signingKeys: [newPair], verificationKeys: [oldPair.publicKey]`. New tokens are signed with `new`, and a token that `old` signed still verifies, since `old` is still published. The old private key is no longer needed and can be deleted from the secret store.
3. **Retire**: drop the old key from `verificationKeys`, once nothing signed by `old` can still be in use.

Keep the retired key until the longest-lived token it signed has expired. That is the longest ID token lifetime and, with `accessToken: { format: "jwt" }`, the longest JWT access token lifetime, counted from step 2. Read the longest from the provider's `ttl.idToken` and `ttl.accessToken` and from the `ttl` of every client record, since a client's own lifetime may exceed the provider's. A relying party that verifies an ID token on arrival needs less, but one that keeps it and verifies it later, or an `id_token_hint` (which accepts an expired token signed by a published key), needs the key for as long as it holds the token. Removing the key early makes those tokens fail verification.

Changing `signingKeys` changes which key signs at once, in every instance that has rebuilt, as [Signing keys](#signing-keys) describes: a client that names no `idTokenSigningAlg` gets the first `RS256` pair when there is one, and JWT access tokens are signed with the first pair. So adding the first `RS256` pair moves every such client's ID tokens to `RS256` immediately, and reordering the list changes which pair signs JWT access tokens and ID tokens. A key that only appears in `signingKeys` is published in the same rebuild that starts signing with it, which leaves relying parties no time to learn it. Pre-publish it in `verificationKeys` first, as above, and when the list holds pairs of several algorithms, swap one in at the position of the pair it replaces, keeping the order of the rest.

### Local development

OpenID Connect requires an `https` issuer, so by default the provider refuses `http://localhost:3000`. To run it on a developer's machine without TLS, set `allowInsecureLoopback: true`:

```ts
const op = createProvider({
  issuer: "http://localhost:3000",
  allowInsecureLoopback: process.env.NODE_ENV === "development",
  signingKeys,
  store,
  claims,
});
```

The issuer, every endpoint and a client record's back-channel logout `uri` may then be `http` on a loopback host: `localhost`, an address in `127.0.0.0/8`, or `[::1]`, the hosts `@codenhub/jwt` accepts for a JWKS over `http`. Every other `http` URL is still refused, as is a name under `localhost` such as `app.localhost`, and the host must be written as the URL parser serializes it, so `http://127.1` and `http://LOCALHOST` are refused too. An `https` URL is accepted as before. An endpoint may be `http` only when the issuer is: a client refuses an `http` endpoint in a document whose issuer is `https`, so `createProvider` refuses to publish one. A client record's back-channel logout `uri` is the relying party's own URL and may be `http` on a loopback host under either issuer. Turn it on only in development; [Hostile input](security.md#what-the-package-does-not-defend) explains what it opens.

The app's own cookies are where `http` shows first. Chrome and Firefox treat `http://localhost` as secure and keep a `Secure` cookie it sets, but Safari's handling depends on its version, and recent versions still drop a cookie named with the `__Host-` or `__Secure-` prefix there ([WebKit bug 218980](https://bugs.webkit.org/show_bug.cgi?id=218980)). Test sign-in in each browser you develop in, or leave the prefix and `Secure` off only when the app runs on loopback.

## Routing requests with handle

`provider.handle(request)` answers the five endpoints it owns. It returns a promise of a `Response`, or of `null` when the request is for none of them. It routes by method and by origin and path, and ignores the query, so a client may append parameters to the discovery URL.

Pass the request before anything reads its body. Middleware that parses the form first, such as a framework body parser, leaves an empty stream, so `beginAuthorization`, `endSession`, and `handle` for a token or revocation request reject with `TypeError` for a `POST` whose body was already read, rather than refuse a valid request. Userinfo reads no body, so it is unaffected.

Routing compares the request URL's origin with the origin of the provider's endpoints, so `request.url` must carry the public origin the endpoints use. Behind a TLS-terminating proxy, Node.js adapters often build `request.url` from `http://` and the internal host, and then `handle` returns `null` for every request. Rebuild the request with the public URL before calling `handle`:

```ts
const url = new URL(request.url);
url.protocol = "https:";
url.host = "sso.example";
const body = request.body === null ? undefined : await request.arrayBuffer();
const response = await provider.handle(new Request(url, { method: request.method, headers: request.headers, body }));
```

`beginAuthorization` reads only the query or body of the request, not its origin, so it does not need this.

| Endpoint   | Methods                  | Answer                                                                                   |
| ---------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| Discovery  | `GET`, `OPTIONS`         | The metadata as JSON, with `Cache-Control: public, max-age=300`.                         |
| JWKS       | `GET`, `OPTIONS`         | `{ "keys": [...] }`, the public keys as JWKs, with `Cache-Control: public, max-age=300`. |
| Token      | `POST`, `OPTIONS`        | The token response or an error. See [The token endpoint](#the-token-endpoint).           |
| Userinfo   | `GET`, `POST`, `OPTIONS` | The released claims or a bearer challenge. See [Userinfo](#userinfo).                    |
| Revocation | `POST`, `OPTIONS`        | `200` with no body, or an OAuth error. See [Token revocation](#token-revocation).        |

A method an endpoint does not accept is `405` with an `Allow` header. `HEAD` is not accepted by the discovery or JWKS endpoints, so it gets `405` too. The authorization and end-session endpoints are not among the five, so `handle` returns `null` for them. The app serves both itself: it calls `beginAuthorization` from the authorization endpoint and `endSession` from the end-session endpoint. `handle` never throws for a request. It rejects only when the store, the `claims` callback or `onDiagnostic` rejects, when the JWKS keys cannot be exported, or with `TypeError` for a token or revocation `POST` whose body was already read.

The routing sketch below uses only `Request` and `Response`, as a plain Worker would. It answers the five endpoints from `handle`, and passes the authorization and logout requests to the app's own handlers.

```ts
export default {
  async fetch(request: Request): Promise<Response> {
    const answered = await provider.handle(request);
    if (answered !== null) {
      return answered;
    }
    if (new URL(request.url).pathname === "/authorize") {
      return authorize(request);
    }
    if (new URL(request.url).pathname === "/logout") {
      return logout(request);
    }
    return new Response("Not found.", { status: 404 });
  },
};
```

## The authorization step

The authorization endpoint is served by the app, because the user's login and consent happen there. The app calls `beginAuthorization` with the browser's request, then, once the user has signed in and granted what the client asked for, calls `completeAuthorization`. Between the two calls the request is an **interaction**.

### Starting: beginAuthorization

`provider.beginAuthorization(request)` validates an authorization request. It accepts a `GET`, whose parameters are in the query, or a `POST` with an `application/x-www-form-urlencoded` body, whose `Content-Type` may carry only a UTF-8 `charset`, as the token endpoint requires. On success it saves the request as an interaction and returns it. On failure it returns a result whose `redirect` is either the response to return to the browser, or `null`:

```ts
import type { AuthorizationInteraction } from "@codenhub/oidc/provider";

async function authorize(request: Request): Promise<Response> {
  const begun = await provider.beginAuthorization(request);
  if (!begun.ok) {
    // A redirect goes back to the client. `null` means nothing could be verified, so the app renders its own error.
    return begun.error.redirect ?? new Response("Invalid authorization request.", { status: 400 });
  }
  // Keep the whole interaction in the user's server-side session, then show the login and consent page.
  return showLogin(begun.value);
}

declare function showLogin(interaction: AuthorizationInteraction): Response; // the app's login and consent page
```

The checks run in this order, and the first failure is the one reported. Failures before the client and its redirect URI are verified render an error; failures after are sent to the client's registered redirect URI with `error`, `state` and `iss`, so the client can see why, in the response mode the request asked for (see [Response modes](#response-modes)).

| Check                                                                                                                                                                                             | Failure                                                                                        | `redirect` |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------- |
| The URL is at most 8192 characters.                                                                                                                                                               | `invalid_request`                                                                              | `null`     |
| The method is `GET`, or `POST` with a form body. The body is at most 81920 bytes, so an `id_token_hint` fits.                                                                                     | `invalid_request`                                                                              | `null`     |
| The parameters parse: no duplicate except `resource`, at most 32, none but `id_token_hint` longer than 4096 characters, and no percent-escape that is not valid UTF-8.                            | `invalid_request`, with `params.reason` of `duplicate`, `too_many`, `too_long` or `malformed`  | `null`     |
| `client_id` is present.                                                                                                                                                                           | `invalid_request`, path `["client_id"]`                                                        | `null`     |
| The client is registered.                                                                                                                                                                         | `unknown_client`                                                                               | `null`     |
| `redirect_uri` is present and is one of the client's registered URIs, byte for byte.                                                                                                              | `invalid_redirect_uri`                                                                         | `null`     |
| The client is registered with `authorization_code` in its `grantTypes`. A client registered only for `client_credentials` signs no users in.                                                      | `unauthorized_client`                                                                          | Redirect   |
| No `request`, `request_uri` or `registration` parameter is present.                                                                                                                               | `request_not_supported`, `request_uri_not_supported` or `registration_not_supported`           | Redirect   |
| `response_type` is present and is `code`.                                                                                                                                                         | `invalid_request` with path `["response_type"]` when missing, else `unsupported_response_type` | Redirect   |
| `response_mode`, when present, is `query` or `form_post`. The fragment mode and JARM (`jwt`, `query.jwt`, `form_post.jwt` and the rest) are refused, answered in the query.                       | `invalid_request`, path `["response_mode"]`                                                    | Redirect   |
| `scope` contains `openid`, and every scope is a scope token that the client's record lists.                                                                                                       | `invalid_scope`                                                                                | Redirect   |
| Each `resource`, when present, is one of the client's [`resources`](#resource-indicators), byte for byte.                                                                                         | `invalid_target`                                                                               | Redirect   |
| `code_challenge` is present and has the shape of an S256 challenge. A client with [`requirePkce: false`](#clients-that-send-no-pkce) may leave it out.                                            | `invalid_request`, path `["code_challenge"]`                                                   | Redirect   |
| `code_challenge_method` is `S256`. `plain` is refused.                                                                                                                                            | `invalid_request`, path `["code_challenge_method"]`                                            | Redirect   |
| A client with `requirePkce: false` that sent no `code_challenge` sent a non-empty `nonce`.                                                                                                        | `invalid_request`, path `["nonce"]`                                                            | Redirect   |
| `prompt`, when present, is one or more of `prompt_values_supported`, by default `none`, `login`, `consent`, `select_account` and `create`, and `none` stands alone. A repeated value counts once. | `invalid_request`, path `["prompt"]`                                                           | Redirect   |
| `max_age`, when present, is at most nine digits.                                                                                                                                                  | `invalid_request`, path `["max_age"]`                                                          | Redirect   |
| An `id_token_hint` that verifies, expired or not, names this client among its audiences. One that does not verify is ignored. See [The id_token_hint](#the-id_token_hint).                        | `invalid_request`, path `["id_token_hint"]`                                                    | Redirect   |

On success the result carries the interaction:

- `id`, the identifier to pass to `completeAuthorization`. A random 256-bit value, and the store holds only its digest.
- `clientId`, `redirectUri`, `scopes` and `prompt`, as validated.
- `maxAge`, `loginHint` and `uiLocales`, when the request carried them. `loginHint` is passed through as sent. `uiLocales` has its empty entries, from repeated or trailing spaces, dropped; no entries left means absent. Both are within the length limit.
- `acrValues`, `claimsLocales` and `display`, when the request carried them. See [Hints for the login pages](#hints-for-the-login-pages).
- `idTokenHint`, when the request carried an `id_token_hint` that verified: the `subject` and `sessionId` of the user the client believes is signed in. See [The id_token_hint](#the-id_token_hint).
- `resources`, when the request carried `resource`: the resource servers the client asks for tokens to, each once, in the order sent. See [Resource indicators](#resource-indicators).
- `extensions`, when the request carried parameters the provider does not recognize, such as `screen_hint`: a frozen record of each one's name and value. See [Extension parameters](#extension-parameters).
- `createdAt`, in seconds since the Unix epoch.

Keep the whole interaction in the user's server-side session. It is a frozen plain object, so it serializes as JSON. The pages between the two calls need it: the consent page shows `clientId` and `scopes`, the login page follows `prompt`, `maxAge` and `loginHint`, and the scopes the user grants must be among `scopes`. The provider offers no lookup by `id`, because the store's only read of an interaction is the atomic `consumeInteraction` that completes it. Do not put `id` in a URL the user can edit, because whoever holds it can complete the interaction. The interaction lasts `ttl.interaction` seconds, 1800 by default, and it can be completed once.

### Hints for the login pages

Three more parameters reach the app so it can shape its pages and its login. Their values cannot fail the request, and the provider checks nothing against them; only the parsing every parameter goes through can, such as a duplicate or a value over 4096 characters.

- `acr_values`, as `acrValues`: the authentication context classes the client would like, in its order of preference. The value is a space-separated list, and empty entries from repeated or trailing spaces are dropped. This is a **voluntary request** (OpenID Connect Core §3.1.2.1). The app chooses whether to satisfy one of the values, such as by asking for a second factor, and reports the class it actually used as the `acr` of the grant it passes to `completeAuthorization`. That class may be none of the requested ones, and the client decides whether to accept the ID token. The provider does not compare the two.
- `claims_locales`, as `claimsLocales`: the languages the client prefers for the claims, as a space-separated list under the same rules. It is a hint for the app's `claims` callback, and the provider does not use it.
- `display`, as `display`: one of `page`, `popup`, `touch` or `wap`, which asks the app to show its pages as a full page, a popup window, for a touch device or for a small-screen device. A value the provider does not know is ignored, as Core allows, so the interaction has no `display`, and the request is not refused.

A list is absent when it has no entries, as for `uiLocales`. Each parameter is within the usual limits, at most 4096 characters, and every list is a frozen array of strings on the interaction, saved in the store with the rest of the request. The `claims` parameter, which would ask for individual claims, remains unsupported: the provider ignores it, and claims are released by scope.

### Extension parameters

A parameter that neither OAuth nor OpenID Connect defines for this endpoint, such as `screen_hint` or one of the app's own, does not fail the request. It reaches the app in `extensions`, a frozen record from each name to its value, saved in the store with the rest of the request, and absent when there is none. The provider does not act on any of them:

```ts
import type { AuthorizationInteraction } from "@codenhub/oidc/provider";

declare function showSignUp(interaction: AuthorizationInteraction): Response;
declare function showLogin(interaction: AuthorizationInteraction): Response;

function firstPage(interaction: AuthorizationInteraction): Response {
  const signUp = interaction.prompt.includes("create") || interaction.extensions?.screen_hint === "signup";
  return signUp ? showSignUp(interaction) : showLogin(interaction);
}
```

Each value comes from the browser and is as untrusted as any other parameter: compare it with the values the app knows, and never put it in a page or a query unescaped. The usual limits bound them: a request carries at most 32 parameters, none longer than 4096 characters, and none repeated. A parameter named `__proto__` is an ordinary member of the record, so reading `extensions` cannot reach a prototype. The parameters the provider reads, refuses, or ignores by design, such as `claims`, are never in `extensions`.

### Response modes

A request chooses how the result reaches the client with `response_mode`:

- `query`, the default: a `302` to the redirect URI with the parameters in its query.
- `form_post` ([OAuth 2.0 Form Post Response Mode](https://openid.net/specs/oauth-v2-form-post-response-mode-1_0.html)): a `200` HTML page whose form the browser posts to the redirect URI, so the code and state never appear in a URL, a log of URLs or a `Referer`.

The mode applies to every response the request gets at the redirect URI: the grant and the denial from `completeAuthorization`, and every failure of `beginAuthorization` that redirects. It is saved with the interaction as `responseMode`, `form_post` or absent for the query. Return the response as is, whichever it is. A value other than `query` or `form_post` is refused with `invalid_request`, answered in the query, since the provider does not offer the fragment mode, which the code flow never needs, or JARM.

The `form_post` page is the one piece of HTML the provider renders. It is fixed: a form of hidden fields, one per parameter, with every name and value HTML-escaped, a script that submits it, and a **Continue** button for a browser without scripts. Its headers allow nothing else: a `Content-Security-Policy` of `default-src 'none'` that allows only that script, by its hash, and posting only to the redirect URI's origin, except for a redirect URI whose host a CSP source cannot hold, such as one with `;` or an IPv6 address like `http://[::1]:8443/cb`, where the policy leaves `form-action` out, with `frame-ancestors 'none'` and `base-uri 'none'`; `X-Frame-Options: DENY`; `Referrer-Policy: no-referrer`; `X-Content-Type-Options: nosniff`; and `Cache-Control: no-store`. The app's own headers, such as a site-wide CSP from middleware, must not replace these on this response.

### The id_token_hint

A client sends `id_token_hint`, an ID token this provider issued it, to say which user it believes is signed in, typically with `prompt=none`. The hint is verified as at [Ending sessions](#ending-sessions): signed by one of the provider's keys, with its issuer, typed `JWT`, and, when it has several audiences, naming one in `azp`. An expired hint is accepted when expiry is its only fault, since the ID token a client holds has usually expired by the time it asks again.

A hint that verifies but was issued to another client fails the request with `invalid_request`, redirected. A hint that does not verify is ignored, as OpenID Connect Core §3.1.2.1 allows, and the interaction has no `idTokenHint`.

The provider does not enforce the hint, since it keeps no sessions: it hands `idTokenHint` to the app, which knows who is signed in. Core asks the provider to answer `login_required` when that user is not the one the hint names, and to ask the user otherwise:

```ts
import type { AuthorizationInteraction, Provider } from "@codenhub/oidc/provider";

declare const provider: Provider;
// The subject issued to this client for the user of the app's own session: the same for every client, or pairwise.
declare function sessionSubject(clientId: string): Promise<string | undefined>;

async function checkHint(interaction: AuthorizationInteraction): Promise<Response | undefined> {
  const hinted = interaction.idTokenHint?.subject;
  if (hinted === undefined || hinted === (await sessionSubject(interaction.clientId))) {
    return undefined; // carry on with the login or consent pages
  }
  const result = await provider.completeAuthorization(interaction.id, { error: "login_required" });
  return result.ok ? result.value : undefined;
}
```

`idTokenHint` is not saved with the interaction in the store, so keep it with the interaction in the user's session.

### Clients that send no PKCE

Every client must send a PKCE `S256` challenge by default. A confidential client can be registered with `requirePkce: false` in its record, which lets its authorization request leave the challenge out:

```ts
import type { ClientRecord } from "@codenhub/oidc/provider";

declare const secretHash: string; // from hashClientSecret

export const client: ClientRecord = {
  clientId: "legacy-app",
  redirectUris: ["https://legacy.example/callback"],
  scopes: ["openid", "profile"],
  auth: { method: "client_secret_basic", secretHashes: [secretHash] },
  requirePkce: false,
};
```

Turning it off is for a confidential client of a relying-party library that sends no PKCE, and for the OpenID conformance plans, which do not send it. It is a statement by the operator that the client checks the `nonce` of the ID token, because without PKCE the `nonce` is what ties the response to the request (OAuth 2.1 §7.5.1.1, RFC 9700 §2.1.1). Do not turn it off for a client that you do not know checks it. A public client cannot turn it off: a record with `requirePkce: false` and `auth.method` of `none` makes the provider throw `TypeError` when it reads the record, since such a client has nothing but PKCE to prove it is the one that started the request.

The rules for a client with `requirePkce: false`:

- A `code_challenge` that is sent is always checked, and enforced as for any client: only `S256`, and the token request must carry the matching `code_verifier`. Sending a challenge is never worse than leaving it out.
- A request with no `code_challenge` must carry a `nonce`. Without one it is redirected to the client with `invalid_request`, path `["nonce"]`, like any other missing parameter. A `code_challenge_method` without a `code_challenge` is `invalid_request` for every client.
- The interaction and the code then hold no `codeChallenge`. At the token endpoint, a code issued with a challenge needs its verifier, as for every client. A code issued without one refuses any request that carries a `code_verifier`, with `invalid_grant` and the diagnostic reason `code_verifier_unexpected`, which spends the code. A verifier that is not the shape RFC 7636 allows is refused first, as for every client, with `invalid_grant` and `code_verifier_malformed`, before the code is spent. That is the defense against a downgrade (RFC 9700 §2.1.1): an attacker who holds a code that was bound to nothing cannot pretend it was bound to a verifier of their own.

A client with the default `true` behaves as described elsewhere on this page: a missing challenge is `invalid_request`, and a missing verifier at the token endpoint is `invalid_request` before the code is spent.

### Prompt and max_age

The provider does not show pages, so the app enforces what the request asks for:

- `prompt=login`: the app must authenticate the user again for this request. `completeAuthorization` rejects a login that happened before the interaction was created, with `TypeError`.
- `prompt=consent`: the app must ask the user to consent, then pass the granted scopes.
- `prompt=select_account`: the app must let the user choose an account.
- `prompt=create` ([Initiating User Registration via OpenID Connect](https://openid.net/specs/openid-connect-prompt-create-1_0.html)): the client asks the app to show its sign-up page rather than its login page. The app may still let the user sign in to an account they already have. With `none` it is `invalid_request`, as every value is.
- A value that [`prompt_values_supported`](#narrowing-computed-members) does not list is `invalid_request`, as Initiating User Registration via OpenID Connect §4.1 asks. An app with no sign-up page leaves `create` out of it, so a client asking for one is refused rather than shown the login page.
- `prompt=none`: the app must not show any page. If the user is not signed in, or consent is needed, the app completes the interaction with a denial such as `login_required`, `consent_required`, `interaction_required` or `account_selection_required`. The package does not check the user's session for `prompt=none`, so this is the app's responsibility.
- `max_age`: the app must not grant a login that happened more than `max_age` seconds before the request arrived. `completeAuthorization` rejects an `authTime` more than `max_age` seconds before the interaction's `createdAt`, with `TypeError`. Time spent on the login and consent pages does not count, so `max_age=0` asks for a login after the request.

### Finishing: completeAuthorization

`provider.completeAuthorization(interactionId, outcome)` finishes the interaction. The app passes the `id` it kept and one of two outcomes:

```ts
// The user signed in and the granted scopes are the ones they consented to.
await provider.completeAuthorization(id, {
  subject: "user-1", // the user's identifier, which becomes `sub`
  authTime: Math.floor(Date.now() / 1000), // when the user authenticated, in seconds
  scopes: ["openid", "profile"], // a subset of the requested scopes, including openid
  amr: ["pwd"], // optional: authentication methods, such as ["pwd", "otp"]
  acr: "urn:example:loa:2", // optional: an authentication context class
  sessionId: "9f2c41d0a7", // optional: the app's identifier for this session, which becomes `sid`
});

// The user refused, or cannot be given the access the client asked for.
await provider.completeAuthorization(id, { error: "access_denied" });
```

`subject` is 1 to 255 characters of visible ASCII, the limit OpenID Connect Core §2 sets for `sub`, with no space, control character or non-ASCII character, since every client compares it byte for byte. `sessionId` identifies the app's own session for the sign-in. It is a non-empty string of visible ASCII, with no space, control character or non-ASCII character, and the provider never interprets it. The provider saves it with the code and with every access and refresh token of the grant, and every ID token of that grant, from the code exchange and from each refresh, carries it as the `sid` claim. That lets the app find the grants that belong to one session, such as to revoke them when the session ends, and it lets back-channel logout name the session it ends. Use a random identifier that is stable for the session, and not the session cookie itself, since the client receives it in the ID token. A grant without a `sessionId` has no `sid`, and a session id is never added later: a refresh carries the one the code exchange started with.

A denial's `error` is one of the codes below, and it is the only member the object may hold:

| `error`                             | When to send it                                                                                                                                                                                                                                                         |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access_denied`                     | The user refused, or the app's policy does not allow this user or client.                                                                                                                                                                                               |
| `login_required`                    | The user must sign in, but `prompt=none` forbids a page, or the user of the app's session is not the one `idTokenHint` names.                                                                                                                                           |
| `consent_required`                  | The user must consent, but `prompt=none` forbids a page.                                                                                                                                                                                                                |
| `account_selection_required`        | The user must choose an account, but `prompt=none` forbids a page.                                                                                                                                                                                                      |
| `interaction_required`              | Some other page is needed, but `prompt=none` forbids it.                                                                                                                                                                                                                |
| `unmet_authentication_requirements` | The app cannot authenticate the user as the request requires, such as an essential `acr_values` class it cannot meet ([OpenID Connect Core Unmet Authentication Requirements 1.0](https://openid.net/specs/openid-connect-unmet-authentication-requirements-1_0.html)). |
| `temporarily_unavailable`           | The app cannot handle the request now, such as during maintenance or overload. The client may retry later.                                                                                                                                                              |
| `server_error`                      | The app failed unexpectedly while handling the request. Sending it tells the client, rather than leaving the user on an error page of the app's.                                                                                                                        |

The result is an `OidcResult<Response>`. A grant or denial answers with a `302` to the interaction's redirect URI, or, when the request asked for [`form_post`](#response-modes), with a `200` page that posts the same parameters there. A grant adds a `code`, which the client exchanges at the token endpoint, and a denial adds `error`. Both carry the `state` the client sent, when it sent one, and `iss`, the issuer, for RFC 9207. The registered redirect URI is kept byte for byte, and the parameters are appended to its existing query. `completeAuthorization` returns `interaction_not_found` as a failed result, with no redirect, when the identifier is empty or unknown, was already completed, or has expired. The app renders its own error for that case.

A code lasts `ttl.code` seconds, 60 by default, or the client's own `ttl.code`, and the client can redeem it once.

`completeAuthorization` reads the client's record from the store again, for a grant and a denial alike, since an admin may have edited the client while the user signed in. The result is `interaction_not_found`, with no redirect, when the client was removed, no longer lists the interaction's redirect URI, or no longer has the `authorization_code` grant type: the provider redirects only to a URI the record lists now. A grant issues a code only for the granted scopes and the interaction's resources that the record still lists. When no resource is left, the code is for none, as one from a request without `resource` is. The code exchange narrows the same way again, as a [refresh](#refresh-tokens) does.

The method throws `TypeError` in two cases, and they are different:

- **The outcome is the wrong shape**, such as a `subject` that is missing or not 1 to 255 characters of visible ASCII, an `authTime` that is not a non-negative integer, a `sessionId` that is empty or not visible ASCII, a member a grant does not have, such as a misspelled `sessionID`, or a denial with extra members. This is checked before the interaction is taken, so the interaction is still usable and the app can fix the call and retry.
- **The outcome contradicts the request**: scopes the client did not request or no `openid`, an `authTime` in the future, an `authTime` before the interaction under `prompt=login`, or an `authTime` more than the requested `max_age` seconds before the request. The interaction has already been taken at this point, so it is gone. The app must restart the sign-in. These are bugs in the login flow, and the package refuses them rather than issue a code that would skip the step the client asked for.

### Pairwise subjects

A public subject is the same for every client, so two clients can tell they serve the same user by comparing `sub`. A pairwise subject is different for each client, or each group of clients the app treats as one (OpenID Connect Core §8). The provider never derives a subject: it issues whatever `subject` the app passes to `completeAuthorization`. Pairwise subjects are therefore the app's to derive, and `subjectTypes: ["public", "pairwise"]`, or `["pairwise"]` when every client gets one, only advertises them in discovery. The provider does not check that a subject is pairwise, or that the app derived it for the right client.

OpenID Connect Core §8.1 derives a pairwise subject from a sector identifier, the user's local identifier and a secret salt, with a function that cannot be reversed without the salt. The sector identifier is the host of the client's `sector_identifier_uri` when the app registered one for it, and otherwise the host of its redirect URIs, which must then all share one host (OpenID Connect Dynamic Client Registration §5). A redirect URI with a custom scheme, such as a native app's `com.example.app:/callback`, has no host, so it gives no sector: two such clients would derive the same subject for a user and could match it across apps. Give each of them a sector the app records, such as the host of a `sector_identifier_uri`, or the client identifier. The client record has no `sector_identifier_uri`, so the app keeps it beside its own client registration. Clients the app wants to share a subject, such as a web app and its API, share a sector identifier. A keyed hash fits:

```ts
declare const pairwiseKey: CryptoKey; // an HMAC SHA-256 key, from the app's secret store

/** The subject a client in `sector` sees for the user `userId`. */
async function pairwiseSubject(sector: string, userId: string): Promise<string> {
  // The NUL separator keeps "a.example" + "b1" apart from "a.exampleb" + "1".
  const data = new TextEncoder().encode(`${sector}\u0000${userId}`);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", pairwiseKey, data));
  return btoa(String.fromCharCode(...mac))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
```

Keep the key secret and never rotate it while subjects derived from it are in use: a new key gives every user a new subject, which each client sees as a new account. Use the same subject everywhere the provider expects the user of that client: `completeAuthorization`, and the `subject` of [`backchannelLogout`](#back-channel-logout). The provider hands the same value back wherever it names the user, to `claims`, `onRefresh`, `accessTokenClaims`, in the record `authenticate` returns, in the `idTokenHint` of an [authorization request](#the-id_token_hint) and in the `subject` of [`endSession`](#ending-sessions). Compare a hinted subject with the one issued to that client for the user, not with the user's own identifier. A keyed hash cannot be reversed, so keep a table from each pairwise subject to the user it stands for. A `client_credentials` token's subject is the client identifier either way.

Which clients get pairwise subjects is the app's choice, kept with its own client data: a client record has no subject type, since the provider never reads one.

## Ending sessions

The provider implements RP-initiated logout. Its end-session endpoint is `endpoints.endSession`, `{issuer}/logout` by default, and discovery advertises it as `end_session_endpoint`. Like the authorization endpoint, it is served by the app: `handle` returns `null` for it, and the app calls `provider.endSession(request)` from its logout route. The request is a `GET` with its parameters in the query, or a `POST` with a form body whose `Content-Type` may carry only a UTF-8 `charset`, as the token endpoint requires, read with the same limits and duplicate and UTF-8 rules as the authorization request. It reads `id_token_hint`, `client_id`, `post_logout_redirect_uri`, `state`, `logout_hint` and `ui_locales`.

`endSession` returns an `OidcResult<EndSession>`. A failed request never redirects, so the app renders its issues:

- A malformed request, such as a method or media type the endpoint does not accept, an oversized URL or request body, an unreadable body, or a parameter that does not parse: `invalid_request`, with `params.reason` for a parameter failure.
- An unknown `client_id`: `unknown_client`.
- A verified `id_token_hint` issued to another client than `client_id`: `invalid_request`, path `["id_token_hint"]`.
- A `post_logout_redirect_uri` that is not, byte for byte, one of the client's `postLogoutRedirectUris`, or that comes with no client known from `client_id` or the hint: `invalid_redirect_uri`, path `["post_logout_redirect_uri"]`.

A success carries `clientId` when a client is known, `subject` when the hint verified, `sessionId` when that hint carried a `sid`, `logoutHint` and `uiLocales` when given, and `redirect`. `redirect` is a `302` to `post_logout_redirect_uri`, with `state` appended when the request had one, or `null` when the request named no `post_logout_redirect_uri`.

The `id_token_hint` is verified as an ID token this provider issued: signed by one of its keys, with its issuer, typed `JWT`, and with `sub`, `aud`, `exp` and `iat`. The type keeps a JWT access token (`at+jwt`) from passing as a hint. A hint with several audiences must name one of them in `azp`.

An expired hint is accepted when expiry is its only fault: ID tokens are short-lived, so a hint has usually expired by the time the user signs out, and a relying party that sends no `client_id` is known only through it. RP-Initiated Logout 1.0 recommends accepting one while the relying party has a current or recent session at the provider. The provider keeps no sessions, so it cannot check that: a hint stays acceptable for as long as the key that signed it is among the provider's keys. Compare `subject` with the user of your own session, and ask the user to confirm when they differ or there is no session.

A hint that does not verify is ignored. It is not a failure, and the result has no `subject`. Nothing then ties the request to a user, so ask the user to confirm the logout before signing them out.

The URIs a client may redirect to after logout are listed in its record's `postLogoutRedirectUris`, each held to the redirect URI rules. See [Client records](store.md#client-records).

The provider keeps no sessions. The app ends its own session, and may revoke the user's grants in its store, before it returns `redirect`, or its own signed-out page when `redirect` is `null`:

```ts
declare function renderError(issues: unknown): Response;
declare function endAppSession(request: Request): Promise<void>;
// The subject issued to this client for the user of the app's own session: the same for every client, or pairwise.
declare function sessionSubject(request: Request, clientId: string | undefined): Promise<string | undefined>;
declare function renderLogoutConfirmation(request: Request): Response;
declare function renderSignedOutPage(): Response;

// The app's logout route, e.g. GET or POST /logout
const result = await provider.endSession(request);
if (!result.ok) {
  return renderError(result.error.issues); // never redirect on failure
}
if (result.value.subject === undefined || result.value.subject !== (await sessionSubject(request, result.value.clientId))) {
  // No verified ID token hint, or one for another user than the session's, as an old hint may be: stop here, and
  // end the session only once the user confirms on the page the app renders.
  return renderLogoutConfirmation(request);
}
await endAppSession(request); // the app's own session
return result.value.redirect ?? renderSignedOutPage();
```

## Back-channel logout

With RP-initiated logout, a client asks the app to end the user's session: the provider validates the request, and the app ends its own session. Back-channel logout is the other direction: when the user signs out of the app, the app tells each client it signed the user into, server to server, so those clients can end their own sessions (OpenID Connect Back-Channel Logout 1.0). Discovery advertises it as `backchannel_logout_supported` and `backchannel_logout_session_supported`.

The provider keeps no sessions and makes no outbound request, so the app does the work around it. `provider.backchannelLogout(request)` builds the logout request for one client, and the app sends it with `fetch`:

```ts
const request = await provider.backchannelLogout({
  clientId: "billing", // required
  subject: "user-1", // the `sub` of the user who signed out
  sessionId: "9f2c41d0a7", // the `sessionId` the app gave completeAuthorization, which the client saw as `sid`
});
```

A client takes part by registering a [`backchannelLogout`](store.md#client-records) entry in its record: its `uri`, which must be an absolute `https` URL (or with `allowInsecureLoopback` an `http` one on a loopback host), and whether it needs the session (`sessionRequired`, `false` by default).

### What the method returns

- `null` when the client is unknown, or its record has no `backchannelLogout`. There is nothing to send, so the app skips it.
- Otherwise a `POST` `Request` to the client's `uri`, with `Content-Type: application/x-www-form-urlencoded` and the body `logout_token=<token>`.
- A `TypeError` when the call itself is wrong, which is a bug in the app: `clientId` is not a non-empty string, `subject` and `sessionId` are both absent, `subject` is present and is not 1 to 255 characters of visible ASCII, `sessionId` is present and is not a non-empty string of visible ASCII, the request has a member other than `clientId`, `subject` and `sessionId`, such as a misspelled `sessionID`, or the client's `sessionRequired` is `true` and there is no `sessionId`. The call is checked before the store is read, so these throw whether or not the client exists, except `sessionRequired`, which needs the record. A store that returns a malformed record makes it reject with `TypeError`, like every other method.

Give `subject`, `sessionId` or both. A client that registered `sessionRequired: true` needs the `sessionId`, since it finds the session to end by `sid`. Giving both is the most useful when the client keeps sessions by either.

### The logout token

The logout token is a JWT signed like that client's ID tokens, with the key its `idTokenSigningAlg` selects (see [Signing keys](#signing-keys)), so the client verifies it against the same JWKS. Its header has `typ: "logout+jwt"`, and the `alg` and `kid` of the key. Its claims are:

| Claim    | Value                                                           |
| -------- | --------------------------------------------------------------- |
| `iss`    | The issuer.                                                     |
| `aud`    | The client identifier.                                          |
| `iat`    | Now, from the provider's clock.                                 |
| `exp`    | `iat` plus 120 seconds. This is not configurable.               |
| `jti`    | A random value of 256 bits, new for every token.                |
| `events` | `{ "http://schemas.openid.net/event/backchannel-logout": {} }`. |
| `sub`    | The `subject` you gave, when you gave one.                      |
| `sid`    | The `sessionId` you gave, when you gave one.                    |

It never has a `nonce`, which the specification forbids. Because its `typ` is `logout+jwt`, a verifier that expects an ID token (`typ: "JWT"`), such as this package's own, refuses it, and a verifier of logout tokens refuses an ID token. That is the same type separation that keeps an access token from passing as an ID token.

### Sending it

The app owns delivery: the provider sets no timeout, retries nothing and reads no answer.

- Send it with `fetch`. A client answers `200` when it ended the session, or `400` with an error (Back-Channel Logout 1.0 §2.8). Treat any `2xx` as success and anything else as a failure, and do not read the body, which is not part of the contract. Cancel it instead, with `response.body?.cancel()`: Node.js keeps the connection of a body that is neither read nor cancelled until it is garbage-collected.
- Use a short timeout, a few seconds. A client that is down or slow must not hold up the user's sign-out, so send to all clients at once and do not make the user wait for the slowest.
- Do not follow redirects. The token is a bearer credential for that client, and the client's registered `uri` is the only place it should go. A `3xx` answer is a failure. The request the provider builds has `redirect: "manual"`, so `fetch` does not follow it: Node.js and workerd return the `3xx` response itself, and a browser's `fetch` returns an opaque-redirect response with status `0` (Fetch standard). Either way `response.ok` is `false`.
- A `Request` body can be read once, so to retry, call `backchannelLogout` again. The new token has a new `jti` and a fresh `exp`, and a client that remembers `jti` values, as the specification asks it to, accepts it.
- The logout token is not a secret you log. Keep it out of logs and error reports, and log the client and the status.

### Worked example

The app ends its session, and then, for each client it signed the user into during that session, builds the request and sends it:

```ts
import type { Provider } from "@codenhub/oidc/provider";

declare const provider: Provider;
declare function clientsSignedInDuring(sessionId: string): Promise<readonly string[]>; // the app's own record
declare function endAppSession(sessionId: string): Promise<void>;
declare function logFailure(clientId: string, outcome: number | "timeout" | "error"): void;
// The subject the app issued to this client for the user: the same for every client, or pairwise.
declare function subjectFor(clientId: string, userId: string): Promise<string>;

/** Ends the user's session in the app and tells every client that took part in it. */
async function signOut(session: { readonly id: string; readonly userId: string }): Promise<void> {
  const clientIds = await clientsSignedInDuring(session.id);
  await endAppSession(session.id);

  const results = await Promise.allSettled(
    clientIds.map(async (clientId) => {
      const request = await provider.backchannelLogout({
        clientId,
        subject: await subjectFor(clientId, session.userId),
        sessionId: session.id,
      });
      if (request === null) {
        return; // unknown client, or one that did not register a back-channel logout URI
      }
      try {
        const response = await fetch(request, { redirect: "manual", signal: AbortSignal.timeout(5000) });
        await response.body?.cancel(); // the answer's body is not read, and an unread body can hold its connection
        if (!response.ok) {
          logFailure(clientId, response.status); // 400, 3xx or a server error: any non-2xx is a failure
        }
      } catch (error) {
        logFailure(clientId, error instanceof DOMException && error.name === "TimeoutError" ? "timeout" : "error");
      }
    }),
  );
  for (const result of results) {
    if (result.status === "rejected") {
      throw result.reason; // a TypeError from backchannelLogout, or the store's own error: a bug, not a failure to log
    }
  }
}
```

`Promise.allSettled` keeps one failing client from stopping the others. A client that is down, slow or answers with an error is a failure to log, so the `fetch` is caught. A rejection of `backchannelLogout` itself, such as the `TypeError` cases above or a store that fails, is not: it is rethrown once every other client has had its request, so it reaches the app's error handling instead of being dropped with the settled results.

### What the app must track

The provider cannot tell which clients a user is signed into, because it keeps no sessions. The app must record, for each session, the clients it completed an authorization for with that `sessionId`: at the moment it calls `completeAuthorization` with a grant, add the interaction's `clientId` to that session's list. That list is what `clientsSignedInDuring` reads above. Without a `sessionId` on the grant, the client's ID tokens have no `sid`, and a client with `sessionRequired: true` cannot be told about the logout.

A client signed in during several sessions of the same user is told once per session you end. To end all of a user's sessions, call the method for each session, or give only the `subject` for a client that does not need the session.

### Not supported

Front-channel logout (a page in the browser that loads each client's logout URL) and session management (an iframe that polls the provider for the session's state) are not supported. Both need the provider to know the browser's session, which it does not. Back-channel logout and [RP-initiated logout](#ending-sessions) are the two ways to end a session.

## The token endpoint

The token endpoint answers `POST` with an `application/x-www-form-urlencoded` body. It refuses the request before doing any work when the method, content type or body is wrong, and then authenticates the client before it reads the grant.

### Requests

The checks run in this order:

1. The method. `OPTIONS` gets a preflight. Any other method but `POST` gets `405` with `Allow: POST, OPTIONS`.
2. The `Content-Type`. It must be `application/x-www-form-urlencoded`, optionally with `charset=utf-8`, which may be quoted (`charset="utf-8"`) and written in any letter case. Otherwise `invalid_request`.
3. The body. It is read as strict UTF-8 and is at most 16384 bytes. Otherwise `invalid_request`.
4. The parameters. No duplicate except `resource`, at most 32, none longer than 4096 characters, and no percent-escape that is not valid UTF-8. Otherwise `invalid_request`.
5. The client's credentials. See [Client authentication](#client-authentication).
6. The `grant_type`. Missing is `invalid_request`. `authorization_code` and `refresh_token` are `unauthorized_client` for a client whose record does not list `authorization_code` in `grantTypes`, and `client_credentials` is `unauthorized_client` for a client whose record does not list it. A value other than these three is `unsupported_grant_type`.
7. The grant. See [Authorization code](#authorization-code), [Refresh tokens](#refresh-tokens) and [Client credentials](#client-credentials).

### Client authentication

A token request presents its client's credentials one of four ways, and it must present exactly one. A request that carries more than one of the `Authorization` header, a `client_secret` and a `client_assertion` is `invalid_request`. The client must also be the one the provider registered for it, with the method it registered.

| Presented as                                                                                 | Requires                                                                                                          | Checked against the record's `auth.method`                           |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `Authorization: Basic`, the client identifier and secret, form-encoded and joined by a colon | A well-formed header. A `client_id` in the body must equal the header's, or it is `invalid_request`.              | `client_secret_basic`, by SHA-256 digest of the secret               |
| `client_id` and `client_secret` in the body                                                  | `client_id` in the body.                                                                                          | `client_secret_post`, by SHA-256 digest of the secret                |
| `client_assertion` with `client_assertion_type` set to the JWT bearer type                   | `client_assertion_type` in the body. `client_id` is optional: without it, the assertion's `iss` names the client. | `client_secret_jwt` or `private_key_jwt`, by verifying the assertion |
| Neither: only `client_id` in the body                                                        | `client_id` in the body.                                                                                          | `none`                                                               |

The `Basic` scheme may be followed by one or more spaces before the credentials, as RFC 7235 allows. An `Authorization` header that does not authenticate the client is `invalid_client` with a `401`: a malformed Basic header, a header in another scheme such as `Bearer`, or an empty one. A failure of the check itself, whether an unknown client, a wrong secret, a wrong key or a method the client did not register, is the same `invalid_client` with a `401`. The two cases are not told apart, so a caller cannot learn which clients exist. Whenever the client was presented through the `Authorization` header and the check failed, the `401` carries `WWW-Authenticate: Basic realm="token"`, as RFC 6749 §5.2 asks. A request that combines the header with another credential is `invalid_request`, with no challenge.

A client secret is compared by its SHA-256 digest, in constant time. The record holds the digest from [hashClientSecret](#client-secrets), never the secret.

A client assertion is a JWT that the provider verifies with the client's keys from the record. A `client_secret_jwt` record lists one or more `SecretKey` objects in `auth.keys`, for `HS256`, `HS384` or `HS512`, and an assertion any of them verifies authenticates the client; see [Rotating a secret](#rotating-a-secret). Its `iss` and `sub` must be the client identifier. A request may leave `client_id` out, as RFC 7521 §4.2 allows: the provider then looks up the client the assertion's `iss` names and verifies the assertion with that client's keys, so `sub` must still equal `iss`. The provider reads that `iss` through `@codenhub/jwt`'s verifier and trusts nothing else in the payload before the signature verifies. An assertion with no `iss` the provider can read as a client identifier, whether missing, not a string, empty, not well-formed Unicode, or in a token that does not parse, leaves the request with no client identifier, which is `invalid_request` as when no credentials are sent, and the store is not asked. Its `aud` must be the issuer identifier, as a single string. draft-ietf-oauth-rfc7523bis requires that audience, so an assertion a client made for another provider's token endpoint, which an attacker posing as that provider could collect, cannot be replayed here; the token endpoint URL, or an array, is refused. It must carry a `jti`, and it must not be expired. Its `exp` may be at most 300 seconds ahead of the provider's clock, plus the 60-second clock tolerance that applies to `exp`, `nbf` and `iat`: an assertion whose `exp` is 360 seconds ahead is accepted, and one 361 seconds ahead is refused. The `jti` is not remembered, so an assertion may be replayed within that lifetime. This is by design, and a captured assertion is not harmless: for a client with the `client_credentials` grant it mints access tokens until it expires. For the other grants it gets nothing alone, since a code also needs its PKCE verifier and a refresh token is single use. Remembering every `jti` would cost each store a table and a write on every token request.

### Authorization code

A request for `authorization_code` must carry `code`, `redirect_uri` and `code_verifier`. A missing one is `invalid_request`. The exception is a client with [`requirePkce: false`](#clients-that-send-no-pkce), which may omit `code_verifier` when its code was issued without a challenge. The checks that follow, in order:

1. The verifier, when there is one, has the shape RFC 7636 defines, 43 to 128 unreserved characters. Otherwise `invalid_grant`, and the code is **not** spent.
2. Each `resource`, when there is one, is one of the client's `resources`. Otherwise `invalid_target`, and the code is not spent.
3. The code is redeemed atomically with `consumeCode`. An unknown or purged code is `invalid_grant`.
4. A code that was already redeemed is a **replay**. The provider revokes the grant the code belongs to, so every access token and refresh token issued from it stops working, and returns `invalid_grant`.
5. Otherwise the code is spent, and each of these checks returns `invalid_grant`: it has expired, it was issued to another client, its `redirect_uri` is not the one in the request, or the verifier does not fit the code. For a code with a challenge that means the verifier is missing or its S256 digest is not the challenge, which only a client with `requirePkce: false` can send, since another client's missing verifier was refused before step 3. For a code issued without a challenge, any verifier is a downgrade attempt and is refused. A failure here still burns the code, so a wrong verifier cannot be retried against the same code.
6. Each `resource`, when there is one, is one the authorization request named. Otherwise `invalid_target`, and the code is spent.

On success the provider starts a grant, and issues tokens for the code's scopes that the client's record still lists, so a scope an admin removed after the code was issued is not in them. The grant keeps the code's scopes and resources, so a later refresh narrows from them, and listing a scope again restores it there. It issues:

- An access token: by default an opaque random value that only its digest is stored under, or a JWT under [`accessToken`](#jwt-access-tokens). It lasts `ttl.accessToken` seconds. Its audience is the request's `resource` values, or, when it sent none, every resource of the grant that the client's record still lists; see [Resource indicators](#resource-indicators).
- A refresh token, only when the granted scopes include `offline_access`. Its family lasts `ttl.refreshToken` seconds from this exchange.
- An ID token, signed with the signing key chosen for the client (see [Signing keys](#signing-keys)). Its claims are `iss`, `sub`, `aud` (the client identifier), `iat`, `exp` (`ttl.idToken` after `iat`), `auth_time`, and `amr` and `acr` when the grant had them, `nonce` when the authorization request had one, and `at_hash` for the access token. It also carries `sid` when the grant has a `sessionId`, and refreshes repeat it. Its header is `typ: JWT` and the key's `alg` and `kid`. An ID token carries no scope claims, which are released at userinfo, unless the client's record sets [`idTokenClaims`](#scope-claims-in-the-id-token).

### Refresh tokens

A request for `refresh_token` must carry `refresh_token`, or it is `invalid_request`. Each refresh token is single-use, and rotation replaces it:

1. The `scope` parameter, when given, must name only scopes the client's record lists, and it must include `openid`. Otherwise `invalid_scope`, and the token is not spent. Each `resource`, when given, must be one of the client's `resources`. Otherwise `invalid_target`, and the token is not spent.
2. The token is spent atomically with `consumeRefreshToken`. An unknown or revoked token is `invalid_grant`, and it is not spent.
3. A token that was already spent is a **reuse**. The provider revokes the family, so the access tokens and refresh tokens issued from that sign-in stop working, and returns `invalid_grant`.
4. Otherwise the token is spent, and it must be unexpired and issued to this client. Otherwise `invalid_grant`.
5. The `scope` parameter, when given, must be a subset of the family's scopes. Otherwise `invalid_scope`. When it is omitted, the access token has every scope the family holds that the client's record still lists. A scope removed from the record stops being issued on the client's next refresh, and listing it again restores it on the one after, since the family keeps its scopes. The record of a client that refreshes must list `openid`, and one that does not is a `TypeError` read before the token is spent, so narrowing never drops `openid`. Removing `offline_access` from the record drops it from the issued `scope` but still rotates the refresh token, as a request that leaves it out does; to stop the family, revoke its grant or refuse it in `onRefresh`. Each `resource`, when given, must be one the family covers. Otherwise `invalid_target`. When it is omitted, the access token is for every resource the family covers that the client's record still lists, in the family's order, and `accessTokenClaims` and the stored access token get that audience. As with scopes, a resource removed from the record stops being issued on the client's next refresh, and listing it again restores it on the one after, since the family keeps its resources. When the record lists none of the family's resources, the token falls back as one for a grant without resources does: a JWT is for the `accessToken.audience` option, and an opaque token has no audience. Narrowing only drops resources, so a refresh is never for a resource the family does not cover; the fallback audience is the one any of the client's grants without `resource` already gets.
6. When the app set [`onRefresh`](#re-checking-a-refresh), it is asked. A `false` answer is `invalid_grant`, and it revokes the family.
7. A new access token is issued, and a new refresh token that replaces the spent one. The new refresh token keeps the family's original scopes, resources and expiry, so rotation neither widens the family nor extends it. An ID token is issued too, without a nonce, and with the `sid` the family carries.

The response has the same shape as the code exchange, with `scope` set to the scopes of the new access token, so a client sees a narrowed scope (RFC 6749 §5.1).

### Re-checking a refresh

A refresh token stays valid until its family expires, 30 days by default, so a user who is disabled, loses a role, or revokes consent keeps refreshing until then. The `onRefresh` option closes that gap. The provider calls it on every refresh, after the token is spent and every check on its record passes, just before it issues tokens:

```ts
import { createProvider, type ProviderOptions } from "@codenhub/oidc/provider";

declare const options: ProviderOptions; // the options shown above
declare function isEntitled(subject: string, clientId: string, scopes: readonly string[]): Promise<boolean>;
declare function isSessionLive(sessionId: string): Promise<boolean>;

export const provider = createProvider({
  ...options,
  onRefresh: async ({ subject, clientId, scopes, sessionId }) => (await isEntitled(subject, clientId, scopes)) && (sessionId === undefined || (await isSessionLive(sessionId))),
});
```

The argument is a frozen `RefreshCheck`:

- `subject` and `clientId`: the user the family was issued to, and the client that is refreshing.
- `scopes`: what this refresh will issue, the request's `scope` or, when it sent none, the family's scopes that the client's record still lists.
- `grantId`: the family's grant.
- `sessionId`: the app's session the grant was issued during, absent when `completeAuthorization` was given none. Checking it also covers the app's session revocation.
- `authTime`, `amr` and `acr`: when and how the user authenticated at the sign-in, as `completeAuthorization` was given them. `amr` and `acr` are absent when it was given none.
- `resources`: the resource servers the family covers, absent when the sign-in named none.
- `issuedAt`: when the refresh token being spent was issued, at the code exchange or the last rotation, in seconds since the epoch. It is absent for a token saved before 0.1.0, which did not record it.
- `expiresAt`: when the family expires, which rotation never extends.

`issuedAt` gives an idle timeout: a family that has not been refreshed for a week ends, while one in use lives to its `expiresAt`. A token without `issuedAt` falls back to `authTime`, the older of the two:

```ts
import type { RefreshCheck } from "@codenhub/oidc/provider";

const IDLE_SECONDS = 7 * 24 * 60 * 60;

export const onRefresh = ({ issuedAt, authTime }: RefreshCheck): boolean => Math.floor(Date.now() / 1000) - (issuedAt ?? authTime) <= IDLE_SECONDS;
```

`amr`, `acr` and `authTime` let a policy depend on how the user signed in. This one keeps a family that holds `payments:write` only while its sign-in used a second factor and is under 12 hours old, and leaves every other family alone:

```ts
import type { RefreshCheck } from "@codenhub/oidc/provider";

const STRONG = new Set(["otp", "hwk", "swk"]);

export const onRefresh = ({ scopes, amr, authTime }: RefreshCheck): boolean => !scopes.includes("payments:write") || ((amr ?? []).some((method) => STRONG.has(method)) && Math.floor(Date.now() / 1000) - authTime <= 12 * 60 * 60);
```

A `false` answer ends the whole family, so a client that needs the stronger sign-in signs the user in again with `acr_values` or `prompt=login`. Narrowing the request's `scope` does not help it, since `scopes` is what this refresh issues, and a family that still holds `payments:write` is refused only when a refresh asks for it.

The answer decides what happens:

- `true` issues tokens as it would without the option.
- `false` answers `invalid_grant`, calls `store.revokeGrant(grantId)` so the whole family ends, and reports `refresh_refused` to [`onDiagnostic`](#diagnostics). The client signs the user in again.
- Anything other than a boolean makes `handle` reject with `TypeError`.
- An exception, or a rejected promise, makes `handle` reject with that error, as a store failure does, and revokes nothing. The refresh token was already spent, so the client's next attempt with it is a reuse and revokes the family anyway: keep the check from failing on a transient outage, or answer `false` on purpose.

The callback is not called for a code exchange, which is the sign-in itself, nor for a request refused before this step. An access token already issued stays usable until it expires when it is a JWT, as [JWT access tokens](#jwt-access-tokens) says.

A refresh token that is spent by a request for a scope its family does not hold is gone: the provider does not issue a new one, and the client must sign the user in again. The same is true of a refresh token that a different client presents, which is refused after it has been spent. Both checks need the token's record, and the store reads it only by spending it. A `scope` that names a scope the client's record does not list or that is not a scope token, or that leaves out `openid`, is refused before the token is spent, whether or not the provider's `scopes` option defines it.

### Client credentials

A client may ask for a token for itself with `grant_type=client_credentials` (RFC 6749 §4.4). No user is involved. The client's record lists the grants it may use in `grantTypes`, which defaults to `["authorization_code"]`. The list must be non-empty, without repeats, and hold only `authorization_code` or `client_credentials`. A client that uses `client_credentials` must authenticate, so a record that gives it to a client whose `auth.method` is `none` throws `TypeError` when it is read. See [Client records](store.md#client-records).

The client authenticates as at any token request, and its `scope` parameter is read as follows:

- Absent: every scope in the client's record, except `openid` and `offline_access`.
- Present: each scope must be listed in the client's record, and must not be `openid` or `offline_access`.

Whether the provider's [`scopes`](#scopes) option defines a scope does not matter here: a scope that only the record lists is issued, and it releases no claims.

A scope that breaks these rules, or an empty result, is `invalid_scope` with status `400`. Each `resource`, when given, must be one of the client's `resources`, or the request is `invalid_target` with status `400`, and the token is for those resources.

On success the response is a `200` with `Cache-Control: no-store`, and a body with `access_token`, `token_type` (`Bearer`), `expires_in` and `scope`. It carries no `id_token` and no `refresh_token`. The access token is opaque or JWT, as [`accessToken`](#jwt-access-tokens) says. Its subject is the client identifier, and each response is its own grant, so revoking one token leaves the client's other tokens valid. The token has no `openid`, so [userinfo](#userinfo) answers `403` for it.

### Responses

A successful token response is JSON, with `Cache-Control: no-store` and `Pragma: no-cache`:

```json
{
  "access_token": "...",
  "token_type": "Bearer",
  "expires_in": 600,
  "id_token": "...",
  "refresh_token": "...",
  "scope": "openid profile offline_access"
}
```

`refresh_token` is present only when a family was issued or rotated. Every error is a JSON object holding only the OAuth code, with no `error_description`. Its status depends on the code: `invalid_client` is `401`, `server_error` is `500`, and every other code is `400`.

## JWT access tokens

The `accessToken` option chooses the format of access tokens. The default, `{ format: "opaque" }`, issues a random value. `{ format: "jwt", audience }` issues a signed JWT (RFC 9068) instead, whose `aud` is `audience`, usually the resource server's identifier, unless the token was issued for [resources](#resource-indicators). `audience` must be a non-empty string of well-formed Unicode.

```ts
import { createProvider, type ProviderOptions } from "@codenhub/oidc/provider";

declare const options: ProviderOptions; // the options shown above

export const provider = createProvider({
  ...options,
  accessToken: { format: "jwt", audience: "https://api.example" },
});
```

A JWT access token is signed with the first signing key, whatever `idTokenSigningAlg` the client has. Its header has `typ: "at+jwt"`. Its payload has `iss`, `exp` (`ttl.accessToken` after issue), `aud`, `sub`, `client_id`, `iat`, a random `jti`, and `scope` (space-separated). A user's token also has `auth_time`, `amr` and `acr` when the grant had them. A client credentials token has none of these three, and its `sub` is the client identifier.

### Claims for the resource server

`accessTokenClaims` adds the app's own claims to every JWT access token, such as the roles a resource server authorizes by. It is called for each JWT access token the provider issues: at the code exchange, at each refresh, and for client credentials. It receives a frozen `{ subject, clientId, scopes, audience, grantId }`, where `audience` is the token's, and returns an object of claims, or a promise of one.

```ts
import { createProvider, type ProviderOptions } from "@codenhub/oidc/provider";

declare const options: ProviderOptions; // the options shown above
declare function rolesOf(subject: string, audience: readonly string[]): Promise<readonly string[]>;

export const provider = createProvider({
  ...options,
  accessToken: { format: "jwt", audience: "https://api.example" },
  accessTokenClaims: async ({ subject, audience }) => ({ roles: await rolesOf(subject, audience) }),
});
```

The provider's claims always win. A returned `iss`, `exp`, `aud`, `sub`, `client_id`, `iat`, `jti`, `scope`, `auth_time`, `acr`, `amr`, `nbf`, `cnf` or `azp` is dropped, even when this token does not carry it, as is any other claim the token sets. Only own enumerable data properties are read, so a getter never runs, and a claim whose value is `undefined` is left out. The ID token and userinfo are unchanged.

A result that is not a plain object, such as an array, `null`, a `Date`, a `Map` or a class instance, makes `handle` reject with `TypeError`, and a throw or a rejection makes it reject with that error. At a refresh the callback runs before the next refresh token is saved, so a failure leaves no refresh token the client never received; the spent one makes the client's retry a reuse, which revokes the family, as for [`onRefresh`](#re-checking-a-refresh). An opaque token carries no claims, so `accessTokenClaims` without `accessToken: { format: "jwt" }` makes `createProvider` throw `TypeError`.

Whoever holds a JWT access token can read it, the client included. Put in it only what the client may see, and keep it small, since it travels with every API request. A claim reflects the moment the token was signed, so a role removed later lasts until the token expires; [`authenticate`](#authenticating-api-requests) sees a revocation at once, but not a changed role.

### Verifying a JWT access token

A resource server must not take `sub` alone for a user: a token whose `sub` equals its `client_id` belongs to the client itself (RFC 9068 §5). Tell the two apart by that comparison, and assign client identifiers that can never equal a user's subject, such as by giving them a prefix no subject has.

The provider stores a JWT access token by its digest, as it stores an opaque one, so userinfo and revocation accept it, and a revocation takes effect at the provider at once. A resource server that verifies the token offline sees a revocation only when the token expires, so keep `ttl.accessToken` short. The ID token's `at_hash` is computed over the JWT string.

A resource server verifies the token with `@codenhub/jwt`. The `at+jwt` type is what stops an ID token from passing as an access token:

```ts
import { createRemoteKeySet, createVerifier } from "@codenhub/jwt";

const verifyAccessToken = createVerifier({
  keys: createRemoteKeySet({ url: "https://sso.example/jwks" }),
  issuer: "https://sso.example",
  audience: "https://api.example",
  type: "at+jwt",
  requiredClaims: ["sub", "client_id", "exp", "iat", "jti"],
  // The provider's clock may run ahead of this server's. With the default of 0, a token issued a second
  // "in the future" is refused with `issued_in_future`.
  clockTolerance: 60,
});

declare const bearerToken: string; // from the Authorization header

const verified = await verifyAccessToken(bearerToken);
if (verified.ok) {
  // verified.value.payload.sub, .client_id, .scope
}
```

## Resource indicators

A client that calls more than one resource server can ask for a token restricted to the ones it will call, with the `resource` parameter of RFC 8707. A token for one API is then refused by another, which [`authenticate`](#authenticating-api-requests) or a JWT verifier with that `audience` checks. The [userinfo](#userinfo) endpoint does not check it: it answers any access token from a user sign-in, whatever its audience, so a resource server that holds a token can read the claims its scopes release. List in `resources` only servers you would trust with those claims. The client's record lists the resources it may name in [`resources`](store.md#client-records), each an absolute URI without a fragment, and a client without the list may name none.

```ts
import type { ClientRecord } from "@codenhub/oidc/provider";

declare const client: ClientRecord; // the client as the app registered it

const withResources: ClientRecord = { ...client, resources: ["https://api.example", "https://data.example"] };
```

`resource` may repeat, unlike every other parameter, and a value sent twice counts once. This package's client sends it with the `resource` option of `authorize`, `refresh` and `clientCredentials`; see [Resource servers](client.md#resource-servers).

- **Authorization.** Each `resource` must be one of the client's `resources`, or the request is redirected with `invalid_target`. The interaction carries them as `resources`, so the consent page can show which servers the user is granting access to. The grant covers every one of them that the client's record still lists when `completeAuthorization` issues the code, and the app cannot narrow it further.
- **Token request.** For `authorization_code` and `refresh_token`, each `resource` must be one of the client's `resources`, checked before the code or refresh token is spent, and then one the grant covers, checked after. Either failure is `invalid_target`. A request that names none gets a token for every resource the grant covers. For `client_credentials`, each `resource` must be one of the client's `resources`.
- **The token.** The access token's audience is the token request's resources, else the grant's. With neither, a JWT access token is for the `accessToken.audience` option, and an opaque one has no audience. The audience is saved on the access token record as `audience`. A JWT's `aud` is a string for one audience and an array for several.

A refresh family keeps the resources of its sign-in, so a refresh may narrow a token to fewer of them but never add one. RFC 8707 also lets a client name resources at the token endpoint that it did not name at authorization, when the provider allows it. This provider does not: a resource the user did not consent to is never added later.

## Authenticating API requests

An app that serves its own API beside the provider, over the same store, checks the API's bearer tokens with `authenticate`. It reads the access token as [userinfo](#userinfo) does, from the `Authorization: Bearer` header only, looks it up by its digest, and checks its expiry, then the `audience` and `scopes` the API requires. It works for opaque and JWT access tokens alike, and a revocation takes effect at once, since the record is read on every request.

```ts
import type { Provider } from "@codenhub/oidc/provider";

declare const provider: Provider;

export async function listItems(request: Request): Promise<Response> {
  const authenticated = await provider.authenticate(request, {
    audience: "https://api.example",
    scopes: ["data:read"],
  });
  if (!authenticated.ok) {
    console.warn("api request refused", authenticated.error.reason);
    return authenticated.error.response;
  }
  const { subject, clientId, scopes } = authenticated.value;
  return Response.json({ subject, clientId, scopes });
}
```

The value is a frozen copy of the token's [record](store.md#keys-and-records): `grantId`, `clientId`, `subject`, `scopes`, `expiresAt`, and, when the record has them, `grantType`, `authTime`, `amr`, `acr`, `sessionId` and `audience`. `grantType` is `authorization_code` for a token of a sign-in or a refresh and `client_credentials` for a client's own; `authTime`, `amr` and `acr` describe the user's sign-in, so a client credentials token has none. A token saved before 0.1.0 has none of these four, so an API that requires them must refuse a token that lacks them rather than read the lack as a weak sign-in. A client credentials token's `subject` is the client identifier, as in a [JWT access token](#jwt-access-tokens). A failure carries a `response` to return as it is, the RFC 6750 §3 challenge, and a `reason` for the app's logs:

| Request                                                                 | `reason`                          | `response`                                                                   |
| ----------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| No `Authorization` header, or one of another scheme such as `Basic`     | `access_token_missing`            | `401` with `WWW-Authenticate: Bearer`, and no error code.                    |
| A `Bearer` header that is not a well-formed credential                  | `access_token_malformed`          | `400` with `error="invalid_request"`.                                        |
| A token that is not a live access token, such as an ID or refresh token | `access_token_unknown`            | `401` with `error="invalid_token"`.                                          |
| An expired access token                                                 | `access_token_expired`            | `401` with `error="invalid_token"`.                                          |
| A token whose client the store no longer finds                          | `access_token_client_unknown`     | `401` with `error="invalid_token"`.                                          |
| A token whose `audience` does not include the required one              | `access_token_audience_mismatch`  | `401` with `error="invalid_token"`.                                          |
| A token without one of the required scopes                              | `access_token_scope_insufficient` | `403` with `error="insufficient_scope"`, and the required scopes in `scope`. |

The audience is checked before the scopes, so a token for another API is refused as invalid rather than told which scopes it lacks. The failure's issue code is the RFC 6750 error, `invalid_token` for a request with no token, and it has the token's `clientId` once the store found the token. Each response is `no-store` and carries no CORS headers, since the app owns its API's cross-origin policy. Leave `audience` out only for an API that every access token of the provider may call: without it, a token issued for another resource server passes.

`authenticate` never throws for a request and does not report to [`onDiagnostic`](#diagnostics), since a refused API call is the API's to log. It rejects when the store does, and with a `TypeError` when the options are malformed: not an object, a member other than `scopes` and `audience`, such as a misspelled `scope`, `scopes` that is not an array of scope tokens, or an `audience` that is not a non-empty string. It also rejects with a `TypeError` when the store returns a malformed access token or client record, as every method that reads one does. A resource server that does not share the store verifies a JWT access token offline instead; see [JWT access tokens](#jwt-access-tokens). Token introspection (RFC 7662) is not supported.

## Userinfo

The userinfo endpoint answers `GET` and `POST`, and `OPTIONS` for a preflight. It reads the access token from the `Authorization` header only, in the form `Bearer` followed by one or more spaces and an RFC 6750 token. The scheme's letter case does not matter. A token in the body or the query is never read, so a credential does not land in a URL a proxy or a log keeps.

| Request                                                                                          | Answer                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No `Authorization` header, or one of another scheme such as `Basic`                              | `401` with `WWW-Authenticate: Bearer`, and no error code, as RFC 6750 asks.                                                                                                                                                                                       |
| A `Bearer` header that is not a well-formed credential                                           | `400` with `WWW-Authenticate: Bearer error="invalid_request"`.                                                                                                                                                                                                    |
| A token that is unknown, expired, from a revoked grant, or of a client the store no longer finds | `401` with `WWW-Authenticate: Bearer error="invalid_token"`.                                                                                                                                                                                                      |
| A valid access token                                                                             | `200` with the released claims as JSON, and `Cache-Control: no-store`.                                                                                                                                                                                            |
| A valid access token whose scopes do not include `openid`                                        | `403` with `WWW-Authenticate: Bearer error="insufficient_scope"`, and `claims` is not called. A token from a user sign-in always has `openid`. A client-credentials token has none, so this is the answer it gets; see [Client credentials](#client-credentials). |

The lookup finds only access tokens. An ID token or a refresh token presented here is not found, so it gets `invalid_token`. The token's audience is not checked: a token restricted to a resource server with [resource indicators](#resource-indicators) is answered here like any other, since the code exchange of this package's client asks for one without naming a resource, and that token's audience is the grant's resources. The released claims are the names the token's scopes release, each taken from what the `claims` callback returns, and `sub` set to the token's subject. See [Claims](#claims).

## Token revocation

The revocation endpoint implements [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009). A client uses it to end a sign-in it no longer needs. It answers `POST` with an `application/x-www-form-urlencoded` body, and the client authenticates exactly as it does at the token endpoint. See [Client authentication](#client-authentication).

It reads two parameters:

- `token`, required: the access token or refresh token to revoke.
- `token_type_hint`, optional. The provider ignores it and looks up both kinds of token, which RFC 7009 allows.

Revoking either kind of token revokes its whole grant, so every access token and refresh token issued from that sign-in stops working. The provider does this through the store's `revokeGrant`, and the endpoint needs no other store method.

| Request                                                                          | Answer                                                                                                                                                                    |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token` missing or empty                                                         | `400`, `invalid_request`.                                                                                                                                                 |
| A token the store does not find: unknown, purged, or of an already revoked grant | `200`, with nothing revoked. The answer does not show whether the token existed.                                                                                          |
| An access token or refresh token the store holds, live or expired                | `200`, and its grant is revoked. The provider does not check `expiresAt` here, so an expired token the store still holds revokes its grant the same way a live one does.  |
| A refresh token already spent, of any client                                     | `200`, and its grant is revoked, since a spent token presented again is a replay.                                                                                         |
| A token issued to another client                                                 | `400`, `invalid_request`. An access token is left alone. A refresh token is spent and its grant is revoked, because a refresh token in another client's hands has leaked. |
| A method other than `POST` or `OPTIONS`                                          | `405`, with `Allow: POST, OPTIONS`.                                                                                                                                       |

Every answer carries the CORS headers described under [Cross-origin requests](#cross-origin-requests), and the `200` and `400` responses carry `Cache-Control: no-store`. Preflights are answered for any origin.

A revocation that revoked a grant is reported to [`onDiagnostic`](#diagnostics) as `token_revoked`, with status `200`, the grant and its subject. A `200` for a token the store did not find revoked nothing and is not reported.

The package has no introspection endpoint. A resource server sees a revocation only by calling the userinfo endpoint, or through [`authenticate`](#authenticating-api-requests) when the app serves it over the provider's store. A resource server that accepts an access token otherwise, such as a JWT verified offline, keeps accepting it until the token expires.

## Discovery and JWKS

Both are public documents and may be cached. They answer `GET`, with `Cache-Control: public, max-age=300`. The JWKS response is `{ "keys": [...] }`, holding the public half of every signing key, and every key of `verificationKeys`, as a JWK, so a relying party can verify the signatures, including those of a key being rotated out. The keys are exported once and then served from memory, and a failed export is not kept, so the next request tries again.

## Cross-origin requests

The discovery, JWKS, token, userinfo and revocation endpoints answer any origin, with `Access-Control-Allow-Origin: *`, and they answer CORS preflights. A response that carries a `WWW-Authenticate` challenge, from userinfo or from client authentication at the token and revocation endpoints, also sends `Access-Control-Expose-Headers: WWW-Authenticate`, so a browser client can read it. This is safe because none of them reads cookies or any other ambient credential: a request is authorized only by what it carries itself, so a page on another origin can do nothing through them that a server could not do with the same credentials.

The authorization endpoint never receives CORS headers. The app serves it, so the app decides its headers, and the package adds none, which means a cross-origin page cannot read its response. The endpoint is meant for top-level navigation. Protecting it from requests that other sites trigger is the app's job, as [Hostile input](security.md) notes.

## Client secrets

A confidential client's secret is generated and stored by the provider in a form that cannot be used if the store leaks.

- `generateClientSecret()` returns a new secret: 256 bits from the Web Crypto random number generator, base64url-encoded into 43 characters. Give it to the client once.
- `hashClientSecret(secret)` returns a promise of the base64url SHA-256 digest of the secret. Store it in the record's `auth.secretHashes`, a list, and never the secret itself.

### Rotating a secret

`auth.secretHashes` lists every secret the client may use, and a presented secret authenticates when it matches any entry. That lets a secret change without downtime:

1. Generate the new secret and add its hash to `secretHashes`, next to the old one.
2. Roll the new secret out to the client.
3. Remove the old hash once the client no longer sends the old secret.

The list must be non-empty and every entry a non-empty string, or the provider throws `TypeError` when it reads the record. The provider compares the presented secret with every entry, and does not stop at the first match, so the time a request takes does not show which entry matched. It does grow with the number of entries.

A single SHA-256 is enough here because the secret is 256 bits of randomness and cannot be guessed. It is not enough for a password a person chose, so never use one as a client secret: the hash would then be cheap to attack offline. `client_secret_jwt` is the exception. Its HMAC key must be the secret itself, so the record holds `SecretKey` objects instead of digests, and the store must keep those keys protected.

A `client_secret_jwt` client rotates the same way, through `auth.keys`: a non-empty list of `SecretKey` objects, any of which may sign the client's assertions. Add the new key next to the old one, roll it out to the client, and remove the old key once the client no longer signs with it. The provider verifies an assertion with every key in the list, and does not stop at the first that verifies, as it does for `secretHashes`. An empty list, or an entry that is not a `SecretKey`, is a bug in the store, and the provider throws `TypeError` when it reads the record.

## Errors

The provider answers a request with one of three kinds of error, and the kind follows the endpoint:

- **Authorization endpoint, before the client is verified:** the app renders the error, because the package cannot trust the request enough to send the browser anywhere. This is `beginAuthorization` with `redirect: null`.
- **Authorization endpoint, after the client is verified:** a `302` to the registered redirect URI, carrying `error`, `state` and `iss`. This is `beginAuthorization` with a `redirect`, and `completeAuthorization` for a denial.
- **Token and userinfo endpoints:** the OAuth error responses described above, which carry only the code.

No response carries `error_description`. The only request value an error response repeats is `state`, which the client sent to get it back. [Issues](errors.md) lists the codes each result can carry.

### Diagnostics

The token, userinfo and revocation endpoints tell the client only the OAuth error code, so a client cannot tell an expired code from a wrong verifier. `onDiagnostic` tells the operator why, and also reports each revocation, as a security event. It is set when the provider is created:

```ts
import { createProvider, type ProviderOptions } from "@codenhub/oidc/provider";

declare const options: ProviderOptions; // the options shown above

export const provider = createProvider({
  ...options,
  onDiagnostic: (diagnostic, request) => {
    const agent = request.headers.get("user-agent") ?? "";
    console.warn(`OIDC ${diagnostic.endpoint} refused: ${diagnostic.reason}`, diagnostic.clientId ?? "", agent);
  },
});
```

Each diagnostic is a frozen object with these members:

- `endpoint`: `token`, `userinfo` or `revocation`.
- `reason`: why the request was refused. The values are listed below.
- `status`: the HTTP status the client was sent.
- `clientId`: the client, when the provider learned it from the store: the authenticated client, a registered client whose authentication failed, or the client a presented token belongs to. It is absent when the request only named a client, such as an unknown one.
- `grantId`: the grant of the code or token the request presented, once the store returned it. A replay names the grant it revoked. Absent when the store did not find the code or token, or the request was refused before the lookup.
- `subject`: the user of that grant, from the same record, and the client identifier for a client credentials token. Absent for a replay, since the store then returns only the grant, and whenever `grantId` is. A subject identifies a person, so a log that keeps diagnostics keeps personal data; keep it under the rules for such data, or log `grantId` alone.

The reasons, grouped as in the provider's types:

| Group                                   | Reasons                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The request, before the client is known | `content_type`, `body`, `parameters`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Client authentication                   | `client_credentials_missing`, `client_credentials_ambiguous`, `client_credentials_malformed`, `client_unknown`, `client_method_mismatch`, `client_credentials_wrong`                                                                                                                                                                                                                                                                                                                                                         |
| The token request                       | `grant_type_missing`, `grant_type_unsupported`, `grant_type_unauthorized`, `parameter_missing`, `code_verifier_malformed`, `code_verifier_missing`, `code_verifier_unexpected`, `code_unknown`, `code_replayed`, `code_expired`, `code_client_mismatch`, `redirect_uri_mismatch`, `code_verifier_mismatch`, `scope_invalid`, `refresh_token_unknown`, `refresh_token_replayed`, `refresh_token_expired`, `refresh_token_client_mismatch`, `scope_not_granted`, `refresh_refused`, `resource_invalid`, `resource_not_granted` |
| Userinfo                                | `access_token_missing`, `access_token_malformed`, `access_token_unknown`, `access_token_expired`, `access_token_client_unknown`, `access_token_without_openid`                                                                                                                                                                                                                                                                                                                                                               |
| Revocation                              | `token_missing`, `token_of_another_client`, `token_revoked`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

The callback is called once for each refusal that is answered with an OAuth error response, and once for each revocation that revoked a grant, as `token_revoked` with status `200`, after the response is built and before `handle` resolves. A `405` for a method the endpoint does not accept, and an `OPTIONS` preflight, are not reported. Authorization failures are not reported either, since `beginAuthorization` and `completeAuthorization` return their issues. The diagnostic never holds a value the request carried: no token, code, verifier, secret or redirect URI. `grantId` and `subject` come from the store's record, never from the request.

The second argument is the same `Request` object `handle` was given, for what an audit log records beside the reason: the user agent, the client address a proxy or the platform puts in a header such as `x-forwarded-for` or `cf-connecting-ip`, or the URL's path. A callback that takes only the diagnostic keeps working. A token or revocation request refused after its body was read has `request.bodyUsed` `true`, and reading the body again rejects; one refused for its content type is refused before the body is read, and the userinfo endpoint reads none, so do not rely on the body either way. Log chosen headers and the URL's path, not its query, which the client wrote and which can carry a token or another secret. An address header is only as trustworthy as whatever sets it: trust `x-forwarded-for` only behind a proxy that overwrites it. Never log the `authorization` header or the body: they carry the client's secret or assertion, the code, the verifier and the tokens, which the diagnostic itself never holds.

The callback may return a promise. `handle` awaits it, so a slow callback delays the response. If it throws or its promise rejects, `handle` rejects, the same as for a store failure, so keep it from throwing. A value that is not a function makes `createProvider` throw `TypeError`.

Next, [Store](store.md) covers the persistence the provider calls: every method, the atomicity it needs, and how to check an adapter.
