import type { AsymmetricAlgorithm } from "@codenhub/jwt";

import { fail } from "../shared/result";
import type { OidcPathSegment, OidcResult } from "../shared/types";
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
import type { ClientAuthentication, ClientRecord, GrantType, OidcStore } from "./types";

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
const DEFAULT_GRANT_TYPES: readonly GrantType[] = /* @__PURE__ */ Object.freeze(["authorization_code"]);

/**
 * The members of the objects this package defines inside a record. Unlike the record itself, which may be a whole
 * database row (scope.md decision 95), these hold nothing but what the provider reads, so a misspelt member such as
 * `ttl.acessToken` is refused instead of leaving the provider's lifetime in place (decision 105).
 */
const TTL_MEMBERS: Readonly<Record<string, true>> = /* @__PURE__ */ Object.fromEntries(
  /* @__PURE__ */ CLIENT_TTL_NAMES.map((name) => [name, true]),
);
const BACKCHANNEL_LOGOUT_MEMBERS: Readonly<Record<string, true>> = { uri: true, sessionRequired: true };

const CLIENT_REQUIREMENT = "must be an object whose clientId is the one looked up";
const REDIRECT_URIS_REQUIREMENT =
  "must list redirect URIs, at least one for authorization_code, each absolute, of visible ASCII, without fragment or credentials, and not javascript:, data:, vbscript: or file:";
const SCOPES_REQUIREMENT = "must list scopes, including openid for authorization_code";
const AUTH_METHOD_REQUIREMENT = "must have an auth.method this provider supports";
const SECRET_HASHES_REQUIREMENT =
  "must carry a non-empty auth.secretHashes list of non-empty strings for a client secret method";
const SECRET_KEYS_REQUIREMENT = "must carry a non-empty auth.keys list of secret keys for client_secret_jwt";
const BACKCHANNEL_LOGOUT_REQUIREMENT =
  "must give backchannelLogout, when present, as an object with a uri that is an absolute https URL, or http on a loopback host with allowInsecureLoopback, of visible ASCII without fragment or credentials, and a boolean sessionRequired when given";
const GRANT_TYPES_REQUIREMENT =
  "must list grantTypes as authorization_code or client_credentials, at least one, without repeats";

/** A client record that passed {@link checkClientRecord}, with its grants and PKCE requirement resolved. */
export type CheckedClient = ClientRecord & { readonly grantTypes: readonly GrantType[]; readonly requirePkce: boolean };

/**
 * The first rule a record breaks: the path of the member that breaks it, from the record, with an index for a list
 * entry, and the requirement, worded to follow "a client record".
 */
class RecordFailure {
  readonly requirement: string;
  readonly path: readonly OidcPathSegment[];

  constructor(requirement: string, path: readonly OidcPathSegment[]) {
    this.requirement = requirement;
    this.path = path;
  }
}

const refuse = (requirement: string, ...path: OidcPathSegment[]): RecordFailure => new RecordFailure(requirement, path);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value !== "";

const isRedirectUriEntry = (entry: unknown): boolean => isNonEmptyString(entry) && isRedirectUri(entry);

const isResourceEntry = (entry: unknown): boolean => isNonEmptyString(entry) && isResourceUri(entry);

const isSecretKey = (entry: unknown): boolean => isRecord(entry) && entry.kind === "secret";

/**
 * Refuses `value` unless it is a list of entries `isEntry` accepts, at the list's path, or at its first refused
 * entry's. `findIndex` on `Array.from` reads each index, a hole of a sparse array as `undefined`.
 */
function checkList(
  value: unknown,
  isEntry: (entry: unknown) => boolean,
  requirement: string,
  ...path: string[]
): RecordFailure | undefined {
  if (!Array.isArray(value)) {
    return refuse(requirement, ...path);
  }
  const index = Array.from(value as unknown[]).findIndex((entry) => !isEntry(entry));
  return index === -1 ? undefined : refuse(requirement, ...path, index);
}

