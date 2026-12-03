import type { AsymmetricAlgorithm } from "@codenhub/jwt";

import { isRedirectUri, isResourceUri } from "../shared/urls";
import {
  CLIENT_TTL_NAMES,
  describeTtlRange,
  findUnknownMember,
  isSecureUrl,
  isTtlInRange,
  type ResolvedTtl,
  SCOPE_TOKEN,
} from "./options";
import type { ClientRecord, GrantType, OidcStore } from "./types";

/** Every algorithm a signing key may have; a `Record`, so a new `@codenhub/jwt` algorithm fails to compile here. */
const ID_TOKEN_ALGORITHMS: Readonly<Record<AsymmetricAlgorithm, true>> = {
  ES256: true,
  ES384: true,
  ES512: true,
  EdDSA: true,
  Ed25519: true,
  RS256: true,
  RS384: true,
  RS512: true,
  PS256: true,
  PS384: true,
  PS512: true,
};

const AUTH_METHODS = new Set([
  "none",
  "client_secret_basic",
  "client_secret_post",
  "client_secret_jwt",
  "private_key_jwt",
]);

const GRANT_TYPES: ReadonlySet<unknown> = new Set<GrantType>(["authorization_code", "client_credentials"]);
const DEFAULT_GRANT_TYPES: readonly GrantType[] = Object.freeze(["authorization_code"]);

/**
 * The members of the objects this package defines inside a record. Unlike the record itself, which may be a whole
 * database row (scope.md decision 95), these hold nothing but what the provider reads, so a misspelt member such as
 * `ttl.acessToken` is refused instead of leaving the provider's lifetime in place (decision 105).
 */
const TTL_MEMBERS: Readonly<Record<string, true>> = Object.fromEntries(CLIENT_TTL_NAMES.map((name) => [name, true]));
const BACKCHANNEL_LOGOUT_MEMBERS: Readonly<Record<string, true>> = { uri: true, sessionRequired: true };

