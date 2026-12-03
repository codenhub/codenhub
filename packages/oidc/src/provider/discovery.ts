import { exportPublicJwk, JWS_ALGORITHMS, type Jwk } from "@codenhub/jwt";

import { deepFreeze } from "../shared/result";
import type { ProviderMetadata } from "../shared/types";
import type { ResolvedOptions } from "./options";

/**
 * Claims an ID token MAY carry, none released by any scope (OpenID Connect Core §2). `sub`, `iss`, `aud`,
 * `exp`, `iat`, `auth_time` and `at_hash` are always present; `nonce`, `acr`, `amr` and `sid` are conditional.
 */
const ID_TOKEN_CLAIMS: readonly string[] = [
  "sub",
  "iss",
  "aud",
  "exp",
  "iat",
  "auth_time",
  "nonce",
  "acr",
  "amr",
  "at_hash",
  "sid",
];

/**
 * Algorithms a client may sign its token-endpoint authentication with (RFC 7523 §3, OpenID Connect Core
 * §9), published so a client picks one the provider accepts. The assertion verifier accepts every algorithm
 * `@codenhub/jwt` verifies whose key the client registered, so the list is that package's own: a hand-written
 * one fell behind when `@codenhub/jwt` 0.1.0 added algorithms, and a strict client refused the ones left out.
 */
const TOKEN_ENDPOINT_AUTH_SIGNING_ALGS: readonly string[] = JWS_ALGORITHMS;

/** The members of a JWKS document (RFC 7517 §5). */
export interface JwksDocument {
  readonly keys: readonly Jwk[];
}

/** Returns the distinct values of `values`, in the order each first appears. */
const unique = <T>(values: Iterable<T>): T[] => [...new Set(values)];

/** The claim names the provider can release: the ID token's own claims, then every scope's claims. */
function listClaimsSupported(options: ResolvedOptions): string[] {
  const scopeClaims = [...options.scopeClaims.values()].flat();
  return unique([...ID_TOKEN_CLAIMS, ...scopeClaims]);
}

/**
 * The algorithms of the signing keys, which is what a client may expect in an ID token. A verification key's
 * algorithm is left out, since no ID token is signed with it.
 */
function listSigningAlgs(options: ResolvedOptions): string[] {
  return unique(options.publicKeys.map((key) => key.alg));
}

/** The auth methods that sign an assertion, and so need a list of signing algorithms beside them. */
const SIGNING_AUTH_METHODS: readonly string[] = ["client_secret_jwt", "private_key_jwt"];

/**
 * The signing algorithm members, computed even when left out: an app's list beside auth methods that sign nothing
 * would advertise algorithms no endpoint uses.
 */
const SIGNING_ALG_MEMBERS: readonly string[] = [
  "token_endpoint_auth_signing_alg_values_supported",
  "revocation_endpoint_auth_signing_alg_values_supported",
];

/** The member `name` listing the signing algorithms, or no member when none of `methods` signs. */
const signingAlgsMember = <K extends string>(
  name: K,
  methods: readonly string[],
): Partial<Record<K, readonly string[]>> =>
  methods.some((method) => SIGNING_AUTH_METHODS.includes(method))
    ? ({ [name]: TOKEN_ENDPOINT_AUTH_SIGNING_ALGS } as Record<K, readonly string[]>)
    : {};

/**
 * Builds the OpenID Provider metadata this provider publishes at its discovery endpoint.
 *
 * @remarks
 * Every value comes from the resolved options, so the document cannot drift from what the endpoints
 * enforce. The flags for features this package does not implement (`claims` and `request` parameters) are
 * published as unsupported, so a client never tries them. `subject_types_supported` is the app's `subjectTypes`,
 * since the app derives the subjects. The grant types, client auth methods, scopes and prompt values are the ones
 * `metadata` narrowed them to, if it did; a signing algorithm list is left out when its auth methods sign nothing. The
 * app's other `metadata` members follow the computed ones; they were checked only for shape and against the computed
 * members, so the app answers for any feature one of them claims.
 *
 * @param options - Validated provider options.
 * @returns A deep-frozen metadata document.
 * @throws {TypeError} When the `metadata` option names a member computed here.
 */
export function buildMetadata(options: ResolvedOptions): ProviderMetadata {
  const computed = computeMetadata(options);
  for (const name of Object.keys(options.metadata)) {
    if (Object.hasOwn(computed, name) || SIGNING_ALG_MEMBERS.includes(name)) {
      throw new TypeError(`createProvider: metadata.${name} is a member the provider computes`);
    }
  }
  return deepFreeze({ ...computed, ...options.metadata });
}

function computeMetadata(options: ResolvedOptions): ProviderMetadata {
  return {
    issuer: options.issuer,
    authorization_endpoint: options.endpoints.authorization,
    token_endpoint: options.endpoints.token,
    userinfo_endpoint: options.endpoints.userinfo,
    jwks_uri: options.endpoints.jwks,
    scopes_supported: options.advertised.scopes,
    response_types_supported: ["code"],
    response_modes_supported: ["query", "form_post"],
    grant_types_supported: options.advertised.grantTypes,
    subject_types_supported: options.subjectTypes,
    id_token_signing_alg_values_supported: listSigningAlgs(options),
    token_endpoint_auth_methods_supported: options.advertised.tokenAuthMethods,
    ...signingAlgsMember("token_endpoint_auth_signing_alg_values_supported", options.advertised.tokenAuthMethods),
    claims_supported: listClaimsSupported(options),
    code_challenge_methods_supported: ["S256"],
    revocation_endpoint: options.endpoints.revocation,
    end_session_endpoint: options.endpoints.endSession,
    revocation_endpoint_auth_methods_supported: options.advertised.revocationAuthMethods,
    ...signingAlgsMember(
      "revocation_endpoint_auth_signing_alg_values_supported",
      options.advertised.revocationAuthMethods,
    ),
    authorization_response_iss_parameter_supported: true,
    backchannel_logout_supported: true,
    backchannel_logout_session_supported: true,
    claims_parameter_supported: false,
    request_parameter_supported: false,
    request_uri_parameter_supported: false,
    prompt_values_supported: options.advertised.prompts,
  };
}

/** Exports the public keys, and returns the frozen JWKS document holding them. */
async function exportJwks(options: ResolvedOptions): Promise<JwksDocument> {
  const keys = await Promise.all(options.publishedKeys.map((key) => exportPublicJwk(key)));
  return deepFreeze({ keys });
}

/**
 * Creates the loader of the JWKS document, which exports the keys once and then serves the same object.
 *
 * @remarks
 * A failed export is not cached: the rejected promise is dropped, so the next request tries again instead
 * of answering with the failure for the life of the process.
 *
 * @param options - Validated provider options.
 * @returns A function that resolves the JWKS document.
 */
export function createJwksDocument(options: ResolvedOptions): () => Promise<JwksDocument> {
  let pending: Promise<JwksDocument> | undefined;
  const load = async (): Promise<JwksDocument> => {
    try {
      return await exportJwks(options);
    } catch (error) {
      pending = undefined;
      throw error;
    }
  };
  return () => {
    pending ??= load();
    return pending;
  };
}