/** {@link checkList}, refusing an empty list too. */
function checkNonEmptyList(
  value: unknown,
  isEntry: (entry: unknown) => boolean,
  requirement: string,
  ...path: string[]
): RecordFailure | undefined {
  return (
    checkList(value, isEntry, requirement, ...path) ??
    ((value as readonly unknown[]).length === 0 ? refuse(requirement, ...path) : undefined)
  );
}

/**
 * Checks a client record by every rule, in a fixed order, and returns it with its grants and PKCE requirement
 * resolved, or the first rule it breaks. The one source of the rules {@link checkClientRecord} and
 * {@link checkClient} hold a record to.
 *
 * @param clientId - The client that was looked up, or `undefined` to accept any non-empty `clientId`.
 */
function inspectClientRecord(
  record: unknown,
  clientId: string | undefined,
  rules: ClientRecordRules,
): CheckedClient | RecordFailure {
  const signingKeys = rules.publicKeys;
  if (!isRecord(record)) {
    return refuse(CLIENT_REQUIREMENT);
  }
  if (clientId === undefined ? !isNonEmptyString(record.clientId) : record.clientId !== clientId) {
    return refuse(CLIENT_REQUIREMENT, "clientId");
  }
  const grantTypes = readGrantTypes(record.grantTypes);
  if (grantTypes instanceof RecordFailure) {
    return grantTypes;
  }
  const signsUsersIn = grantTypes.includes("authorization_code");
  const { auth, idTokenSigningAlg, requirePkce } = record;
  const failure =
    checkList(record.redirectUris, isRedirectUriEntry, REDIRECT_URIS_REQUIREMENT, "redirectUris") ??
    (signsUsersIn && (record.redirectUris as readonly unknown[]).length === 0
      ? refuse(REDIRECT_URIS_REQUIREMENT, "redirectUris")
      : undefined) ??
    checkList(record.scopes, isNonEmptyString, SCOPES_REQUIREMENT, "scopes") ??
    (signsUsersIn && !(record.scopes as readonly unknown[]).includes("openid")
      ? refuse(SCOPES_REQUIREMENT, "scopes")
      : undefined) ??
    checkAuth(auth) ??
    (record.postLogoutRedirectUris === undefined
      ? undefined
      : checkList(
          record.postLogoutRedirectUris,
          isRedirectUriEntry,
          "must list postLogoutRedirectUris, when present, by the rules of redirectUris",
          "postLogoutRedirectUris",
        )) ??
    ((auth as ClientAuthentication).method === "none" && grantTypes.includes("client_credentials")
      ? refuse(
          "must not allow client_credentials to a client whose auth.method is none",
          "grantTypes",
          grantTypes.indexOf("client_credentials"),
        )
      : undefined) ??
    checkTtl(record.ttl) ??
    (idTokenSigningAlg !== undefined &&
    (typeof idTokenSigningAlg !== "string" ||
      !Object.hasOwn(ID_TOKEN_ALGORITHMS, idTokenSigningAlg) ||
      !signingKeys.some((key) => key.alg === idTokenSigningAlg))
      ? refuse(
          "must name, as idTokenSigningAlg, the algorithm of one of the provider's signing keys",
          "idTokenSigningAlg",
        )
      : undefined) ??
    (requirePkce !== undefined && typeof requirePkce !== "boolean"
      ? refuse("must give requirePkce, when present, as a boolean", "requirePkce")
      : undefined) ??
    (record.idTokenClaims !== undefined && typeof record.idTokenClaims !== "boolean"
      ? refuse("must give idTokenClaims, when present, as a boolean", "idTokenClaims")
      : undefined) ??
    (requirePkce === false && (auth as ClientAuthentication).method === "none"
      ? refuse("must not turn requirePkce off for a client whose auth.method is none", "requirePkce")
      : undefined) ??
    (record.resources === undefined
      ? undefined
      : checkList(
          record.resources,
          isResourceEntry,
          "must list resources, when present, as absolute URIs of visible ASCII without a fragment or a backslash, with an authority after // for a special scheme such as https",
          "resources",
        )) ??
    checkBackchannelLogout(record.backchannelLogout, rules.allowInsecureLoopback);
  if (failure !== undefined) {
    return failure;
  }
  // Resolved here, so every endpoint reads the list and the flag without repeating the default.
  return {
    ...(record as unknown as ClientRecord),
    grantTypes,
    requirePkce: (requirePkce as boolean | undefined) ?? true,
  };
}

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
  const checked = inspectClientRecord(record, clientId, rules);
  if (checked instanceof RecordFailure) {
    throw new TypeError(`OidcStore.findClient: a client record ${checked.requirement}`);
  }
  return checked;
}

