import type { AccessTokenRecord, CodeRecord, Consumption, InteractionRecord, RefreshTokenRecord } from "./types";

/** The keys of `TRecord` that may be left out. */
type OptionalKeys<TRecord> = { [K in keyof TRecord]-?: object extends Pick<TRecord, K> ? K : never }[keyof TRecord];

/** Each optional field of `TRecord`, named once: a `Record`, so a new optional field fails to compile here. */
type OptionalFields<TRecord> = Readonly<Record<OptionalKeys<TRecord>, true>>;

/*
 * The optional fields of each record the provider reads back from the store. A SQL adapter that maps a column to a
 * field returns `NULL` for a value that was never set, so the provider reads `null` in one of these as absent, and
 * never puts a `null` claim in a token or a `null` parameter in a redirect. A required field is left alone: reading
 * a `null` `expiresAt` as absent would make an expiry check pass.
 */
const INTERACTION_OPTIONAL: OptionalFields<InteractionRecord> = {
  state: true,
  nonce: true,
  codeChallenge: true,
  maxAge: true,
  loginHint: true,
  uiLocales: true,
  acrValues: true,
  claimsLocales: true,
  display: true,
  resources: true,
  responseMode: true,
  extensions: true,
};

const CODE_OPTIONAL: OptionalFields<CodeRecord> = {
  codeChallenge: true,
  nonce: true,
  amr: true,
  acr: true,
  sessionId: true,
  resources: true,
};

const ACCESS_TOKEN_OPTIONAL: OptionalFields<AccessTokenRecord> = {
  grantType: true,
  authTime: true,
  amr: true,
  acr: true,
  sessionId: true,
  audience: true,
};

const REFRESH_TOKEN_OPTIONAL: OptionalFields<RefreshTokenRecord> = {
  amr: true,
  acr: true,
  sessionId: true,
  resources: true,
  issuedAt: true,
};

/** The optional fields of each record the store keeps, for the conformance cases. */
export const OPTIONAL_FIELDS = /* @__PURE__ */ Object.freeze({
  interaction: /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(INTERACTION_OPTIONAL)),
  code: /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(CODE_OPTIONAL)),
  accessToken: /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(ACCESS_TOKEN_OPTIONAL)),
  refreshToken: /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(REFRESH_TOKEN_OPTIONAL)),
});

/** What a field of a store record holds: a string, a finite number, an array of strings, or an object of strings. */
type FieldKind = "string" | "number" | "strings" | "parameters";

/** The kind of every field of `TRecord`: a `Record`, so a new field fails to compile until it is given a kind. */
type FieldKinds<TRecord> = Readonly<Record<keyof TRecord, FieldKind>>;

const INTERACTION_FIELDS: FieldKinds<InteractionRecord> = {
  clientId: "string",
  redirectUri: "string",
  scopes: "strings",
  state: "string",
  nonce: "string",
  codeChallenge: "string",
  prompt: "strings",
  maxAge: "number",
  loginHint: "string",
  uiLocales: "strings",
  acrValues: "strings",
  claimsLocales: "strings",
  display: "string",
  resources: "strings",
  responseMode: "string",
  extensions: "parameters",
  createdAt: "number",
  expiresAt: "number",
};

const CODE_FIELDS: FieldKinds<CodeRecord> = {
  grantId: "string",
  clientId: "string",
  redirectUri: "string",
  codeChallenge: "string",
  nonce: "string",
  scopes: "strings",
  subject: "string",
  authTime: "number",
  amr: "strings",
  acr: "string",
  sessionId: "string",
  resources: "strings",
  expiresAt: "number",
};

const ACCESS_TOKEN_FIELDS: FieldKinds<AccessTokenRecord> = {
  grantId: "string",
  clientId: "string",
  subject: "string",
  scopes: "strings",
  grantType: "string",
  authTime: "number",
  amr: "strings",
  acr: "string",
  sessionId: "string",
  audience: "strings",
  expiresAt: "number",
};

const REFRESH_TOKEN_FIELDS: FieldKinds<RefreshTokenRecord> = {
  grantId: "string",
  clientId: "string",
  subject: "string",
  scopes: "strings",
  authTime: "number",
  amr: "strings",
  acr: "string",
  sessionId: "string",
  resources: "strings",
  issuedAt: "number",
  expiresAt: "number",
};

const isString = (value: unknown): value is string => typeof value === "string";

const KIND_CHECKS: Readonly<Record<FieldKind, (value: unknown) => boolean>> = {
  string: isString,
  number: (value) => typeof value === "number" && Number.isFinite(value),
  // `Array.from` reads a hole as `undefined`, so a sparse list is refused rather than skipped.
  strings: (value) => Array.isArray(value) && Array.from(value as unknown[]).every(isString),
  parameters: (value) =>
    typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isString),
};

const KIND_NAMES: Readonly<Record<FieldKind, string>> = {
  string: "a string",
  number: "a finite number",
  strings: "an array of strings",
  parameters: "an object of strings",
};

/**
 * Throws `TypeError` when a field of `record` does not hold its kind, or a required one is missing, so a store that
 * returns a timestamp as text or a list as one string fails loudly instead of passing an expiry or a scope check: an
 * `expiresAt` that is not a number never compares as past, and a string's `includes` matches a substring. Members
 * the record type does not list are the store's own and are left alone. The message names the field, never its
 * value.
 */