/** A client record that passed {@link checkClientRecord}, with its grants and PKCE requirement resolved. */
export type CheckedClient = ClientRecord & { readonly grantTypes: readonly GrantType[]; readonly requirePkce: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** `every` skips the holes of a sparse array, so each index is read, a hole as `undefined`. */
const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && Array.from(value).every((entry) => typeof entry === "string" && entry !== "");

const invalid = (requirement: string): never => {
  throw new TypeError(`OidcStore.findClient: a client record ${requirement}`);
};

/** What a client record is checked against: the provider's resolved options it reads. */
export interface ClientRecordRules {
  /** The provider's signing keys, one of which the record's `idTokenSigningAlg` must name. */
  readonly publicKeys: readonly { readonly alg: string }[];
  /** Whether `backchannelLogout.uri` may be `http` on a loopback host. */
  readonly allowInsecureLoopback: boolean;
}

/**
 * Checks a client record the store returned for the client it was asked for. The store is the app's own
 * code, so a malformed record is a programmer error and throws rather than failing the request.
 *
 * @param record - What the store returned.
 * @param clientId - The client that was looked up.
 * @param rules - The provider options the record is checked against.
 * @throws {TypeError} When the record is malformed or names another client.
 */
export function checkClientRecord(record: unknown, clientId: string, rules: ClientRecordRules): CheckedClient {
  const signingKeys = rules.publicKeys;
  if (!isRecord(record) || record.clientId !== clientId) {
    return invalid("must be an object whose clientId is the one looked up");
  }
  const grantTypes = readGrantTypes(record.grantTypes);
  const signsUsersIn = grantTypes.includes("authorization_code");
  if (
    !isStringArray(record.redirectUris) ||
    (signsUsersIn && record.redirectUris.length === 0) ||
    !Array.from(record.redirectUris).every(isRedirectUri)
  ) {
    return invalid(
      "must list redirect URIs, at least one for authorization_code, each absolute, of visible ASCII, without fragment or credentials, and not javascript:, data:, vbscript: or file:",
    );
  }
  if (!isStringArray(record.scopes) || (signsUsersIn && !record.scopes.includes("openid"))) {
    return invalid("must list scopes, including openid for authorization_code");
  }
  const { auth } = record;
  if (!isRecord(auth) || typeof auth.method !== "string" || !AUTH_METHODS.has(auth.method)) {
    return invalid("must have an auth.method this provider supports");
  }
  if (
    (auth.method === "client_secret_basic" || auth.method === "client_secret_post") &&
    (!isStringArray(auth.secretHashes) || auth.secretHashes.length === 0)
  ) {
    return invalid("must carry a non-empty auth.secretHashes list of non-empty strings for a client secret method");
  }
  if (
    auth.method === "client_secret_jwt" &&
    (!Array.isArray(auth.keys) ||
      auth.keys.length === 0 ||
      !Array.from(auth.keys as unknown[]).every((key) => isRecord(key) && key.kind === "secret"))
  ) {
    return invalid("must carry a non-empty auth.keys list of secret keys for client_secret_jwt");
  }
  if (auth.method === "private_key_jwt" && (!isRecord(auth.keys) || typeof auth.keys.select !== "function")) {
    return invalid("must carry an auth.keys key set for private_key_jwt");
  }
  if (
    record.postLogoutRedirectUris !== undefined &&
    (!isStringArray(record.postLogoutRedirectUris) || !record.postLogoutRedirectUris.every(isRedirectUri))
  ) {
    return invalid("must list postLogoutRedirectUris, when present, by the rules of redirectUris");
  }
  if (auth.method === "none" && grantTypes.includes("client_credentials")) {
    return invalid("must not allow client_credentials to a client whose auth.method is none");
  }
  checkTtl(record.ttl);
  const { idTokenSigningAlg } = record;
  if (
    idTokenSigningAlg !== undefined &&
    (typeof idTokenSigningAlg !== "string" ||
      !Object.hasOwn(ID_TOKEN_ALGORITHMS, idTokenSigningAlg) ||
      !signingKeys.some((key) => key.alg === idTokenSigningAlg))
  ) {
    return invalid("must name, as idTokenSigningAlg, the algorithm of one of the provider's signing keys");
  }
  const { requirePkce } = record;
  if (requirePkce !== undefined && typeof requirePkce !== "boolean") {
    return invalid("must give requirePkce, when present, as a boolean");
  }
  if (record.idTokenClaims !== undefined && typeof record.idTokenClaims !== "boolean") {
    return invalid("must give idTokenClaims, when present, as a boolean");
  }
  if (requirePkce === false && auth.method === "none") {
    return invalid("must not turn requirePkce off for a client whose auth.method is none");
  }
  if (record.resources !== undefined && (!isStringArray(record.resources) || !record.resources.every(isResourceUri))) {
    return invalid(
      "must list resources, when present, as absolute URIs of visible ASCII without a fragment or a backslash, with an authority after // for a special scheme such as https",
    );
  }
  checkBackchannelLogout(record.backchannelLogout, rules.allowInsecureLoopback);
  // Resolved here, so every endpoint reads the list and the flag without repeating the default.
  return { ...(record as unknown as ClientRecord), grantTypes, requirePkce: requirePkce ?? true };
}

/**
 * Finds a client in the store and checks its record, or returns `undefined` when the store has none.
 *
 * @remarks
 * A record for another client identifier is treated as none. A store whose lookup ignores case or trailing spaces,
 * as a case-insensitive SQL collation does, returns `svc` for `SVC`; refusing it as unknown keeps that adapter bug
 * from becoming a `TypeError` any request could trigger (invariant 8), and keeps one client from answering for
 * another. Any other malformed record still throws.
 */
export async function findClientRecord(
  store: Pick<OidcStore, "findClient">,
  clientId: string,
  rules: ClientRecordRules,
): Promise<CheckedClient | undefined> {
  const record: unknown = await store.findClient(clientId);
  if (record === undefined) {
    return undefined;
  }
  if (isRecord(record) && typeof record.clientId === "string" && record.clientId !== clientId) {
    return undefined;
  }
  return checkClientRecord(record, clientId, rules);
}

/**
 * Checks a client's back-channel logout registration. Its URI is called by the app's server, so it must be `https`
 * (scope.md decision 7), or `http` on a loopback host with `allowInsecureLoopback` (decision 111), unlike a redirect
 * URI, which a browser follows and a native app may register by custom scheme.
 */
function checkBackchannelLogout(backchannelLogout: unknown, allowInsecureLoopback: boolean): void {
  if (backchannelLogout === undefined) {
    return;
  }
  if (
    !isRecord(backchannelLogout) ||
    Array.isArray(backchannelLogout) ||
    !isSecureUrl(backchannelLogout.uri, allowInsecureLoopback) ||
    (backchannelLogout.sessionRequired !== undefined && typeof backchannelLogout.sessionRequired !== "boolean")
  ) {
    invalid(
      "must give backchannelLogout, when present, as an object with a uri that is an absolute https URL, or http on a loopback host with allowInsecureLoopback, of visible ASCII without fragment or credentials, and a boolean sessionRequired when given",
    );
  }
  rejectUnknownMember(backchannelLogout as object, BACKCHANNEL_LOGOUT_MEMBERS, "backchannelLogout");
}

/** Throws when `value`, an object this package defines inside a record, has a member the provider does not read. */
function rejectUnknownMember(value: object, known: Readonly<Record<string, true>>, path: string): void {
  const name = findUnknownMember(value, known);
  if (name !== undefined) {
    invalid(`must not have ${path}.${name}, which the provider does not read`);
  }
}

/**
 * Checks a client's own lifetimes, each held to the bounds of the provider's option of the same name. Only
 * `undefined` leaves a lifetime to the provider, so an explicit `null` is refused like any other non-integer.
 */
function checkTtl(ttl: unknown): void {
  if (ttl === undefined) {
    return;
  }
  if (!isRecord(ttl) || Array.isArray(ttl)) {
    invalid("must give ttl, when present, as an object");
  }
  const lifetimes = ttl as Record<string, unknown>;
  rejectUnknownMember(lifetimes, TTL_MEMBERS, "ttl");
  for (const name of CLIENT_TTL_NAMES) {
    if (lifetimes[name] !== undefined && !isTtlInRange(name, lifetimes[name])) {
      invalid(`must give ttl.${name}, when present, as ${describeTtlRange(name)}`);
    }
  }
}

/**
 * Whether a request may ask `client` for `scope`: it is a scope token (RFC 6749 §3.3) the client's record lists.
 * What the provider's `scopes` option defines does not matter here: a scope the record allows and the option lacks
 * is accepted and releases no claims, so an app-defined scope can live only in the database.
 */
export const isScopeOfClient = (client: Pick<ClientRecord, "scopes">, scope: string): boolean =>
  SCOPE_TOKEN.test(scope) && client.scopes.includes(scope);

/**
 * Whether a request may ask for tokens to every one of `resources` (RFC 8707 §2): each is one of the client's
 * `resources`, compared byte for byte. A client without the list may name none.
 */
export const areResourcesOfClient = (client: Pick<ClientRecord, "resources">, resources: readonly string[]): boolean =>
  resources.every((resource) => client.resources?.includes(resource) === true);

/**
 * The resources of a grant that the client's record still lists, in the grant's order, or `undefined` when none is
 * left, so a token falls back as one for a grant without resources does. Narrowing to the current record means a
 * resource an admin removed stops being issued, and comes back once it is listed again, as scopes do; it only ever
 * drops resources, so it cannot widen what the grant covers.
 */
export function resourcesOfClient(
  client: Pick<ClientRecord, "resources">,
  resources: readonly string[] | undefined,
): readonly string[] | undefined {
  const listed = resources?.filter((resource) => client.resources?.includes(resource) === true);
  return listed === undefined || listed.length === 0 ? undefined : listed;
}

/** The lifetimes for tokens of `client`: its own where its record sets them, the provider's otherwise. */
export function lifetimesOf(provider: ResolvedTtl, client: ClientRecord): ResolvedTtl {
  const own = client.ttl;
  return own === undefined
    ? provider
    : {
        ...provider,
        ...Object.fromEntries(
          CLIENT_TTL_NAMES.filter((name) => own[name] !== undefined).map((name) => [name, own[name]]),
        ),
      };
}

/** The client's grants, or the default when the record has none. */
function readGrantTypes(grantTypes: unknown): readonly GrantType[] {
  if (grantTypes === undefined) {
    return DEFAULT_GRANT_TYPES;
  }
  if (
    !Array.isArray(grantTypes) ||
    grantTypes.length === 0 ||
    !Array.from(grantTypes).every((grantType) => GRANT_TYPES.has(grantType)) ||
    new Set(grantTypes).size !== grantTypes.length
  ) {
    return invalid("must list grantTypes as authorization_code or client_credentials, at least one, without repeats");
  }
  return grantTypes as readonly GrantType[];
}
