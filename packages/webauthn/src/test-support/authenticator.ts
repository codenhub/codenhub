import { decodeBase64Url, encodeBase64Url } from "../encoding/base64url";
// A software authenticator for tests: it makes registration responses with Web Crypto keys, and lets a test
// change any one field of an otherwise valid response.
import type { CborKey, CborValue } from "../encoding/cbor";
import type { WebAuthnAlgorithm } from "../types";
import { encodeCbor } from "./cbor";

export const RP_ID = "id.example.com";
export const ORIGIN = "https://id.example.com";

export const UP = 0x01;
export const UV = 0x04;
export const BE = 0x08;
export const BS = 0x10;
const AT = 0x40;
const ED = 0x80;

const GENERATE: Record<WebAuthnAlgorithm, EcKeyGenParams | RsaHashedKeyGenParams | Algorithm> = {
  ES256: { name: "ECDSA", namedCurve: "P-256" },
  EdDSA: { name: "Ed25519" },
  Ed25519: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) },
};
const COSE_ALG: Record<WebAuthnAlgorithm, number> = { ES256: -7, EdDSA: -8, Ed25519: -19, RS256: -257 };

export type TestKey = {
  readonly algorithm: WebAuthnAlgorithm;
  readonly cose: Uint8Array;
  readonly privateKey: CryptoKey;
};

// Web Crypto exports JWK members as canonical base64url, which always decodes.
const fromBase64Url = (text: string | undefined): Uint8Array => decodeBase64Url(text, 1024) as Uint8Array;

const keys = new Map<WebAuthnAlgorithm, Promise<TestKey>>();

// One key per algorithm for the whole run: RSA generation is slow, and tests never need two.
export function testKey(algorithm: WebAuthnAlgorithm): Promise<TestKey> {
  let key = keys.get(algorithm);
  if (key === undefined) {
    key = generate(algorithm);
    keys.set(algorithm, key);
  }
  return key;
}

