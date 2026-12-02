import { digestKey, randomToken } from "../shared/encoding";
import { isCodeChallenge } from "../shared/pkce";
import { fail, failWith, ok } from "../shared/result";
import type {
  OAuthErrorCode,
  OidcErr,
  OidcIssue,
  OidcIssueCode,
  OidcPathSegment,
  OidcResult,
  Prompt,
} from "../shared/types";
import {
  areResourcesOfClient,
  type CheckedClient,
  findClientRecord,
  isScopeOfClient,
  lifetimesOf,
  resourcesOfClient,
} from "./client-record";
import { readFrontChannelParameters } from "./front-channel";
import { verifyIdTokenHint } from "./id-token-hint";
import { findUnknownMember, type ResolvedOptions, SESSION_ID, SUBJECT } from "./options";
import { readInteractionRecord } from "./records";
import { formPostResponse, redirectResponse } from "./responses";
import type {
  AuthorizationDenial,
  AuthorizationFailure,
  AuthorizationGrant,
  AuthorizationInteraction,
  ClientRecord,
  CodeRecord,
  Display,
  IdTokenHintClaims,
  InteractionRecord,
  ResponseMode,
} from "./types";

type ParameterMap = ReadonlyMap<string, string>;

/** The request's parameters, and its `resource` values (RFC 8707 §2), the one parameter that may repeat. */
interface RequestParameters {
  readonly parameters: ParameterMap;
  readonly resources: readonly string[] | undefined;
}

/** A failure answered by a redirect to the client's verified redirect URI. */
type Failure = OidcErr<AuthorizationFailure>;

/** A check that either passes with a value or fails with the response to send. */
type Checked<T> = { readonly ok: true; readonly value: T } | Failure;

/** Where a response goes, how it gets there, and what it carries besides the response parameters. */
interface RedirectTarget {
  readonly uri: string;
  readonly mode: ResponseMode;
  readonly state: string | undefined;
  readonly issuer: string;
}

/** A request that passed every check, ready to be saved as an interaction. */
interface ValidatedRequest {
  readonly clientId: string;
  readonly target: RedirectTarget;
  readonly scopes: readonly string[];
  readonly codeChallenge: string | undefined;
  readonly prompt: readonly Prompt[];
  readonly maxAge: number | undefined;
  readonly nonce: string | undefined;
  readonly loginHint: string | undefined;
  readonly uiLocales: readonly string[] | undefined;
  readonly acrValues: readonly string[] | undefined;
  readonly claimsLocales: readonly string[] | undefined;
  readonly display: Display | undefined;
  readonly resources: readonly string[] | undefined;
  readonly extensions: Readonly<Record<string, string>> | undefined;
}

/** What the checks after client verification read from. */
interface RequestContext {
  readonly options: ResolvedOptions;
  readonly client: CheckedClient;
  readonly parameters: ParameterMap;
  readonly resources: readonly string[] | undefined;
  readonly target: RedirectTarget;
}

const MAX_AGE_PATTERN = /^\d{1,9}$/;
/** Every member of {@link AuthorizationGrant}; the type keeps the list complete. */
const GRANT_MEMBERS: Readonly<Record<keyof AuthorizationGrant, true>> = {
  subject: true,
  authTime: true,
  scopes: true,
  amr: true,
  acr: true,
  sessionId: true,
};
/** The response modes this provider answers with: the query (RFC 6749 §4.1.2) and OAuth 2.0 Form Post Response Mode. */
const RESPONSE_MODES: readonly ResponseMode[] = ["query", "form_post"];
/**
 * The parameters the provider reads, refuses, or ignores as defined by OAuth or OpenID Connect. Any other parameter
 * is an extension, which the provider passes to the app without acting on it.
 */
const RECOGNIZED_PARAMETERS: ReadonlySet<string> = new Set([
  "client_id",
  "redirect_uri",
  "response_type",
  "response_mode",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
  "prompt",
  "max_age",
  "login_hint",
  "ui_locales",
  "acr_values",
  "claims_locales",
  "display",
  "id_token_hint",
  "resource",
  "request",
  "request_uri",
  "registration",
  "claims",
]);
/** The `display` values of OpenID Connect Core §3.1.2.1. */
const DISPLAYS: readonly Display[] = ["page", "popup", "touch", "wap"];
/** The OAuth codes a validation failure redirects with, which are also its issue codes. */
type RedirectErrorCode = Extract<OAuthErrorCode, OidcIssueCode>;

