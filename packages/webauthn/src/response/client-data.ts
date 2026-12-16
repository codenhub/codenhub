// Client data (WebAuthn Level 3 §5.8.1): the JSON the browser builds and the authenticator signs a hash of,
// read structurally. Comparing its values with what the relying party expects is for the checks to do.
import { parseJsonObject } from "../encoding/json";

export const MAX_CLIENT_DATA_BYTES = 4096;

export type ClientData = {
  readonly type: string;
  readonly challenge: string;
  readonly origin: string;
  readonly crossOrigin: boolean;
  readonly topOrigin: string | undefined;
};

export type ClientDataFailure = "malformed" | "too_large";

const MALFORMED = { ok: false, reason: "malformed" } as const;

export function readClientData(
  bytes: Uint8Array,
): { readonly ok: true; readonly value: ClientData } | { readonly ok: false; readonly reason: ClientDataFailure } {
  if (bytes.length > MAX_CLIENT_DATA_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  const parsed = parseJsonObject(bytes);
  if (!parsed.ok) {
    return MALFORMED;
  }
  // Other members are ignored, as §5.8.1 tells relying parties: browsers add their own.
  const { type, challenge, origin, crossOrigin = false, topOrigin } = parsed.value;
  if (
    typeof type !== "string" ||
    typeof challenge !== "string" ||
    typeof origin !== "string" ||
    typeof crossOrigin !== "boolean" ||
    (topOrigin !== undefined && typeof topOrigin !== "string")
  ) {
    return MALFORMED;
  }
  return { ok: true, value: { type, challenge, origin, crossOrigin, topOrigin } };
}
