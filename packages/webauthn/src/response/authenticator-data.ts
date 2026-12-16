// Authenticator data (WebAuthn Level 3 §6.1): the bytes an authenticator signs, read structurally. Whether
// the flags and values are acceptable is for the registration and sign-in checks to decide.
import { decodeCborItem } from "../encoding/cbor";

export const MAX_AUTHENTICATOR_DATA_BYTES = 4096;

// Level 3 §6.1 caps a credential ID at 1023 bytes, and the relying party checks it (§7.1 step 25).
export const MAX_CREDENTIAL_ID_BYTES = 1023;

export type AuthenticatorFlags = {
  readonly userPresent: boolean;
  readonly userVerified: boolean;
  readonly backupEligible: boolean;
  readonly backupState: boolean;
};

export type AttestedCredential = {
  readonly aaguid: Uint8Array;
  readonly credentialId: Uint8Array;
  // The COSE key exactly as the authenticator wrote it, so it can be stored unchanged.
  readonly publicKey: Uint8Array;
};

export type AuthenticatorData = {
  readonly rpIdHash: Uint8Array;
  readonly flags: AuthenticatorFlags;
  readonly signCount: number;
  readonly attestedCredential: AttestedCredential | undefined;
};

export type AuthenticatorDataFailure = "malformed" | "too_large";

const RP_ID_HASH_BYTES = 32;
const FLAGS_OFFSET = 32;
const SIGN_COUNT_OFFSET = 33;
const FIXED_BYTES = 37;
const AAGUID_BYTES = 16;
const CREDENTIAL_ID_LENGTH_BYTES = 2;

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const BACKUP_ELIGIBLE = 0x08;
const BACKUP_STATE = 0x10;
const ATTESTED_CREDENTIAL = 0x40;
const EXTENSION_DATA = 0x80;

type Read<T> =
  | { readonly ok: true; readonly value: T; readonly end: number }
  | { readonly ok: false; readonly reason: AuthenticatorDataFailure };

const MALFORMED = { ok: false, reason: "malformed" } as const;

export function readAuthenticatorData(
  bytes: Uint8Array,
):
  | { readonly ok: true; readonly value: AuthenticatorData }
  | { readonly ok: false; readonly reason: AuthenticatorDataFailure } {
  if (bytes.length > MAX_AUTHENTICATOR_DATA_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  if (bytes.length < FIXED_BYTES) {
    return MALFORMED;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = bytes[FLAGS_OFFSET] as number;
  let offset = FIXED_BYTES;

  let attestedCredential: AttestedCredential | undefined;
  if ((flags & ATTESTED_CREDENTIAL) !== 0) {
    const read = readAttestedCredential(bytes, view, offset);
    if (!read.ok) {
      return read;
    }
    attestedCredential = read.value;
    offset = read.end;
  }

  // Invariant 6: data is consumed exactly, so the extension flag and the extension bytes come together.
  if ((flags & EXTENSION_DATA) !== 0) {
    const extensions = decodeCborItem(bytes, offset);
    if (!extensions.ok || !(extensions.value instanceof Map)) {
      return MALFORMED;
    }
    offset = extensions.end;
  }
  if (offset !== bytes.length) {
    return MALFORMED;
  }

  return {
    ok: true,
    value: {
      rpIdHash: bytes.subarray(0, RP_ID_HASH_BYTES),
      flags: {
        userPresent: (flags & USER_PRESENT) !== 0,
        userVerified: (flags & USER_VERIFIED) !== 0,
        backupEligible: (flags & BACKUP_ELIGIBLE) !== 0,
        backupState: (flags & BACKUP_STATE) !== 0,
      },
      signCount: view.getUint32(SIGN_COUNT_OFFSET),
      attestedCredential,
    },
  };
}

function readAttestedCredential(bytes: Uint8Array, view: DataView, start: number): Read<AttestedCredential> {
  const idStart = start + AAGUID_BYTES + CREDENTIAL_ID_LENGTH_BYTES;
  if (idStart > bytes.length) {
    return MALFORMED;
  }
  const idLength = view.getUint16(start + AAGUID_BYTES);
  if (idLength > MAX_CREDENTIAL_ID_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  const keyStart = idStart + idLength;
  // An empty credential ID names no credential; authenticators make at least 16 bytes (§6.1).
  if (idLength === 0 || keyStart > bytes.length) {
    return MALFORMED;
  }
  const key = decodeCborItem(bytes, keyStart);
  if (!key.ok) {
    return MALFORMED;
  }
  return {
    ok: true,
    value: {
      aaguid: bytes.subarray(start, start + AAGUID_BYTES),
      credentialId: bytes.subarray(idStart, keyStart),
      publicKey: bytes.subarray(keyStart, key.end),
    },
    end: key.end,
  };
}