const DENIAL_ERRORS = new Set<unknown>([
  "access_denied",
  "login_required",
  "consent_required",
  "interaction_required",
  "account_selection_required",
  "temporarily_unavailable",
  "server_error",
  "unmet_authentication_requirements",
]);

/** Parameters this provider refuses because it does not implement the mechanism they carry (OpenID Connect Core §6, §7). */
const UNSUPPORTED_PARAMETERS: readonly (readonly [string, RedirectErrorCode])[] = [
  ["request", "request_not_supported"],
  ["request_uri", "request_uri_not_supported"],
  ["registration", "registration_not_supported"],
];

/**
 * Validates an authorization request and saves it as an interaction for the app's login and consent pages.
 *
 * @remarks
 * A failure whose `redirect` is `null` could not verify the client or its redirect URI, so the app renders
 * its own error page. Every other failure is answered with a redirect to that verified URI.
 */
export async function beginAuthorization(
  options: ResolvedOptions,
  request: Request,
): Promise<OidcResult<AuthorizationInteraction, AuthorizationFailure>> {
  const read = await readParameters(request);
  if (!read.ok) {
    return read;
  }
  const { parameters, resources } = read.value;
  const client = await lookupClient(options, parameters);
  if (!client.ok) {
    return client;
  }
  const redirectUri = checkRedirectUri(client.value, parameters);
  if (!redirectUri.ok) {
    return redirectUri;
  }
  // Read before any check, so every failure that redirects honors the mode. A mode the provider does not offer is
  // answered in the query, the default, with the failure `findResponseModeFailure` reports.
  const target: RedirectTarget = {
    uri: redirectUri.value,
    mode: parameters.get("response_mode") === "form_post" ? "form_post" : "query",
    state: parameters.get("state"),
    issuer: options.issuer,
  };
  const checked = checkRequest({
    options,
    client: client.value,
    parameters,
    resources,
    target,
  });
  if (!checked.ok) {
    return checked;
  }
  const hint = await readIdTokenHint(options, client.value.clientId, parameters, target);
  if (!hint.ok) {
    return hint;
  }
  return saveInteraction(options, checked.value, hint.value);
}

/**
 * The user and session an `id_token_hint` names (OpenID Connect Core §3.1.2.1), for the app to compare with its own
 * session. A hint that does not verify as this provider's ID token is ignored, as one that names a key since rotated
 * out would be. One issued to another client fails with `invalid_request`: it is that client's, not this one's.
 */
async function readIdTokenHint(
  options: ResolvedOptions,
  clientId: string,
  parameters: ParameterMap,
  target: RedirectTarget,
): Promise<Checked<IdTokenHintClaims | undefined>> {
  const hint = await verifyIdTokenHint(options, parameters.get("id_token_hint"));
  if (hint === undefined) {
    return { ok: true, value: undefined };
  }
  if (!hint.audiences.includes(clientId)) {
    return redirectFailure(target, "invalid_request", ["id_token_hint"]);
  }
  return {
    ok: true,
    value: Object.freeze({
      subject: hint.subject,
      ...optionalMember("sessionId", hint.sessionId),
    }),
  };
}

/**
 * Finishes an interaction by issuing a code, or by sending the denial, as a redirect to the client.
 *
 * @remarks
 * Throws `TypeError` only for an `outcome` the app built wrongly. The interaction is consumed before the
 * grant is checked, so such a call also ends the interaction.
 */