function readRecord<TRecord extends object>(
  found: TRecord,
  kinds: FieldKinds<TRecord>,
  optional: OptionalFields<TRecord>,
  source: string,
): TRecord {
  if (typeof found !== "object" || found === null) {
    throw new TypeError(`OidcStore.${source}: a record that is not an object`);
  }
  const record = withoutNulls(found, optional);
  for (const [name, kind] of Object.entries(kinds) as [string, FieldKind][]) {
    const value: unknown = (record as Record<string, unknown>)[name];
    if (value === undefined && Object.hasOwn(optional, name)) {
      continue;
    }
    if (!KIND_CHECKS[kind](value)) {
      throw new TypeError(`OidcStore.${source}: a record whose ${name} is not ${KIND_NAMES[kind]}`);
    }
  }
  return record;
}

/** A shallow copy of `record` without each `optional` field whose value is `null`; the record itself when none is. */
function withoutNulls<TRecord extends object>(record: TRecord, optional: OptionalFields<TRecord>): TRecord {
  const isNullOptional = ([name, value]: [string, unknown]): boolean => value === null && Object.hasOwn(optional, name);
  const entries = Object.entries(record);
  return entries.some(isNullOptional)
    ? (Object.fromEntries(entries.filter((entry) => !isNullOptional(entry))) as TRecord)
    : record;
}

/**
 * Reads an interaction record from the store, with every optional field that is `null` dropped.
 *
 * @param record - What `consumeInteraction` returned.
 * @returns The record, without `null` optional fields, or `undefined` as given.
 * @throws {TypeError} When a field does not hold the type the record names.
 */
export const readInteractionRecord = (record: InteractionRecord | undefined): InteractionRecord | undefined =>
  record === undefined ? undefined : readRecord(record, INTERACTION_FIELDS, INTERACTION_OPTIONAL, "consumeInteraction");

/**
 * Reads a code record from the store, with every optional field that is `null` dropped.
 *
 * @param record - The record of a `consumed` code.
 * @returns The record, without `null` optional fields.
 * @throws {TypeError} When a field does not hold the type the record names.
 */
export const readCodeRecord = (record: CodeRecord): CodeRecord =>
  readRecord(record, CODE_FIELDS, CODE_OPTIONAL, "consumeCode");

/**
 * Reads an access token record from the store, with every optional field that is `null` dropped.
 *
 * @param record - What `findAccessToken` returned.
 * @returns The record, without `null` optional fields.
 * @throws {TypeError} When a field does not hold the type the record names.
 */
export const readAccessTokenRecord = (record: AccessTokenRecord): AccessTokenRecord =>
  readRecord(record, ACCESS_TOKEN_FIELDS, ACCESS_TOKEN_OPTIONAL, "findAccessToken");

/**
 * Reads a refresh token record from the store, with every optional field that is `null` dropped.
 *
 * @param record - The record of a `consumed` refresh token.
 * @returns The record, without `null` optional fields.
 * @throws {TypeError} When a field does not hold the type the record names.
 */
export const readRefreshTokenRecord = (record: RefreshTokenRecord): RefreshTokenRecord =>
  readRecord(record, REFRESH_TOKEN_FIELDS, REFRESH_TOKEN_OPTIONAL, "consumeRefreshToken");

/**
 * Reads the answer of `consumeCode` or `consumeRefreshToken`: a `consumed` answer's record through `read`, and a
 * `replayed` answer's `grantId`, which must be a non-empty string. A replay revokes the grant it names, so a store
 * that answered without one, such as an adapter reading a misnamed column, would refuse the replay and leave the
 * tokens it issued working, without a word.
 */
function readConsumption<TRecord>(
  consumption: Consumption<TRecord> | undefined,
  read: (record: TRecord) => TRecord,
  source: string,
): Consumption<TRecord> | undefined {
  if (consumption === undefined) {
    return undefined;
  }
  if (typeof consumption !== "object" || consumption === null) {
    throw new TypeError(`OidcStore.${source}: an answer that is not an object`);
  }
  if (consumption.status === "consumed") {
    return { status: "consumed", record: read(consumption.record) };
  }
  if (consumption.status === "replayed") {
    if (typeof consumption.grantId !== "string" || consumption.grantId === "") {
      throw new TypeError(`OidcStore.${source}: a replayed answer whose grantId is not a non-empty string`);
    }
    return consumption;
  }
  throw new TypeError(`OidcStore.${source}: an answer whose status is neither consumed nor replayed`);
}

/**
 * Reads what `consumeCode` returned, with the record of a `consumed` code read as {@link readCodeRecord} does.
 *
 * @param consumption - What `consumeCode` returned.
 * @returns The answer, or `undefined` as given.
 * @throws {TypeError} When the answer, its status, a replay's `grantId` or a field of the record is malformed.
 */
export const readCodeConsumption = (
  consumption: Consumption<CodeRecord> | undefined,
): Consumption<CodeRecord> | undefined => readConsumption(consumption, readCodeRecord, "consumeCode");

/**
 * Reads what `consumeRefreshToken` returned, with the record of a `consumed` token read as
 * {@link readRefreshTokenRecord} does.
 *
 * @param consumption - What `consumeRefreshToken` returned.
 * @returns The answer, or `undefined` as given.
 * @throws {TypeError} When the answer, its status, a replay's `grantId` or a field of the record is malformed.
 */
export const readRefreshTokenConsumption = (
  consumption: Consumption<RefreshTokenRecord> | undefined,
): Consumption<RefreshTokenRecord> | undefined =>
  readConsumption(consumption, readRefreshTokenRecord, "consumeRefreshToken");
