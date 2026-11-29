import { digestKey } from "../shared/encoding";
import { type GrantOfRecord, refuse } from "./diagnostics";
import type { ResolvedOptions } from "./options";
import { readAccessTokenRecord, readRefreshTokenConsumption } from "./records";
import { revocationResponse, tokenErrorResponse } from "./responses";
import { readClientRequest } from "./token";

/**
 * Answers the revocation endpoint (RFC 7009): an authenticated client revokes an access or refresh token it
 * was issued, and with it the whole grant.
 *
 * @remarks
 * Revoking either kind of token revokes its grant through `revokeGrant`, so the access and refresh tokens
 * issued with it stop working together, as RFC 7009 §2.1 allows. A token that is unknown, expired, or
 * already revoked is answered `200` like a revoked one (§2.2), so the endpoint reveals nothing about it.
 * `token_type_hint` is ignored, as §2.1 permits: the access token table is read first, because reading it
 * changes nothing, and the refresh token is consumed after, which spends it for good.
 *
 * A token issued to another client is refused with `invalid_request` (§2.1). An access token is left alone
 * then. A refresh token is consumed by the lookup, so its grant is revoked even though the request is refused:
 * a refresh token in another client's hands has leaked. The exception is a spent refresh token, which the
 * replayed branch answers `200` after revoking its grant, without checking the client, since the next use of
 * a spent token would revoke the grant as a replay in any case.
 *
 * Expiry is not checked: an expired token the store still holds revokes its grant.
 *
 * Each answer that revoked a grant is reported to `onDiagnostic` as `token_revoked`, with the grant, and its subject
 * when the store returned the whole record; an unknown token revokes nothing and is not reported.
 *
 * Never throws for a request. Store rejections propagate, and a request whose body was already read rejects with
 * `TypeError`.
 *
 * @param options - The resolved provider options.
 * @param request - The request to the revocation endpoint.
 * @returns `200` with no body, or an OAuth error response.
 */
export async function handleRevocation(options: ResolvedOptions, request: Request): Promise<Response> {
  const read = await readClientRequest(options, request);
  if (!read.ok) {
    return read.response;
  }
  const token = read.parameters.get("token");
  const clientId = read.client.clientId;
  if (token === undefined || token === "") {
    return refuse(tokenErrorResponse("invalid_request"), "token_missing", clientId);
  }
  const key = await digestKey(token);
  // A revocation that ends a grant is a security event the operator logs like a refusal (`token_revoked`).
  const revoked = (grant: GrantOfRecord): Response => refuse(revocationResponse(), "token_revoked", clientId, grant);

  const found = await options.store.findAccessToken(key);
  if (found !== undefined) {
    const accessToken = readAccessTokenRecord(found);
    const grant = { grantId: accessToken.grantId, subject: accessToken.subject };
    if (accessToken.clientId !== clientId) {
      return refuse(tokenErrorResponse("invalid_request"), "token_of_another_client", clientId, grant);
    }
    await options.store.revokeGrant(accessToken.grantId);
    return revoked(grant);
  }

  const consumption = readRefreshTokenConsumption(await options.store.consumeRefreshToken(key));
  if (consumption === undefined) {
    return revocationResponse();
  }
  if (consumption.status === "replayed") {
    // A spent refresh token presented again is a replay wherever it arrives.
    await options.store.revokeGrant(consumption.grantId);
    return revoked({ grantId: consumption.grantId });
  }
  const { record } = consumption;
  const grant = { grantId: record.grantId, subject: record.subject };
  await options.store.revokeGrant(record.grantId);
  return record.clientId === clientId
    ? revoked(grant)
    : refuse(tokenErrorResponse("invalid_request"), "token_of_another_client", clientId, grant);
}