/**
 * Checks a client record an app is about to store by the rules {@link checkClientRecord} holds the store's records
 * to, and returns a frozen copy of the members the provider reads, or `invalid_client_record` at the first rule the
 * record breaks. The copy's own arrays and objects are frozen one by one rather than deeply, so neither the caller's
 * containers nor a key set the app wrote itself, which may keep state of its own, is ever frozen.
 */
export function checkClient(record: unknown, rules: ClientRecordRules): OidcResult<ClientRecord> {
  const checked = inspectClientRecord(record, undefined, rules);
  return checked instanceof RecordFailure
    ? fail({ code: "invalid_client_record", path: checked.path })
    : Object.freeze({ ok: true, value: copyClient(checked) });
}

/** A frozen copy of `value`'s own members, an array's entries or an object's; what they hold is shared, not frozen. */
const frozenCopy = <T extends object>(value: T): T =>
  Object.freeze((Array.isArray(value) ? [...value] : { ...value }) as T);

/**
 * A copy of the members the provider reads, each array and object of it a frozen copy. Keys are shared and left as
 * they are: a key from `@codenhub/jwt` is already frozen, and a key set the app wrote may need to change its state.
 */
function copyClient(client: CheckedClient): CheckedClient {
  return Object.freeze({
    clientId: client.clientId,
    redirectUris: frozenCopy(client.redirectUris),
    scopes: frozenCopy(client.scopes),
    grantTypes: frozenCopy(client.grantTypes),
    auth: copyAuth(client.auth),
    ...(client.postLogoutRedirectUris === undefined
      ? {}
      : { postLogoutRedirectUris: frozenCopy(client.postLogoutRedirectUris) }),
    ...(client.ttl === undefined ? {} : { ttl: frozenCopy(client.ttl) }),
    ...(client.idTokenSigningAlg === undefined ? {} : { idTokenSigningAlg: client.idTokenSigningAlg }),
    requirePkce: client.requirePkce,
    ...(client.backchannelLogout === undefined ? {} : { backchannelLogout: frozenCopy(client.backchannelLogout) }),
    ...(client.idTokenClaims === undefined ? {} : { idTokenClaims: client.idTokenClaims }),
    ...(client.resources === undefined ? {} : { resources: frozenCopy(client.resources) }),
  });
}

