import { describe, expect, it } from "vitest";

import { createRelyingParty, createUserHandle, type CredentialRecord, type RelyingPartyOptions } from "../../src";
import { encodeBase64Url } from "../../src/encoding/base64url";
import { readCoseKey } from "../../src/keys/cose-key";
import { readAttestationObject } from "../../src/response/attestation-object";
import { readAuthenticatorData } from "../../src/response/authenticator-data";
import { SPEC_VECTORS, type SpecVector } from "./fixtures/spec-vectors";

type Name = keyof typeof SPEC_VECTORS;

// Every vector uses these. User verification is "preferred" because several vectors leave the UV flag unset.
const OPTIONS: RelyingPartyOptions = {
  id: "example.org",
  name: "Example",
  origins: ["https://example.org"],
  userVerification: "preferred",
  algorithms: ["ES256", "EdDSA", "Ed25519", "RS256"],
};
const EMBEDDED: RelyingPartyOptions = { ...OPTIONS, topOrigins: ["https://example.com"] };

function base64url(hex: string): string {
  return encodeBase64Url(bytes(hex));
}

function bytes(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function registrationResponse({ registration }: SpecVector) {
  const id = base64url(registration.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: base64url(registration.clientDataJSON),
      attestationObject: base64url(registration.attestationObject),
    },
    clientExtensionResults: {},
  };
}

function authenticationResponse({ registration, authentication }: SpecVector) {
  const id = base64url(registration.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: base64url(authentication.clientDataJSON),
      authenticatorData: base64url(authentication.authenticatorData),
      signature: base64url(authentication.signature),
    },
    clientExtensionResults: {},
  };
}

function register(vector: SpecVector, options: RelyingPartyOptions = OPTIONS) {
  return createRelyingParty(options).verifyRegistration(registrationResponse(vector), {
    challenge: base64url(vector.registration.challenge),
    userHandle: createUserHandle(),
  });
}

function signIn(vector: SpecVector, credential: CredentialRecord, options: RelyingPartyOptions = OPTIONS) {
  return createRelyingParty(options).verifyAuthentication(authenticationResponse(vector), {
    challenge: base64url(vector.authentication.challenge),
    credential,
    userHandle: credential.userHandle,
  });
}

function uuid(hex: string): string {
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

// The algorithm, as its COSE number, and the attestation format each supported vector registers.
const ACCEPTED: readonly [Name, number, string, RelyingPartyOptions?][] = [
  ["none-es256", -7, "none"],
  ["packed-self-es256", -7, "packed"],
  ["none-es256-topOrigin", -7, "none", EMBEDDED],
  ["none-es256-long-credential-id", -7, "none"],
  ["packed-es256", -7, "packed"],
  ["packed-rs256", -257, "packed"],
  ["packed-eddsa", -8, "packed"],
  // Formats WebAuthn defines are recorded without verifying the statement (decision 3).
  ["tpm-es256", -7, "tpm"],
  ["android-key-es256", -7, "android-key"],
  ["apple-es256", -7, "apple"],
  ["fido-u2f-es256", -7, "fido-u2f"],
];

describe("WebAuthn Level 3 test vectors", () => {
  it.each(ACCEPTED)("registers and signs in with %s", async (name, algorithm, format, options) => {
    const vector = SPEC_VECTORS[name];
    const registered = await register(vector, options);
    if (!registered.ok) {
      throw new Error(`registration refused: ${JSON.stringify(registered.error)}`);
    }
    const { credential } = registered.value;
    const authData = bytes(vector.authentication.authenticatorData);
    const flags = authData[32] ?? 0;
    expect(credential).toMatchObject({
      id: base64url(vector.registration.credentialId),
      algorithm,
      attestationFormat: format,
      aaguid: uuid(vector.registration.aaguid),
      signCount: 0,
    });

    const signedIn = await signIn(vector, credential, options);
    if (!signedIn.ok) {
      throw new Error(`sign-in refused: ${JSON.stringify(signedIn.error)}`);
    }
    expect(signedIn.value.userVerified).toBe((flags & 0x04) !== 0);
    expect(signedIn.value.credential).toMatchObject({
      signCount: 0,
      backupEligible: credential.backupEligible,
      backupState: (flags & 0x10) !== 0,
      uvInitialized: credential.uvInitialized || (flags & 0x04) !== 0,
    });
  });

  it("refuses a sign-in whose signature is not the vector's", async () => {
    const vector = SPEC_VECTORS["none-es256"];
    const registered = await register(vector);
    if (!registered.ok) {
      throw new Error("registration refused");
    }
    const signature = vector.authentication.signature;
    // The last byte of the DER signature is the last byte of s, so flipping it keeps the encoding valid.
    const changed = {
      ...vector.authentication,
      signature: signature.slice(0, -2) + (signature.endsWith("00") ? "01" : "00"),
    };
    const result = await signIn({ ...vector, authentication: changed }, registered.value.credential);
    expect(result).toMatchObject({ ok: false, error: { issues: [{ code: "bad_signature" }] } });
  });

  // The crossOrigin vector names no top origin, so no list of top origins can allow it.
  it.each([
    ["none-es256-crossOrigin", "no top origins allowed", OPTIONS],
    ["none-es256-crossOrigin", "https://example.com allowed", EMBEDDED],
    ["none-es256-topOrigin", "no top origins allowed", OPTIONS],
  ] as const)("refuses %s, signed in an iframe, with %s", async (name, _, options) => {
    await expect(register(SPEC_VECTORS[name], options)).resolves.toMatchObject({
      ok: false,
      error: { issues: [{ code: "cross_origin", path: ["response", "clientDataJSON"] }] },
    });
  });

  it.each(["packed-es384", "packed-ed448"] as const)("refuses %s, an algorithm 0.1 leaves out", async (name) => {
    await expect(register(SPEC_VECTORS[name])).resolves.toMatchObject({
      ok: false,
      error: { issues: [{ code: "unsupported_algorithm", path: ["response", "attestationObject"] }] },
    });
  });

  it("refuses the ES512 key", () => {
    // The ES512 vector's challenges are 128 bytes, over the 64 a challenge may have here, so its key is read
    // directly instead of through a registration.
    const attestation = readAttestationObject(bytes(SPEC_VECTORS["packed-es512"].registration.attestationObject));
    if (!attestation.ok) {
      throw new Error("unreadable attestation object");
    }
    const authData = readAuthenticatorData(attestation.value.authData);
    if (!authData.ok || authData.value.attestedCredential === undefined) {
      throw new Error("unreadable authenticator data");
    }
    expect(readCoseKey(authData.value.attestedCredential.publicKey)).toEqual({
      ok: false,
      reason: "unsupported_algorithm",
    });
  });
});
