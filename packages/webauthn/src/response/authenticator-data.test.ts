import { describe, expect, it } from "vitest";

import { MAX_AUTHENTICATOR_DATA_BYTES, MAX_CREDENTIAL_ID_BYTES, readAuthenticatorData } from "./authenticator-data";

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;
const ED = 0x80;

const RP_ID_HASH = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
const AAGUID = Uint8Array.from({ length: 16 }, (_, index) => 0xa0 + index);
// {1: 2, 3: -7}, a well-formed CBOR map; the COSE key's own checks live in cose-key.ts.
const PUBLIC_KEY = Uint8Array.of(0xa2, 0x01, 0x02, 0x03, 0x26);
// {"credProtect": 2}
const EXTENSIONS = Uint8Array.of(0xa1, 0x6b, ...new TextEncoder().encode("credProtect"), 0x02);

const concat = (...parts: readonly (Uint8Array | readonly number[])[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const header = (flags: number, signCount = 0): Uint8Array =>
  concat(
    RP_ID_HASH,
    [flags],
    [signCount >>> 24, (signCount >>> 16) & 0xff, (signCount >>> 8) & 0xff, signCount & 0xff],
  );

const attested = (credentialId: Uint8Array, publicKey: Uint8Array = PUBLIC_KEY): Uint8Array =>
  concat(AAGUID, [credentialId.length >> 8, credentialId.length & 0xff], credentialId, publicKey);

const CREDENTIAL_ID = Uint8Array.from({ length: 16 }, (_, index) => 0x30 + index);

describe("readAuthenticatorData", () => {
  it("reads sign-in data: the RP ID hash, the flags and the counter", () => {
    const result = readAuthenticatorData(header(UP | UV, 0x01020304));

    expect(result).toEqual({
      ok: true,
      value: {
        rpIdHash: RP_ID_HASH,
        flags: { userPresent: true, userVerified: true, backupEligible: false, backupState: false },
        signCount: 0x01020304,
        attestedCredential: undefined,
      },
    });
  });

  it.each([
    ["user present", UP, { userPresent: true, userVerified: false, backupEligible: false, backupState: false }],
    ["user verified", UV, { userPresent: false, userVerified: true, backupEligible: false, backupState: false }],
    ["backup eligible", BE, { userPresent: false, userVerified: false, backupEligible: true, backupState: false }],
    ["backed up", BS, { userPresent: false, userVerified: false, backupEligible: false, backupState: true }],
    ["none", 0, { userPresent: false, userVerified: false, backupEligible: false, backupState: false }],
    // Bits 1 and 5 are reserved; the specification gives the relying party no step for them.
    [
      "only reserved bits",
      0x22,
      { userPresent: false, userVerified: false, backupEligible: false, backupState: false },
    ],
  ])("reads the flag byte with %s set", (_, flags, expected) => {
    const result = readAuthenticatorData(header(flags));

    expect(result.ok && result.value.flags).toEqual(expected);
  });

  it("reads the largest counter as an unsigned number", () => {
    const result = readAuthenticatorData(header(UP, 0xffffffff));

    expect(result.ok && result.value.signCount).toBe(0xffffffff);
  });

  it("reads the attested credential: AAGUID, credential ID and the COSE key's own bytes", () => {
    const result = readAuthenticatorData(concat(header(UP | AT), attested(CREDENTIAL_ID)));

    expect(result.ok && result.value.attestedCredential).toEqual({
      aaguid: AAGUID,
      credentialId: CREDENTIAL_ID,
      publicKey: PUBLIC_KEY,
    });
  });

  it("reads extension outputs after the attested credential", () => {
    const result = readAuthenticatorData(concat(header(UP | AT | ED), attested(CREDENTIAL_ID), EXTENSIONS));

    expect(result.ok && result.value.attestedCredential?.publicKey).toEqual(PUBLIC_KEY);
  });

  it("reads extension outputs without an attested credential", () => {
    expect(readAuthenticatorData(concat(header(UP | ED), EXTENSIONS)).ok).toBe(true);
  });

  it(`accepts a credential ID of ${MAX_CREDENTIAL_ID_BYTES} bytes`, () => {
    const credentialId = new Uint8Array(MAX_CREDENTIAL_ID_BYTES).fill(7);
    const result = readAuthenticatorData(concat(header(UP | AT), attested(credentialId)));

    expect(result.ok && result.value.attestedCredential?.credentialId).toEqual(credentialId);
  });

  it(`refuses a credential ID of ${MAX_CREDENTIAL_ID_BYTES + 1} bytes as too large`, () => {
    const credentialId = new Uint8Array(MAX_CREDENTIAL_ID_BYTES + 1).fill(7);

    expect(readAuthenticatorData(concat(header(UP | AT), attested(credentialId)))).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  it(`accepts ${MAX_AUTHENTICATOR_DATA_BYTES} bytes and refuses one more before reading them`, () => {
    // An extension output holding a byte string pads the data to the limit: 37 + 2 + 3 + length.
    const pad = (length: number): Uint8Array =>
      concat(header(UP | ED), [0xa1, 0x01, 0x59, length >> 8, length & 0xff], new Uint8Array(length));
    const atLimit = pad(MAX_AUTHENTICATOR_DATA_BYTES - 42);

    expect(atLimit).toHaveLength(MAX_AUTHENTICATOR_DATA_BYTES);
    expect(readAuthenticatorData(atLimit).ok).toBe(true);
    // One byte past the limit is refused as too large, not read and found malformed.
    expect(readAuthenticatorData(concat(atLimit, [0]))).toEqual({ ok: false, reason: "too_large" });
  });

  it.each([
    ["empty", new Uint8Array(0)],
    ["one byte short of the fixed part", header(UP).subarray(0, 36)],
    ["a byte after the fixed part", concat(header(UP), [0])],
    ["the extension flag with no extensions", header(UP | ED)],
    ["extensions without the extension flag", concat(header(UP), EXTENSIONS)],
    ["extension outputs that are not a map", concat(header(UP | ED), [0x80])],
    ["extension outputs that are not well-formed CBOR", concat(header(UP | ED), [0xa2, 0x01, 0x01, 0x01, 0x01])],
    ["a byte after the extensions", concat(header(UP | ED), EXTENSIONS, [0])],
    ["the attested-credential flag with no credential", header(UP | AT)],
    ["a short AAGUID", concat(header(UP | AT), AAGUID.subarray(0, 15))],
    ["no credential ID length", concat(header(UP | AT), AAGUID)],
    ["half a credential ID length", concat(header(UP | AT), AAGUID, [0])],
    ["an empty credential ID", concat(header(UP | AT), attested(new Uint8Array(0)))],
    ["a credential ID shorter than its length", concat(header(UP | AT), AAGUID, [0, 17], CREDENTIAL_ID)],
    ["no public key", concat(header(UP | AT), AAGUID, [0, 16], CREDENTIAL_ID)],
    ["a truncated public key", concat(header(UP | AT), attested(CREDENTIAL_ID, PUBLIC_KEY.subarray(0, 4)))],
    [
      "a public key with a duplicate label",
      concat(header(UP | AT), attested(CREDENTIAL_ID, Uint8Array.of(0xa2, 1, 2, 1, 2))),
    ],
    ["a byte after the public key", concat(header(UP | AT), attested(CREDENTIAL_ID), [0])],
    [
      "a credential and extensions with only the extension flag",
      concat(header(UP | ED), attested(CREDENTIAL_ID), EXTENSIONS),
    ],
  ])("refuses %s as malformed", (_, bytes) => {
    expect(readAuthenticatorData(bytes)).toEqual({ ok: false, reason: "malformed" });
  });

  it("reads data that is a view into a larger buffer", () => {
    const data = concat(header(UP | AT), attested(CREDENTIAL_ID));
    const buffer = concat([0xff, 0xff, 0xff], data, [0xff]);

    expect(readAuthenticatorData(buffer.subarray(3, 3 + data.length))).toEqual(readAuthenticatorData(data));
  });
});
