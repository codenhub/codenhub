// The key and signature encodings an authenticator writes, built from what Web Crypto exports.
import { decodeBase64Url } from "../encoding/base64url";
import type { CborKey, CborValue } from "../encoding/cbor";
import type { WebAuthnAlgorithm } from "../types";
import { encodeCbor } from "./cbor";

export const COSE_ALGORITHM: Readonly<Record<WebAuthnAlgorithm, number>> = {
  ES256: -7,
  EdDSA: -8,
  Ed25519: -19,
  RS256: -257,
};

export const KEY_GENERATION: Readonly<Record<WebAuthnAlgorithm, EcKeyGenParams | RsaHashedKeyGenParams | Algorithm>> = {
  ES256: { name: "ECDSA", namedCurve: "P-256" },
  EdDSA: { name: "Ed25519" },
  Ed25519: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
};

export const SIGNING: Readonly<Record<WebAuthnAlgorithm, Algorithm | EcdsaParams>> = {
  ES256: { name: "ECDSA", hash: "SHA-256" },
  EdDSA: { name: "Ed25519" },
  Ed25519: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5" },
};

// Web Crypto exports JWK members as canonical base64url, which always decodes.
const member = (text: string | undefined): Uint8Array => decodeBase64Url(text, 1024) as Uint8Array;

// A public key as the COSE key an authenticator writes for the algorithm.
export async function coseKey(publicKey: CryptoKey, algorithm: WebAuthnAlgorithm): Promise<Uint8Array<ArrayBuffer>> {
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  const alg = COSE_ALGORITHM[algorithm];
  const entries: [CborKey, CborValue][] =
    jwk.kty === "EC"
      ? [
          [1, 2],
          [3, alg],
          [-1, 1],
          [-2, member(jwk.x)],
          [-3, member(jwk.y)],
        ]
      : jwk.kty === "OKP"
        ? [
            [1, 1],
            [3, alg],
            [-1, 6],
            [-2, member(jwk.x)],
          ]
        : [
            [1, 3],
            [3, alg],
            [-1, member(jwk.n)],
            [-2, member(jwk.e)],
          ];
  return encodeCbor(new Map(entries));
}

// Signs as an authenticator does: ECDSA signatures DER-encoded, since Web Crypto makes the raw `r || s`.
export async function sign(
  privateKey: CryptoKey,
  algorithm: WebAuthnAlgorithm,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const signature = new Uint8Array(await crypto.subtle.sign(SIGNING[algorithm], privateKey, data));
  return algorithm === "ES256" ? derSignature(signature) : signature;
}

// A raw `r || s` ECDSA signature as DER: two minimal positive integers in a sequence.
export function derSignature(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const integer = (bytes: Uint8Array): number[] => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) {
      start += 1;
    }
    const value = [...bytes.subarray(start)];
    const body = (value[0] as number) >= 0x80 ? [0, ...value] : value;
    return [0x02, body.length, ...body];
  };
  const half = raw.length / 2;
  const body = [...integer(raw.subarray(0, half)), ...integer(raw.subarray(half))];
  return Uint8Array.from([0x30, body.length, ...body]);
}
