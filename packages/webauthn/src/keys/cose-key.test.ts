import { describe, expect, it } from "vitest";

import type { CborKey, CborValue } from "../encoding/cbor";
import { encodeCbor } from "../test-support/cbor";
import { importCoseKey, readCoseKey } from "./cose-key";

// COSE labels (RFC 9052 §7.1, RFC 9053 §7, RFC 8230 §4) and values (the IANA COSE registries).
const KTY = 1;
const ALG = 3;
const CRV = -1;
const X = -2;
const Y = -3;
const N = -1;
const E = -2;
const OKP = 1;
const EC2 = 2;
const RSA = 3;
const P256 = 1;
const ED25519 = 6;

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, "base64url"));
const cose = (...entries: [CborKey, CborValue][]): Uint8Array => encodeCbor(new Map(entries));
const filled = (length: number, byte: number): Uint8Array => new Uint8Array(length).fill(byte);
const MESSAGE = new TextEncoder().encode("authenticator data || client data hash");

async function exportedPair(algorithm: EcKeyGenParams | RsaHashedKeyGenParams | Algorithm) {
  const pair = (await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"])) as CryptoKeyPair;
  return { privateKey: pair.privateKey, jwk: await crypto.subtle.exportKey("jwk", pair.publicKey) };
}

async function signedBy(privateKey: CryptoKey, algorithm: AlgorithmIdentifier | EcdsaParams): Promise<ArrayBuffer> {
  return crypto.subtle.sign(algorithm, privateKey, MESSAGE);
}

const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const ES256 = { name: "ECDSA", hash: "SHA-256" } as const;

const ec = await exportedPair({ name: "ECDSA", namedCurve: "P-256" });
const ed = await exportedPair({ name: "Ed25519" });
const rsa = await exportedPair({ ...RS256, modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1) });
const ecX = fromBase64Url(ec.jwk.x as string);
const ecY = fromBase64Url(ec.jwk.y as string);
const edX = fromBase64Url(ed.jwk.x as string);
const rsaN = fromBase64Url(rsa.jwk.n as string);
const rsaE = fromBase64Url(rsa.jwk.e as string);

const ES256_KEY = cose([KTY, EC2], [ALG, -7], [CRV, P256], [X, ecX], [Y, ecY]);
const RS256_KEY = cose([KTY, RSA], [ALG, -257], [N, rsaN], [E, rsaE]);

// An RSA modulus of `bits` bits, its top bit set, for checks that never import it.
const modulus = (bits: number): Uint8Array => {
  const bytes = new Uint8Array(Math.ceil(bits / 8)).fill(0xff);
  bytes[0] = 0xff >> (bytes.length * 8 - bits);
  return bytes;
};

