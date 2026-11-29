import { digestKey } from "../shared/encoding";
import { findClientRecord } from "./client-record";
import type { ResolvedOptions } from "./options";
import { readAccessTokenRecord } from "./records";
import type { AccessTokenRecord } from "./types";

/**
 * The `Authorization` header a bearer token is read from: the `Bearer` scheme in any letter case, one or more spaces
 * (RFC 6750 §2.1: `"Bearer" 1*SP`), then a token of the RFC 6750 §2.1 character set. A `Bearer` header that is
 * anything else is malformed; a header of another scheme counts as no token.
 */
const BEARER_AUTHORIZATION = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

/** The authentication scheme of an `Authorization` header: its first word, compared without regard to case. */
const AUTHORIZATION_SCHEME = /^[^ ]*/;

/** Why a request's bearer token found no live access token. */
export type BearerFailure =
  | "access_token_missing"
  | "access_token_malformed"
  | "access_token_unknown"
  | "access_token_expired"
  | "access_token_client_unknown";

/** Outcome of {@link findBearerAccessToken}: the live record, or why there is none, with the record when one was found. */
export type BearerLookup =
  | { readonly ok: true; readonly record: AccessTokenRecord }
  | {
      readonly ok: false;
      readonly reason: BearerFailure;
      readonly clientId?: string;
      /** The token's grant and subject, from the store's record, when one was found. */
      readonly grant?: { readonly grantId: string; readonly subject: string };
    };

/**
 * Finds the live access token a request presents in its `Authorization` header, for every check of a
 * bearer token.
 *
 * @remarks
 * The token travels only in the `Authorization` header. A token in the body or query is not read, so a credential
 * never lands in a URL that a proxy or log would keep. It is looked up by digest in the access-token table only: an
 * ID token or refresh token presented here is never found, which is what stops one kind of token from being used as
 * another. A token whose client the store no longer finds is refused too, so removing a client cuts off every token
 * it holds at once, without waiting for them to expire.
 *
 * @param options - The resolved provider options.
 * @param request - The request carrying the token.
 * @returns The record, without `null` optional fields, or why there is none. `clientId` and `grant` come with
 * `access_token_expired` and `access_token_client_unknown`, from the store's record. Rejects only when the store does, or with a `TypeError`
 * when it returns a malformed access token or client record.
 */
export async function findBearerAccessToken(options: ResolvedOptions, request: Request): Promise<BearerLookup> {
  const header = request.headers.get("authorization");
  // RFC 6750 §3.1: a request that used another authentication method carries no token information, so it is
  // answered as one without a token, with a bare challenge that names no error.
  if (header === null || AUTHORIZATION_SCHEME.exec(header)?.[0].toLowerCase() !== "bearer") {
    return { ok: false, reason: "access_token_missing" };
  }
  const token = BEARER_AUTHORIZATION.exec(header)?.[1];
  if (token === undefined) {
    return { ok: false, reason: "access_token_malformed" };
  }
  const found = await options.store.findAccessToken(await digestKey(token));
  if (found === undefined) {
    return { ok: false, reason: "access_token_unknown" };
  }
  const record = readAccessTokenRecord(found);
  const grant = { grantId: record.grantId, subject: record.subject };
  if (record.expiresAt <= options.now()) {
    return { ok: false, reason: "access_token_expired", clientId: record.clientId, grant };
  }
  if ((await findClientRecord(options.store, record.clientId, options.publicKeys)) === undefined) {
    return { ok: false, reason: "access_token_client_unknown", clientId: record.clientId, grant };
  }
  return { ok: true, record };
}