function copyAuth(auth: ClientAuthentication): ClientAuthentication {
  switch (auth.method) {
    case "none":
      return Object.freeze({ method: auth.method });
    case "client_secret_basic":
    case "client_secret_post":
      return Object.freeze({ method: auth.method, secretHashes: frozenCopy(auth.secretHashes) });
    case "client_secret_jwt":
      return Object.freeze({ method: auth.method, keys: frozenCopy(auth.keys) });
    case "private_key_jwt":
      return Object.freeze({ method: auth.method, keys: auth.keys });
  }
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

/** Checks the record's `auth`: a supported method, and the secrets or keys that method needs. */
function checkAuth(auth: unknown): RecordFailure | undefined {
  if (!isRecord(auth)) {
    return refuse(AUTH_METHOD_REQUIREMENT, "auth");
  }
  if (typeof auth.method !== "string" || !AUTH_METHODS.has(auth.method)) {
    return refuse(AUTH_METHOD_REQUIREMENT, "auth", "method");
  }
  switch (auth.method) {
    case "client_secret_basic":
    case "client_secret_post":
      return checkNonEmptyList(auth.secretHashes, isNonEmptyString, SECRET_HASHES_REQUIREMENT, "auth", "secretHashes");
    case "client_secret_jwt":
      return checkNonEmptyList(auth.keys, isSecretKey, SECRET_KEYS_REQUIREMENT, "auth", "keys");
    case "private_key_jwt":
      return isRecord(auth.keys) && typeof auth.keys.select === "function"
        ? undefined
        : refuse("must carry an auth.keys key set for private_key_jwt", "auth", "keys");
    default:
      return undefined;
  }
}

/**
 * Checks a client's back-channel logout registration. Its URI is called by the app's server, so it must be `https`
 * (scope.md decision 7), or `http` on a loopback host with `allowInsecureLoopback` (decision 111), unlike a redirect
 * URI, which a browser follows and a native app may register by custom scheme.
 */
function checkBackchannelLogout(backchannelLogout: unknown, allowInsecureLoopback: boolean): RecordFailure | undefined {
  if (backchannelLogout === undefined) {
    return undefined;
  }
  if (!isRecord(backchannelLogout) || Array.isArray(backchannelLogout)) {
    return refuse(BACKCHANNEL_LOGOUT_REQUIREMENT, "backchannelLogout");
  }
  if (!isSecureUrl(backchannelLogout.uri, allowInsecureLoopback)) {
    return refuse(BACKCHANNEL_LOGOUT_REQUIREMENT, "backchannelLogout", "uri");
  }
  if (backchannelLogout.sessionRequired !== undefined && typeof backchannelLogout.sessionRequired !== "boolean") {
    return refuse(BACKCHANNEL_LOGOUT_REQUIREMENT, "backchannelLogout", "sessionRequired");
  }
  return checkUnknownMember(backchannelLogout, BACKCHANNEL_LOGOUT_MEMBERS, "backchannelLogout");
}

/** Refuses `value`, an object this package defines inside a record, when it has a member the provider does not read. */
function checkUnknownMember(
  value: object,
  known: Readonly<Record<string, true>>,
  path: string,
): RecordFailure | undefined {
  const name = findUnknownMember(value, known);
  return name === undefined
    ? undefined
    : refuse(`must not have ${path}.${name}, which the provider does not read`, path, name);
}

/**
 * Checks a client's own lifetimes, each held to the bounds of the provider's option of the same name. Only
 * `undefined` leaves a lifetime to the provider, so an explicit `null` is refused like any other non-integer.
 */
function checkTtl(ttl: unknown): RecordFailure | undefined {
  if (ttl === undefined) {
    return undefined;
  }
  if (!isRecord(ttl) || Array.isArray(ttl)) {
    return refuse("must give ttl, when present, as an object", "ttl");
  }
  const unknown = checkUnknownMember(ttl, TTL_MEMBERS, "ttl");
  if (unknown !== undefined) {
    return unknown;
  }
  const name = CLIENT_TTL_NAMES.find((member) => ttl[member] !== undefined && !isTtlInRange(member, ttl[member]));
  return name === undefined
    ? undefined
    : refuse(`must give ttl.${name}, when present, as ${describeTtlRange(name)}`, "ttl", name);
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
function readGrantTypes(grantTypes: unknown): readonly GrantType[] | RecordFailure {
  if (grantTypes === undefined) {
    return DEFAULT_GRANT_TYPES;
  }
  if (!Array.isArray(grantTypes) || grantTypes.length === 0) {
    return refuse(GRANT_TYPES_REQUIREMENT, "grantTypes");
  }
  const entries = Array.from(grantTypes as unknown[]);
  const unknown = entries.findIndex((grantType) => !GRANT_TYPES.has(grantType));
  if (unknown !== -1) {
    return refuse(GRANT_TYPES_REQUIREMENT, "grantTypes", unknown);
  }
  const repeat = entries.findIndex((grantType, index) => entries.indexOf(grantType) !== index);
  return repeat === -1 ? (entries as GrantType[]) : refuse(GRANT_TYPES_REQUIREMENT, "grantTypes", repeat);
}
