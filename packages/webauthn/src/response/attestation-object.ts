// The attestation object (WebAuthn Level 3 §6.5): the authenticator data and the attestation statement a
// registration carries, read structurally.
import { type CborKey, type CborValue, decodeCbor } from "../encoding/cbor";

export const MAX_ATTESTATION_OBJECT_BYTES = 16384;

export type AttestationObject = {
  readonly format: string;
  readonly statement: ReadonlyMap<CborKey, CborValue>;
  readonly authData: Uint8Array;
};

const MALFORMED = { ok: false, reason: "malformed" } as const;

export function readAttestationObject(
  bytes: Uint8Array,
): { readonly ok: true; readonly value: AttestationObject } | { readonly ok: false; readonly reason: "malformed" } {
  const decoded = decodeCbor(bytes);
  if (!decoded.ok || !(decoded.value instanceof Map)) {
    return MALFORMED;
  }
  const format = decoded.value.get("fmt");
  const statement = decoded.value.get("attStmt");
  const authData = decoded.value.get("authData");
  if (typeof format !== "string" || !(statement instanceof Map) || !(authData instanceof Uint8Array)) {
    return MALFORMED;
  }
  return { ok: true, value: { format, statement, authData } };
}