export async function completeAuthorization(
  options: ResolvedOptions,
  interactionId: unknown,
  outcome: AuthorizationGrant | AuthorizationDenial,
): Promise<OidcResult<Response>> {
  assertOutcomeShape(outcome);
  const interaction = await consumeLiveInteraction(options, interactionId);
  if (!interaction.ok) {
    return interaction;
  }
  if (!("error" in outcome)) {
    assertGrantFits(interaction.value, outcome, options.now());
  }
  // Read again, since an admin may have edited the client while the user signed in: the redirect, a denial's
  // included, goes only to a URI the record lists now (invariant 3), and the code grants only what it lists now.
  const client = await currentClient(options, interaction.value);
  if (client === undefined) {
    // Nobody is left to send the result to, so the app renders its own page.
    return fail({ code: "interaction_not_found" });
  }
  const target = targetOf(options, interaction.value);
  if ("error" in outcome) {
    return ok(respond(target, { error: outcome.error }));
  }
  // The code's lifetime may be the client's own.
  const { code: codeTtl } = lifetimesOf(options.ttl, client);
  const code = await issueCode(options, interaction.value, outcome, client, codeTtl);
  return ok(respond(target, { code }));
}

/**
 * The record of the interaction's client, when it still exists, may still use the code flow, and still lists the
 * interaction's redirect URI; `undefined` otherwise.
 */
async function currentClient(
  options: ResolvedOptions,
  interaction: InteractionRecord,
): Promise<CheckedClient | undefined> {
  const client = await findClientRecord(options.store, interaction.clientId, options);
  return client !== undefined &&
    client.grantTypes.includes("authorization_code") &&
    client.redirectUris.includes(interaction.redirectUri)
    ? client
    : undefined;
}

/** Builds an issue, adding `path` only when one is given so an absent member stays absent. */
const issueOf = (code: OidcIssue["code"], path?: readonly OidcPathSegment[]): OidcIssue =>
  path === undefined ? { code } : { code, path };

/** Keeps an optional member absent, rather than `undefined`, when its value is absent. */
const optionalMember = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && Array.from(value).every((item) => typeof item === "string");

/** A list of method or class names, such as `amr`: each entry must name something, so `""` is refused. */
const isNameArray = (value: unknown): value is string[] =>
  Array.isArray(value) && Array.from(value).every((item) => typeof item === "string" && item !== "");

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/** The response for a request the app must render itself, because nothing it names can be trusted. */
function renderError(issue: OidcIssue): Failure {
  return failWith<AuthorizationFailure>({ issues: [issue], redirect: null });
}

/** The redirect for a request that failed after the client and redirect URI were verified. */
function redirectFailure(target: RedirectTarget, code: RedirectErrorCode, path?: readonly OidcPathSegment[]): Failure {
  return failWith<AuthorizationFailure>({
    issues: [issueOf(code, path)],
    redirect: respond(target, { error: code }),
  });
}

/**
 * The response that sends `parameters` to the verified URI, with the state the client sent and this issuer
 * (RFC 9207): a redirect with them in the query, or under `form_post` a page that posts them.
 */
function respond(target: RedirectTarget, parameters: Readonly<Record<string, string>>): Response {
  const sent = { ...parameters, state: target.state, iss: target.issuer };
  return target.mode === "form_post" ? formPostResponse(target.uri, sent) : redirectResponse(target.uri, sent);
}

function targetOf(options: ResolvedOptions, interaction: InteractionRecord): RedirectTarget {
  return {
    uri: interaction.redirectUri,
    mode: interaction.responseMode === "form_post" ? "form_post" : "query",
    state: interaction.state,
    issuer: options.issuer,
  };
}

/**
 * Reads the parameters from the query for GET or from the form body for POST, refusing anything else. Only
 * `resource` may repeat (RFC 8707 §2); every other repeated name is refused.
 */
async function readParameters(request: Request): Promise<Checked<RequestParameters>> {
  const read = await readFrontChannelParameters(request, "beginAuthorization", ["resource"]);
  if (!read.ok) {
    return renderError(
      read.reason === undefined
        ? issueOf("invalid_request")
        : { code: "invalid_request", params: { reason: read.reason } },
    );
  }
  return {
    ok: true,
    value: {
      parameters: read.parameters,
      resources: read.lists.get("resource"),
    },
  };
}

/**
 * Finds the client the request names, and checks its record.
 *
 * Results are returned as plain objects rather than through `ok`, because `ok` deep-freezes its value and
 * that would freeze the app's own client record.
 */