async function generate(algorithm: WebAuthnAlgorithm): Promise<TestKey> {
  const pair = (await crypto.subtle.generateKey(GENERATE[algorithm], true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const alg = COSE_ALG[algorithm];
  const entries: [CborKey, CborValue][] =
    jwk.kty === "EC"
      ? [
          [1, 2],
          [3, alg],
          [-1, 1],
          [-2, fromBase64Url(jwk.x)],
          [-3, fromBase64Url(jwk.y)],
        ]
      : jwk.kty === "OKP"
        ? [
            [1, 1],
            [3, alg],
            [-1, 6],
            [-2, fromBase64Url(jwk.x)],
          ]
        : [
            [1, 3],
            [3, alg],
            [-1, fromBase64Url(jwk.n)],
            [-2, fromBase64Url(jwk.e)],
          ];
  return { algorithm, cose: encodeCbor(new Map(entries)), privateKey: pair.privateKey };
}

export const concat = (...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export type RegistrationInput = {
  readonly challenge: string;
  readonly algorithm?: WebAuthnAlgorithm;
  // The COSE key's bytes, in place of the generated key's.
  readonly publicKey?: Uint8Array;
  readonly rpId?: string;
  readonly flags?: number;
  readonly signCount?: number;
  readonly credentialId?: Uint8Array;
  readonly aaguid?: Uint8Array;
  // Extension outputs, written after the key with the extension flag set.
  readonly extensions?: Uint8Array;
  // Members of the client data; undefined removes one.
  readonly clientData?: Readonly<Record<string, unknown>>;
  readonly format?: string;
  readonly statement?: ReadonlyMap<CborKey, CborValue>;
};

export type RegistrationResponse = {
  id: string;
  rawId: string;
  type: string;
  response: { clientDataJSON: string; attestationObject: string; transports?: unknown };
  clientExtensionResults: Record<string, unknown>;
  authenticatorAttachment?: string;
};

export const DEFAULT_CREDENTIAL_ID = Uint8Array.from({ length: 16 }, (_, index) => 0x40 + index);
export const DEFAULT_AAGUID = Uint8Array.from({ length: 16 }, (_, index) => index * 17);
export const USER_HANDLE = encodeBase64Url(Uint8Array.from({ length: 64 }, (_, index) => index));

export async function authenticatorData(input: RegistrationInput): Promise<Uint8Array> {
  const key = input.publicKey ?? (await testKey(input.algorithm ?? "ES256")).cose;
  const credentialId = input.credentialId ?? DEFAULT_CREDENTIAL_ID;
  const signCount = input.signCount ?? 0;
  const flags = (input.flags ?? UP | UV) | AT | (input.extensions === undefined ? 0 : ED);
  return concat(
    await sha256(input.rpId ?? RP_ID),
    [flags, signCount >>> 24, (signCount >>> 16) & 0xff, (signCount >>> 8) & 0xff, signCount & 0xff],
    input.aaguid ?? DEFAULT_AAGUID,
    [credentialId.length >> 8, credentialId.length & 0xff],
    credentialId,
    key,
    input.extensions ?? [],
  );
}

export async function register(input: RegistrationInput): Promise<RegistrationResponse> {
  const clientData = Object.fromEntries(
    Object.entries({
      type: "webauthn.create",
      challenge: input.challenge,
      origin: ORIGIN,
      crossOrigin: false,
      ...input.clientData,
    }).filter(([, value]) => value !== undefined),
  );
  const attestationObject = encodeCbor(
    new Map<CborKey, CborValue>([
      ["fmt", input.format ?? "none"],
      ["attStmt", input.statement ?? new Map()],
      ["authData", await authenticatorData(input)],
    ]),
  );
  const id = encodeBase64Url(input.credentialId ?? DEFAULT_CREDENTIAL_ID);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: encodeBase64Url(new TextEncoder().encode(JSON.stringify(clientData))),
      attestationObject: encodeBase64Url(attestationObject),
      transports: ["internal", "hybrid"],
    },
    clientExtensionResults: { credProps: { rk: true } },
    authenticatorAttachment: "platform",
  };
}

export type AuthenticationInput = {
  readonly challenge: string;
  readonly algorithm?: WebAuthnAlgorithm;
  // The key that signs, in place of the algorithm's test key.
  readonly privateKey?: CryptoKey;
  readonly rpId?: string;
  readonly flags?: number;
  readonly signCount?: number;
  readonly credentialId?: Uint8Array;
  // The response's user handle, as base64url; null leaves it out.
  readonly userHandle?: string | null;
  readonly extensions?: Uint8Array;
  // The authenticator data to sign, in place of the one built from the members above.
  readonly authenticatorData?: Uint8Array;
  // Members of the client data; undefined removes one.
  readonly clientData?: Readonly<Record<string, unknown>>;
  // Rewrites the signature the authenticator made, such as its DER encoding.
  readonly editSignature?: (signature: Uint8Array) => Uint8Array;
};

export type AuthenticationResponse = {
  id: string;
  rawId: string;
  type: string;
  response: { clientDataJSON: string; authenticatorData: string; signature: string; userHandle?: string };
  clientExtensionResults: Record<string, unknown>;
  authenticatorAttachment?: string;
};

const SIGN: Record<WebAuthnAlgorithm, AlgorithmIdentifier | EcdsaParams> = {
  ES256: { name: "ECDSA", hash: "SHA-256" },
  EdDSA: { name: "Ed25519" },
  Ed25519: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5" },
};

export async function authenticate(input: AuthenticationInput): Promise<AuthenticationResponse> {
  const algorithm = input.algorithm ?? "ES256";
  const signCount = input.signCount ?? 0;
  const authData =
    input.authenticatorData ??
    concat(
      await sha256(input.rpId ?? RP_ID),
      [
        (input.flags ?? UP | UV) | (input.extensions === undefined ? 0 : ED),
        signCount >>> 24,
        (signCount >>> 16) & 0xff,
        (signCount >>> 8) & 0xff,
        signCount & 0xff,
      ],
      input.extensions ?? [],
    );
  const clientData = new TextEncoder().encode(
    JSON.stringify(
      Object.fromEntries(
        Object.entries({
          type: "webauthn.get",
          challenge: input.challenge,
          origin: ORIGIN,
          crossOrigin: false,
          ...input.clientData,
        }).filter(([, value]) => value !== undefined),
      ),
    ),
  );
  const signed = concat(authData, new Uint8Array(await crypto.subtle.digest("SHA-256", clientData)));
  const privateKey = input.privateKey ?? (await testKey(algorithm)).privateKey;
  const raw = new Uint8Array(await crypto.subtle.sign(SIGN[algorithm], privateKey, signed));
  // Web Crypto signs ECDSA as raw `r || s`; authenticators send it DER-encoded.
  const signature = algorithm === "ES256" ? derSignature(raw) : raw;
  const id = encodeBase64Url(input.credentialId ?? DEFAULT_CREDENTIAL_ID);
  const userHandle = input.userHandle === undefined ? USER_HANDLE : input.userHandle;
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: encodeBase64Url(clientData),
      authenticatorData: encodeBase64Url(authData),
      signature: encodeBase64Url(input.editSignature?.(signature) ?? signature),
      ...(userHandle !== null && { userHandle }),
    },
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

// A raw `r || s` ECDSA signature as DER: two minimal positive integers in a sequence, or with a needless
// leading zero on `r` when `padded` is set.
export function derSignature(raw: Uint8Array, padded = false): Uint8Array {
  const integer = (bytes: Uint8Array, pad = false): number[] => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) {
      start += 1;
    }
    const value = [...bytes.subarray(start)];
    const minimal = (value[0] as number) >= 0x80 ? [0, ...value] : value;
    const body = pad ? [0, ...minimal] : minimal;
    return [0x02, body.length, ...body];
  };
  const half = raw.length / 2;
  const body = [...integer(raw.subarray(0, half), padded), ...integer(raw.subarray(half))];
  return Uint8Array.from([0x30, body.length, ...body]);
}
