import { encodeBase64Url } from "../encoding/base64url";
// COSE public keys (RFC 9052 §7, RFC 9053 §7, RFC 8230 §4) for the algorithms 0.1 supports, read from the
// bytes an authenticator wrote and imported into Web Crypto for verifying sign-in signatures.
import { decodeCbor } from "../encoding/cbor";

export type CoseAlgorithm = typeof ES256 | typeof EDDSA | typeof ED25519 | typeof RS256;

export type CoseKey =
  | {
      readonly algorithm: typeof ES256;
      readonly x: Uint8Array;
      readonly y: Uint8Array;
    }
  | {
      readonly algorithm: typeof EDDSA | typeof ED25519;
      readonly x: Uint8Array;
    }
  | {
      readonly algorithm: typeof RS256;
      readonly n: Uint8Array;
      readonly e: Uint8Array;
    };

export type CoseKeyFailure = "malformed" | "unsupported_algorithm" | "invalid_key";

type Failed = { readonly ok: false; readonly reason: CoseKeyFailure };

const ES256 = -7;
const EDDSA = -8;
const ED25519 = -19;
const RS256 = -257;

const LABEL_KTY = 1;
const LABEL_ALG = 3;
// Labels below zero are the key type's own parameters.
const LABEL_CRV = -1;
const LABEL_X = -2;
const LABEL_Y = -3;
const LABEL_N = -1;
const LABEL_E = -2;

const KTY_OKP = 1;
const KTY_EC2 = 2;
const KTY_RSA = 3;
const CRV_P256 = 1;
const CRV_ED25519 = 6;

const COORDINATE_BYTES = 32;
const MIN_RSA_MODULUS_BITS = 2048;
const MAX_RSA_MODULUS_BITS = 8192;
const MAX_RSA_EXPONENT_BYTES = 4;

const MALFORMED: Failed = { ok: false, reason: "malformed" };
const INVALID: Failed = { ok: false, reason: "invalid_key" };

export function readCoseKey(bytes: Uint8Array): { readonly ok: true; readonly value: CoseKey } | Failed {
  const decoded = decodeCbor(bytes);
  if (!decoded.ok || !(decoded.value instanceof Map)) {
    return MALFORMED;
  }
  const key = decoded.value;
  const algorithm = key.get(LABEL_ALG);
  if (typeof algorithm !== "number") {
    return INVALID;
  }
  const kty = key.get(LABEL_KTY);
  switch (algorithm) {
    case ES256: {
      const x = key.get(LABEL_X);
      const y = key.get(LABEL_Y);
      // Off-curve points are left to Web Crypto, which refuses them at import.
      return kty === KTY_EC2 && key.get(LABEL_CRV) === CRV_P256 && isCoordinate(x) && isCoordinate(y)
        ? { ok: true, value: { algorithm, x, y } }
        : INVALID;
    }
    case EDDSA:
    case ED25519: {
      // EdDSA (-8) also names Ed448 keys; 0.1 supports only Ed25519 (decision 5).
      const x = key.get(LABEL_X);
      return kty === KTY_OKP && key.get(LABEL_CRV) === CRV_ED25519 && isCoordinate(x)
        ? { ok: true, value: { algorithm, x } }
        : INVALID;
    }
    case RS256: {
      const n = key.get(LABEL_N);
      const e = key.get(LABEL_E);
      return kty === KTY_RSA && isModulus(n) && isExponent(e) ? { ok: true, value: { algorithm, n, e } } : INVALID;
    }
    default:
      return { ok: false, reason: "unsupported_algorithm" };
  }
}

function isCoordinate(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.length === COORDINATE_BYTES;
}

// Big-endian with no leading zero byte, so the length gives the size, as RFC 8230 §4 encodes it.
function isModulus(value: unknown): value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.length === 0 || value[0] === 0) {
    return false;
  }
  const bits = (value.length - 1) * 8 + (32 - Math.clz32(value[0] as number));
  return bits >= MIN_RSA_MODULUS_BITS && bits <= MAX_RSA_MODULUS_BITS;
}

// An odd exponent of at least 3, in at most 4 bytes: 65537 in practice, and 1 would make no signature at all.
function isExponent(value: unknown): value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.length === 0 || value.length > MAX_RSA_EXPONENT_BYTES || value[0] === 0) {
    return false;
  }
  const last = value[value.length - 1] as number;
  return (last & 1) === 1 && (value.length > 1 || last >= 3);
}

export async function importCoseKey(key: CoseKey): Promise<{ readonly ok: true; readonly value: CryptoKey } | Failed> {
  try {
    return { ok: true, value: await importVerifyKey(key) };
  } catch (error) {
    // Web Crypto refuses key material with a DataError, such as an EC point off its curve, and workerd with an
    // OperationError for an RSA exponent other than 3, 17 or 65537, which this package's rule accepts.
    if (error instanceof DOMException && (error.name === "DataError" || error.name === "OperationError")) {
      return INVALID;
    }
    throw error;
  }
}

function importVerifyKey(key: CoseKey): Promise<CryptoKey> {
  switch (key.algorithm) {
    case ES256: {
      const point = new Uint8Array(1 + 2 * COORDINATE_BYTES);
      point[0] = 0x04;
      point.set(key.x, 1);
      point.set(key.y, 1 + COORDINATE_BYTES);
      return crypto.subtle.importKey("raw", point, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    }
    case EDDSA:
    case ED25519:
      return crypto.subtle.importKey("raw", Uint8Array.from(key.x), { name: "Ed25519" }, false, ["verify"]);
    case RS256:
      return crypto.subtle.importKey(
        "jwk",
        { kty: "RSA", n: encodeBase64Url(key.n), e: encodeBase64Url(key.e) },
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
      );
  }
}