async function lookupClient(options: ResolvedOptions, parameters: ParameterMap): Promise<Checked<CheckedClient>> {
  const clientId = parameters.get("client_id");
  if (clientId === undefined) {
    return renderError(issueOf("invalid_request", ["client_id"]));
  }
  const client = await findClientRecord(options.store, clientId, options);
  if (client === undefined) {
    return renderError(issueOf("unknown_client"));
  }
  return { ok: true, value: client };
}

/** The redirect URI must match a registered one byte for byte: normalizing it would let a near miss through. */
function checkRedirectUri(client: ClientRecord, parameters: ParameterMap): Checked<string> {
  const redirectUri = parameters.get("redirect_uri");
  if (redirectUri === undefined || !client.redirectUris.includes(redirectUri)) {
    return renderError(issueOf("invalid_redirect_uri"));
  }
  return { ok: true, value: redirectUri };
}

/** Runs the request checks in the order the spec gives, so the first failure found is the one reported. */
function checkRequest(context: RequestContext): Checked<ValidatedRequest> {
  const failure =
    findUnauthorizedClient(context) ??
    findUnsupportedParameter(context) ??
    findResponseTypeFailure(context) ??
    findResponseModeFailure(context);
  if (failure !== undefined) {
    return failure;
  }
  const scopes = readScopes(context);
  if (!scopes.ok) {
    return scopes;
  }
  const resourceFailure = findResourceFailure(context);
  if (resourceFailure !== undefined) {
    return resourceFailure;
  }
  const codeChallenge = readCodeChallenge(context);
  if (!codeChallenge.ok) {
    return codeChallenge;
  }
  const prompt = readPrompt(context);
  if (!prompt.ok) {
    return prompt;
  }
  const maxAge = readMaxAge(context);
  if (!maxAge.ok) {
    return maxAge;
  }
  const { parameters } = context;
  return {
    ok: true,
    value: {
      clientId: context.client.clientId,
      target: context.target,
      scopes: scopes.value,
      codeChallenge: codeChallenge.value,
      prompt: prompt.value,
      maxAge: maxAge.value,
      nonce: parameters.get("nonce"),
      loginHint: parameters.get("login_hint"),
      uiLocales: readList(parameters, "ui_locales"),
      acrValues: readList(parameters, "acr_values"),
      claimsLocales: readList(parameters, "claims_locales"),
      display: readDisplay(parameters),
      resources: context.resources,
      extensions: readExtensions(parameters),
    },
  };
}

/**
 * The parameters the provider does not recognize, such as `screen_hint`, for the app to act on as it chooses; absent
 * when there are none. The front-channel limits already bound their number and length. Built with `fromEntries`, so
 * a parameter named `__proto__` is an own member rather than a prototype.
 */
