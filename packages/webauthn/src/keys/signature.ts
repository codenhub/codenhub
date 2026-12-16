// Sign-in signatures (WebAuthn Level 3 §6.3.3 and §5.8.5), checked with Web Crypto over the bytes the
// authenticator signed: its authenticator data followed by the SHA-256 hash of the client data.
import type { CoseAlgorithm } from "./cose-key";

const ES256 = -7;
const EDDSA = -8;
const ED25519 = -19;

const COORDINATE_BYTES = 32;
// The longest RSA signature, from the largest modulus a COSE key may have (8192 bits).
export const MAX_SIGNATURE_BYTES = 1024;

const DER_SEQUENCE = 0x30;
const DER_INTEGER = 0x02;

export async function verifySignature(
  key: CryptoKey,
  algorithm: CoseAlgorithm,
  signature: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  switch (algorithm) {
    case ES256: {
      const raw = rawEcdsaSignature(signature);
      return raw !== undefined && crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, data);
    }
    // Web Crypto returns false for a signature of the wrong length, as it does for a wrong one.
    case EDDSA:
    case ED25519:
      return crypto.subtle.verify({ name: "Ed25519" }, key, signature, data);
    default:
      return crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, signature, data);
  }
}

// An ECDSA signature arrives as the DER `SEQUENCE { r INTEGER, s INTEGER }` of RFC 3279, and Web Crypto
// verifies the raw `r || s`. Only DER is accepted: a long-form length, an integer with a needless leading
// byte, a negative integer, or anything after the sequence makes it no signature, so each signature has
// exactly one encoding.
export function rawEcdsaSignature(der: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  // The longest sequence is two 33-byte integers, so its length always fits the short form.
  if (der.length < 2 || der[0] !== DER_SEQUENCE || der[1] !== der.length - 2) {
    return undefined;
  }
  const r = readInteger(der, 2);
  const s = r === undefined ? undefined : readInteger(der, r.end);
  if (r === undefined || s === undefined || s.end !== der.length) {
    return undefined;
  }
  const raw = new Uint8Array(2 * COORDINATE_BYTES);
  raw.set(r.value, COORDINATE_BYTES - r.value.length);
  raw.set(s.value, 2 * COORDINATE_BYTES - s.value.length);
  return raw;
}

// A positive DER integer of at most 32 bytes at `start`, without its sign byte, and where it ends.
function readInteger(der: Uint8Array, start: number): { value: Uint8Array; end: number } | undefined {
  const length = der[start + 1];
  // The bound keeps every read inside the bytes; the caller's end check would refuse an overrun as well.
  if (der[start] !== DER_INTEGER || length === undefined || length === 0 || start + 2 + length > der.length) {
    return undefined;
  }
  const first = der[start + 2] as number;
  // A set top bit is a negative integer; a zero byte is only for clearing the next byte's top bit.
  if (first >= 0x80 || (first === 0 && (length === 1 || (der[start + 3] as number) < 0x80))) {
    return undefined;
  }
  const value = der.subarray(start + 2 + (first === 0 ? 1 : 0), start + 2 + length);
  return value.length > COORDINATE_BYTES ? undefined : { value, end: start + 2 + length };
}