describe("readCoseKey and importCoseKey", () => {
  it.each([
    ["ES256", ES256_KEY, ec.privateKey, ES256],
    ["EdDSA", cose([KTY, OKP], [ALG, -8], [CRV, ED25519], [X, edX]), ed.privateKey, { name: "Ed25519" }],
    ["Ed25519", cose([KTY, OKP], [ALG, -19], [CRV, ED25519], [X, edX]), ed.privateKey, { name: "Ed25519" }],
    ["RS256", RS256_KEY, rsa.privateKey, RS256],
  ] as const)("imports an %s key that verifies its private key's signature", async (_, bytes, privateKey, params) => {
    const read = readCoseKey(bytes);
    if (!read.ok) {
      throw new Error(`refused: ${read.reason}`);
    }
    const imported = await importCoseKey(read.value);
    if (!imported.ok) {
      throw new Error(`refused: ${imported.reason}`);
    }

    expect(await crypto.subtle.verify(params, imported.value, await signedBy(privateKey, params), MESSAGE)).toBe(true);
  });

  it("names the algorithm it read", () => {
    expect(readCoseKey(ES256_KEY)).toMatchObject({ ok: true, value: { algorithm: -7 } });
    expect(readCoseKey(RS256_KEY)).toMatchObject({ ok: true, value: { algorithm: -257 } });
  });

  it("ignores labels the key's type does not use, such as a key ID", () => {
    const withKid = cose([KTY, EC2], [ALG, -7], [2, Uint8Array.of(1)], [CRV, P256], [X, ecX], [Y, ecY]);

    expect(readCoseKey(withKid)).toEqual(readCoseKey(ES256_KEY));
  });

  it("reads labels in any order", () => {
    expect(readCoseKey(cose([Y, ecY], [X, ecX], [CRV, P256], [ALG, -7], [KTY, EC2]))).toEqual(readCoseKey(ES256_KEY));
  });

  it.each([
    ["2048", modulus(2048), Uint8Array.of(1, 0, 1)],
    ["8192", modulus(8192), Uint8Array.of(1, 0, 1)],
    ["3", modulus(2048), Uint8Array.of(3)],
    ["a four-byte", modulus(2048), Uint8Array.of(0xff, 0xff, 0xff, 0xff)],
  ])("accepts an RSA key with a %s-bit modulus or exponent", (_, n, e) => {
    expect(readCoseKey(cose([KTY, RSA], [ALG, -257], [N, n], [E, e])).ok).toBe(true);
  });

  it.each([
    ["empty input", new Uint8Array(0)],
    ["input that is not CBOR", Uint8Array.of(0x1c)],
    ["an array", encodeCbor([KTY, EC2])],
    ["a byte string", encodeCbor(Uint8Array.of(1))],
    ["bytes after the map", Uint8Array.from([...ES256_KEY, 0])],
    ["a duplicate label", Uint8Array.of(0xa2, 0x01, 0x02, 0x01, 0x02)],
  ])("refuses %s as malformed", (_, bytes) => {
    expect(readCoseKey(bytes)).toEqual({ ok: false, reason: "malformed" });
  });

  it.each([
    ["ES384", -35],
    ["ES512", -36],
    ["PS256", -37],
    ["RS1", -65535],
    ["RS384", -258],
    ["Ed448", -53],
    ["a positive value", 1],
  ])("refuses %s as an unsupported algorithm", (_, algorithm) => {
    expect(readCoseKey(cose([KTY, EC2], [ALG, algorithm], [CRV, P256], [X, ecX], [Y, ecY]))).toEqual({
      ok: false,
      reason: "unsupported_algorithm",
    });
  });

  const okp = (algorithm: number): [CborKey, CborValue][] => [
    [KTY, OKP],
    [ALG, algorithm],
    [CRV, ED25519],
    [X, edX],
  ];
  const without = (entries: [CborKey, CborValue][], label: number): [CborKey, CborValue][] =>
    entries.filter(([key]) => key !== label);
  const replacing = (entries: [CborKey, CborValue][], label: number, value: CborValue): [CborKey, CborValue][] =>
    entries.map(([key, entry]) => [key, key === label ? value : entry]);
  const ec2: [CborKey, CborValue][] = [
    [KTY, EC2],
    [ALG, -7],
    [CRV, P256],
    [X, ecX],
    [Y, ecY],
  ];
  const rsaKey = (n: CborValue, e: CborValue): [CborKey, CborValue][] => [
    [KTY, RSA],
    [ALG, -257],
    [N, n],
    [E, e],
  ];

  it.each([
    ["no algorithm", without(ec2, ALG)],
    ["an algorithm given as text", replacing(ec2, ALG, "ES256")],
    ["no key type", without(ec2, KTY)],
    ["ES256 with an OKP key type", replacing(ec2, KTY, OKP)],
    ["ES256 with an RSA key type", replacing(ec2, KTY, RSA)],
    ["ES256 with a key type given as text", replacing(ec2, KTY, "EC2")],
    ["ES256 on P-384", replacing(ec2, CRV, 2)],
    ["ES256 with no curve", without(ec2, CRV)],
    ["ES256 with no x", without(ec2, X)],
    ["ES256 with no y", without(ec2, Y)],
    ["ES256 with a 31-byte x", replacing(ec2, X, ecX.subarray(1))],
    ["ES256 with a 33-byte y", replacing(ec2, Y, Uint8Array.from([0, ...ecY]))],
    ["ES256 with a compressed point (y as a sign bit)", replacing(ec2, Y, true)],
    ["ES256 with x as an integer", replacing(ec2, X, 1)],
    ["EdDSA with an EC2 key type", replacing(okp(-8), KTY, EC2)],
    ["EdDSA on Ed448", replacing(okp(-8), CRV, 7)],
    ["EdDSA on X25519", replacing(okp(-8), CRV, 4)],
    ["Ed25519 on Ed448", replacing(okp(-19), CRV, 7)],
    ["Ed25519 with a 31-byte x", replacing(okp(-19), X, edX.subarray(1))],
    ["Ed25519 with a 33-byte x", replacing(okp(-19), X, Uint8Array.from([...edX, 0]))],
    ["Ed25519 with no x", without(okp(-19), X)],
    ["RS256 with an EC2 key type", replacing(rsaKey(rsaN, rsaE), KTY, EC2)],
    ["RS256 with a 2047-bit modulus", rsaKey(modulus(2047), rsaE)],
    ["RS256 with an 8193-bit modulus", rsaKey(modulus(8193), rsaE)],
    ["RS256 with a modulus led by a zero byte", rsaKey(Uint8Array.from([0, ...modulus(2048)]), rsaE)],
    ["RS256 with no modulus", without(rsaKey(rsaN, rsaE), N)],
    ["RS256 with no exponent", without(rsaKey(rsaN, rsaE), E)],
    ["RS256 with an empty exponent", rsaKey(rsaN, new Uint8Array(0))],
    ["RS256 with an exponent of 1", rsaKey(rsaN, Uint8Array.of(1))],
    ["RS256 with an even exponent", rsaKey(rsaN, Uint8Array.of(1, 0, 0))],
    ["RS256 with a five-byte exponent", rsaKey(rsaN, Uint8Array.of(1, 0, 0, 0, 1))],
    ["RS256 with an exponent led by a zero byte", rsaKey(rsaN, Uint8Array.of(0, 1, 0, 1))],
    ["RS256 with the modulus as an integer", rsaKey(65537, rsaE)],
  ])("refuses %s as an invalid key", (_, entries) => {
    expect(readCoseKey(cose(...entries))).toEqual({ ok: false, reason: "invalid_key" });
  });

  it("refuses at import an ES256 point that is not on the curve", async () => {
    const offCurve = Uint8Array.from(ecY);
    offCurve[31] = (offCurve[31] as number) ^ 1;
    const read = readCoseKey(cose(...replacing(ec2, Y, offCurve)));
    if (!read.ok) {
      throw new Error(`refused: ${read.reason}`);
    }

    expect(await importCoseKey(read.value)).toEqual({ ok: false, reason: "invalid_key" });
  });

  it("refuses at import an ES256 coordinate past the field prime", async () => {
    const read = readCoseKey(cose(...replacing(ec2, X, filled(32, 0xff))));
    if (!read.ok) {
      throw new Error(`refused: ${read.reason}`);
    }

    expect(await importCoseKey(read.value)).toEqual({ ok: false, reason: "invalid_key" });
  });
});