function readExtensions(parameters: ParameterMap): Readonly<Record<string, string>> | undefined {
  const entries = [...parameters].filter(([name]) => !RECOGNIZED_PARAMETERS.has(name));
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** A client registered only for `client_credentials` signs no users in. */
function findUnauthorizedClient({ client, target }: RequestContext): Failure | undefined {
  return client.grantTypes.includes("authorization_code") ? undefined : redirectFailure(target, "unauthorized_client");
}

function findUnsupportedParameter({ parameters, target }: RequestContext): Failure | undefined {
  const unsupported = UNSUPPORTED_PARAMETERS.find(([name]) => parameters.has(name));
  return unsupported === undefined ? undefined : redirectFailure(target, unsupported[1]);
}

function findResponseTypeFailure({ parameters, target }: RequestContext): Failure | undefined {
  const responseType = parameters.get("response_type");
  if (responseType === undefined) {
    return redirectFailure(target, "invalid_request", ["response_type"]);
  }
  // Only the code flow is offered: implicit and hybrid flows would send tokens through the browser.
  return responseType === "code" ? undefined : redirectFailure(target, "unsupported_response_type");
}

function findResponseModeFailure({ parameters, target }: RequestContext): Failure | undefined {
  // The fragment mode and JARM are not offered: the code flow never needs the fragment, and JARM signs the response.
  const responseMode = parameters.get("response_mode");
  return responseMode === undefined || (RESPONSE_MODES as readonly string[]).includes(responseMode)
    ? undefined
    : redirectFailure(target, "invalid_request", ["response_mode"]);
}

/**
 * Scopes split on single spaces, each one the client's record allows, with `openid` required. A scope the provider's
 * `scopes` option does not define is accepted when the record lists it, and releases no claims.
 */
function readScopes({ client, parameters, target }: RequestContext): Checked<readonly string[]> {
  const requested = parameters.get("scope")?.split(" ") ?? [];
  if (!requested.includes("openid") || !requested.every((scope) => isScopeOfClient(client, scope))) {
    return redirectFailure(target, "invalid_scope");
  }
  return { ok: true, value: [...new Set(requested)] };
}

/**
 * Every `resource` must be one of the client's `resources`, compared byte for byte (RFC 8707 §2). A value that is
 * not a URI, or has a fragment, can never be in a list the provider checked, so it fails the same way.
 */
function findResourceFailure({ client, resources, target }: RequestContext): Failure | undefined {
  return resources === undefined || areResourcesOfClient(client, resources)
    ? undefined
    : redirectFailure(target, "invalid_target");
}

/**
 * The PKCE challenge, which must be S256. `plain` is refused because RFC 7636 makes it the default when the
 * method is missing, and an attacker who can read the challenge could then replay it.
 *
 * A challenge that is sent is checked for every client. One that is absent is accepted only from a client with
 * `requirePkce: false`, which must then send a `nonce`: without PKCE, the ID token's `nonce` is what ties the
 * response to the request (OAuth 2.1 §7.5.1.1, RFC 9700 §2.1.1). A method alone is still a malformed request.
 */
function readCodeChallenge({ client, parameters, target }: RequestContext): Checked<string | undefined> {
  const challenge = parameters.get("code_challenge");
  if (challenge === undefined) {
    if (client.requirePkce) {
      return redirectFailure(target, "invalid_request", ["code_challenge"]);
    }
    if (parameters.has("code_challenge_method")) {
      return redirectFailure(target, "invalid_request", ["code_challenge"]);
    }
    return (parameters.get("nonce") ?? "") === ""
      ? redirectFailure(target, "invalid_request", ["nonce"])
      : { ok: true, value: undefined };
  }
  if (!isCodeChallenge(challenge)) {
    return redirectFailure(target, "invalid_request", ["code_challenge"]);
  }
  if (parameters.get("code_challenge_method") !== "S256") {
    return redirectFailure(target, "invalid_request", ["code_challenge_method"]);
  }
  return { ok: true, value: challenge };
}

/**
 * Prompt values split on single spaces; `none` must stand alone, since it forbids any interaction. A value discovery
 * does not advertise is refused with `invalid_request`, as Initiating User Registration via OpenID Connect 1.0 §4.1
 * asks, whether the provider never knew it or the `metadata` option narrowed it away.
 */
function readPrompt({ options, parameters, target }: RequestContext): Checked<readonly Prompt[]> {
  const requested = parameters.get("prompt");
  if (requested === undefined) {
    return { ok: true, value: [] };
  }
  const values = [...new Set(requested.split(" "))];
  const advertised: readonly string[] = options.advertised.prompts;
  const prompts = values.filter((value): value is Prompt => advertised.includes(value));
  if (prompts.length !== values.length || (prompts.includes("none") && prompts.length > 1)) {
    return redirectFailure(target, "invalid_request", ["prompt"]);
  }
  return { ok: true, value: prompts };
}

function readMaxAge({ parameters, target }: RequestContext): Checked<number | undefined> {
  const requested = parameters.get("max_age");
  if (requested === undefined) {
    return { ok: true, value: undefined };
  }
  // Digits only: a sign, a decimal point, or whitespace would make `Number` accept what the spec does not.
  if (!MAX_AGE_PATTERN.test(requested)) {
    return redirectFailure(target, "invalid_request", ["max_age"]);
  }
  return { ok: true, value: Number(requested) };
}

/**
 * A space-separated list the request gives as a hint, such as `ui_locales`, `claims_locales` or `acr_values`: empty
 * entries from repeated or trailing spaces are dropped, order is kept, and no entries means absent.
 */
function readList(parameters: ParameterMap, name: string): readonly string[] | undefined {
  const requested = parameters.get(name);
  if (requested === undefined) {
    return undefined;
  }
  const entries = requested.split(" ").filter((entry) => entry !== "");
  return entries.length === 0 ? undefined : entries;
}

/**
 * `display` is a hint for how the app shows its pages, and the provider may ignore a value it does not know
 * (OpenID Connect Core §3.1.2.1), so an unknown one is absent rather than a failure.
 */
function readDisplay(parameters: ParameterMap): Display | undefined {
  const requested = parameters.get("display");
  return DISPLAYS.find((display) => display === requested);
}

/** Saves the validated request under the digest of a new interaction id, and returns the id to the app. */
async function saveInteraction(
  options: ResolvedOptions,
  request: ValidatedRequest,
  idTokenHint: IdTokenHintClaims | undefined,
): Promise<OidcResult<AuthorizationInteraction, AuthorizationFailure>> {
  const createdAt = options.now();
  const record: InteractionRecord = {
    clientId: request.clientId,
    redirectUri: request.target.uri,
    scopes: request.scopes,
    prompt: request.prompt,
    createdAt,
    expiresAt: createdAt + options.ttl.interaction,
    ...optionalMember("codeChallenge", request.codeChallenge),
    ...optionalMember("state", request.target.state),
    ...optionalMember("nonce", request.nonce),
    ...optionalMember("maxAge", request.maxAge),
    ...optionalMember("loginHint", request.loginHint),
    ...optionalMember("uiLocales", request.uiLocales),
    ...optionalMember("acrValues", request.acrValues),
    ...optionalMember("claimsLocales", request.claimsLocales),
    ...optionalMember("display", request.display),
    ...optionalMember("resources", request.resources),
    // Absent means the query, so a record saved before the field existed answers as it did.
    ...optionalMember("responseMode", request.target.mode === "form_post" ? request.target.mode : undefined),
    ...optionalMember("extensions", request.extensions),
  };
  // The id is a bearer secret for the app's session, so the store only ever sees its digest.
  const id = randomToken();
  await options.store.saveInteraction(await digestKey(id), record);
  return ok({
    id,
    clientId: request.clientId,
    redirectUri: request.target.uri,
    scopes: request.scopes,
    prompt: request.prompt,
    createdAt,
    ...optionalMember("maxAge", request.maxAge),
    ...optionalMember("loginHint", request.loginHint),
    ...optionalMember("uiLocales", request.uiLocales),
    ...optionalMember("acrValues", request.acrValues),
    ...optionalMember("claimsLocales", request.claimsLocales),
    ...optionalMember("display", request.display),
    ...optionalMember("resources", request.resources),
    ...optionalMember("idTokenHint", idTokenHint),
    ...optionalMember("extensions", request.extensions),
  });
}

/** Throws `TypeError` for an outcome of the wrong shape, naming the member and never its value. */
function assertOutcomeShape(outcome: unknown): asserts outcome is AuthorizationGrant | AuthorizationDenial {
  if (!isRecord(outcome)) {
    throw new TypeError("completeAuthorization: outcome must be an object");
  }
  if ("error" in outcome) {
    if (!DENIAL_ERRORS.has(outcome.error) || Object.keys(outcome).length !== 1) {
      throw new TypeError("completeAuthorization: outcome.error must be a denial with no other members");
    }
    return;
  }
  const unknown = findUnknownMember(outcome, GRANT_MEMBERS);
  if (unknown !== undefined) {
    throw new TypeError(`completeAuthorization: outcome.${unknown} is not a member of a grant`);
  }
  if (typeof outcome.subject !== "string" || !SUBJECT.test(outcome.subject)) {
    throw new TypeError("completeAuthorization: outcome.subject must be 1 to 255 characters of visible ASCII");
  }
  if (!isNonNegativeInteger(outcome.authTime)) {
    throw new TypeError("completeAuthorization: outcome.authTime must be a non-negative integer");
  }
  if (!isStringArray(outcome.scopes)) {
    throw new TypeError("completeAuthorization: outcome.scopes must be an array of strings");
  }
  if (outcome.amr !== undefined && (!isNameArray(outcome.amr) || outcome.amr.length === 0)) {
    throw new TypeError("completeAuthorization: outcome.amr must be a non-empty array of non-empty strings");
  }
  if (outcome.acr !== undefined && (typeof outcome.acr !== "string" || outcome.acr === "")) {
    throw new TypeError("completeAuthorization: outcome.acr must be a non-empty string");
  }
  if (
    outcome.sessionId !== undefined &&
    (typeof outcome.sessionId !== "string" || !SESSION_ID.test(outcome.sessionId))
  ) {
    throw new TypeError("completeAuthorization: outcome.sessionId must be a non-empty string of visible ASCII");
  }
}

/**
 * Atomically takes the interaction, or reports it missing: unknown, already completed, or expired.
 *
 * An empty or non-string id is answered the same way, so the caller learns nothing about which check failed.
 */
async function consumeLiveInteraction(
  options: ResolvedOptions,
  interactionId: unknown,
): Promise<OidcResult<InteractionRecord>> {
  if (typeof interactionId !== "string" || interactionId === "") {
    return fail({ code: "interaction_not_found" });
  }
  const record = readInteractionRecord(await options.store.consumeInteraction(await digestKey(interactionId)));
  if (record === undefined || record.expiresAt <= options.now()) {
    return fail({ code: "interaction_not_found" });
  }
  return { ok: true, value: record };
}

/** Throws `TypeError` when the app grants more than the request asked for, or authenticates too early. */
function assertGrantFits(interaction: InteractionRecord, grant: AuthorizationGrant, now: number): void {
  if (!grant.scopes.every((scope) => interaction.scopes.includes(scope))) {
    throw new TypeError("completeAuthorization: outcome.scopes must be a subset of the requested scopes");
  }
  if (!grant.scopes.includes("openid")) {
    throw new TypeError("completeAuthorization: outcome.scopes must include openid");
  }
  if (grant.authTime > now) {
    throw new TypeError("completeAuthorization: outcome.authTime must not be in the future");
  }
  // prompt=login means the user must authenticate again for this request, so an older login does not count.
  if (interaction.prompt.includes("login") && grant.authTime < interaction.createdAt) {
    throw new TypeError("completeAuthorization: outcome.authTime must not precede the request under prompt=login");
  }
  // max_age is the age of the login when the request arrived (OpenID Connect Core §3.1.2.1), so time spent on the
  // login and consent pages does not count against it. max_age=0 therefore asks for a login after the request.
  if (interaction.maxAge !== undefined && interaction.createdAt - grant.authTime > interaction.maxAge) {
    throw new TypeError("completeAuthorization: outcome.authTime must be within the requested max_age");
  }
}

/** Saves a single-use code for the grant, under its digest, and returns the code to send. */
async function issueCode(
  options: ResolvedOptions,
  interaction: InteractionRecord,
  grant: AuthorizationGrant,
  client: ClientRecord,
  ttl: number,
): Promise<string> {
  const code = randomToken();
  // Narrowed to the record as it is now. A client that uses the code flow lists `openid` (`checkClientRecord`), so
  // the narrowed scopes still include it.
  const scopes = [...new Set(grant.scopes)].filter((scope) => isScopeOfClient(client, scope));
  const record: CodeRecord = {
    grantId: randomToken(),
    clientId: interaction.clientId,
    redirectUri: interaction.redirectUri,
    ...optionalMember("codeChallenge", interaction.codeChallenge),
    ...optionalMember("nonce", interaction.nonce),
    scopes,
    subject: grant.subject,
    authTime: grant.authTime,
    ...optionalMember("amr", grant.amr),
    ...optionalMember("acr", grant.acr),
    ...optionalMember("sessionId", grant.sessionId),
    ...optionalMember("resources", resourcesOfClient(client, interaction.resources)),
    expiresAt: options.now() + ttl,
  };
  await options.store.saveCode(await digestKey(code), record);
  return code;
}
