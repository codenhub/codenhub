import { describe, expect, it } from "vitest";

import { decodeBase64Url, encodeBase64Url } from "./encoding/base64url";
import { createRelyingParty, type RelyingPartyOptions } from "./relying-party";
import {
  type AuthenticationInput,
  type AuthenticationResponse,
  authenticate,
  authenticatorData,
  BE,
  BS,
  DEFAULT_CREDENTIAL_ID,
  ORIGIN,
  RP_ID,
  testKey,
  UP,
  USER_HANDLE,
  UV,
} from "./test-support/authenticator";
import { encodeCbor } from "./testing/cbor";
import { derSignature } from "./testing/keys";
import type { CredentialRecord, WebAuthnAlgorithm } from "./types";

const OPTIONS: RelyingPartyOptions = { id: RP_ID, name: "Example", origins: [ORIGIN] };
const rp = createRelyingParty(OPTIONS);
const COSE_ALG: Record<WebAuthnAlgorithm, number> = { ES256: -7, EdDSA: -8, Ed25519: -19, RS256: -257 };
const CREDENTIAL_ID = encodeBase64Url(DEFAULT_CREDENTIAL_ID);

async function record(algorithm: WebAuthnAlgorithm = "ES256", change: Partial<CredentialRecord> = {}) {
  const key = await testKey(algorithm);
  return {
    id: CREDENTIAL_ID,
    publicKey: encodeBase64Url(key.cose),
    algorithm: COSE_ALG[algorithm],
    userHandle: USER_HANDLE,
    signCount: 0,
    transports: ["internal", "hybrid"],
    uvInitialized: true,
    backupEligible: false,
    backupState: false,
    aaguid: "00000000-0000-0000-0000-000000000000",
    attestationFormat: "none",
    ...change,
  } satisfies CredentialRecord;
}

type Case = {
  readonly response?: Partial<AuthenticationInput>;
  readonly credential?: Partial<CredentialRecord>;
  readonly userHandle?: string;
  readonly algorithm?: WebAuthnAlgorithm;
  readonly party?: typeof rp;
};

async function verify({ response = {}, credential = {}, userHandle, algorithm, party = rp }: Case = {}) {
  const { challenge } = party.authenticationOptions();
  const body = await authenticate({ challenge, algorithm, ...response });
  return party.verifyAuthentication(body, {
    challenge,
    credential: await record(algorithm, credential),
    userHandle: userHandle ?? null,
  });
}

async function verifyResponse(edit: (response: AuthenticationResponse) => unknown) {
  const { challenge } = rp.authenticationOptions();
  const body = await authenticate({ challenge });
  return rp.verifyAuthentication(edit(body), { challenge, credential: await record(), userHandle: null });
}

const failure = (code: string, path?: readonly string[], params?: Record<string, number>) => ({
  ok: false,
  error: { issues: [{ code, ...(path && { path }), ...(params && { params }) }] },
});

const CLIENT_DATA = ["response", "clientDataJSON"];
const AUTHENTICATOR_DATA = ["response", "authenticatorData"];
const SIGNATURE = ["response", "signature"];
const USER = ["response", "userHandle"];

describe("authenticationOptions", () => {
  it("builds discoverable sign-in options for the browser, with a fresh 32-byte challenge", () => {
    const { options, challenge } = rp.authenticationOptions();

    expect(options).toEqual({
      challenge,
      timeout: 300_000,
      rpId: RP_ID,
      allowCredentials: [],
      userVerification: "required",
    });
    expect(decodeBase64Url(challenge, 32)).toHaveLength(32);
  });

  it("makes a different challenge every time", () => {
    expect(new Set(Array.from({ length: 100 }, () => rp.authenticationOptions().challenge)).size).toBe(100);
  });

  it("allows a known user's credentials, with their transports when known", async () => {
    const { options } = rp.authenticationOptions({ allow: [await record(), { id: "AQID" }] });

    expect(options.allowCredentials).toEqual([
      { type: "public-key", id: CREDENTIAL_ID, transports: ["internal", "hybrid"] },
      { type: "public-key", id: "AQID" },
    ]);
  });

  it("follows the relying party's user verification", () => {
    const party = createRelyingParty({ ...OPTIONS, userVerification: "discouraged" });

    expect(party.authenticationOptions().options.userVerification).toBe("discouraged");
  });

  it("returns frozen options", () => {
    const result = rp.authenticationOptions({ allow: [{ id: "AQID", transports: ["usb"] }] });

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.options.allowCredentials[0]?.transports)).toBe(true);
  });

  it.each([
    ["options that are not an object", "AQID"],
    ["options that are null", null],
    ["allow that is not an array", { allow: { id: "AQID" } }],
    ["an allowed credential without an ID", { allow: [{}] }],
    ["an allowed credential with an empty ID", { allow: [{ id: "" }] }],
    ["an allowed credential with transports that are not strings", { allow: [{ id: "AQID", transports: "usb" }] }],
  ])("throws a TypeError for %s", (_, input) => {
    expect(() => rp.authenticationOptions(input as never)).toThrow(TypeError);
  });
});

describe("readAuthentication", () => {
  it("reads the credential ID and user handle the response claims", async () => {
    const result = rp.readAuthentication(await authenticate({ challenge: "AAAA" }));

    expect(result).toEqual({ ok: true, value: { credentialId: CREDENTIAL_ID, userHandle: USER_HANDLE } });
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.ok && Object.isFrozen(result.value)).toBe(true);
  });

  it.each([
    ["left out", undefined],
    ["null", null],
    ["empty", ""],
  ])("reads no user handle when it is %s", async (_, userHandle) => {
    const response = await authenticate({ challenge: "AAAA" });

    expect(rp.readAuthentication({ ...response, response: { ...response.response, userHandle } })).toEqual({
      ok: true,
      value: { credentialId: CREDENTIAL_ID, userHandle: undefined },
    });
  });

  it.each<[string, (response: AuthenticationResponse) => unknown, ReturnType<typeof failure>]>([
    ["a response that is not an object", () => "response", failure("malformed")],
    [
      "another credential type",
      (r: AuthenticationResponse) => ({ ...r, type: "password" }),
      failure("wrong_credential_type", ["type"]),
    ],
    [
      "a raw ID that is not base64url",
      (r: AuthenticationResponse) => ({ ...r, rawId: "QEFC=" }),
      failure("malformed", ["rawId"]),
    ],
    [
      "an ID other than the raw ID",
      (r: AuthenticationResponse) => ({ ...r, id: "AQID" }),
      failure("credential_id_mismatch", ["id"]),
    ],
    [
      "a user handle that is not base64url",
      (r: AuthenticationResponse) => ({ ...r, response: { ...r.response, userHandle: 7 } }),
      failure("malformed", USER),
    ],
    [
      "a user handle over 64 bytes",
      (r: AuthenticationResponse) => ({
        ...r,
        response: { ...r.response, userHandle: encodeBase64Url(new Uint8Array(65)) },
      }),
      failure("too_large", USER, { maximum: 64 }),
    ],
  ])("refuses %s", async (_, edit, expected) => {
    expect(rp.readAuthentication(edit(await authenticate({ challenge: "AAAA" })))).toEqual(expected);
  });
});

describe("verifyAuthentication", () => {
  it.each(["ES256", "EdDSA", "Ed25519", "RS256"] as const)(
    "accepts an %s signature and returns the updated record",
    async (algorithm) => {
      const result = await verify({
        algorithm,
        response: { flags: UP | UV | BE, signCount: 8 },
        credential: { signCount: 7, backupEligible: true, backupState: true, uvInitialized: false },
      });

      expect(result).toEqual({
        ok: true,
        value: {
          credential: await record(algorithm, {
            signCount: 8,
            backupEligible: true,
            backupState: false,
            uvInitialized: true,
          }),
          userVerified: true,
        },
      });
    },
  );

  it("returns a frozen result", async () => {
    const result = await verify();

    expect(result.ok).toBe(true);
    expect(Object.isFrozen(result.ok && result.value.credential)).toBe(true);
    expect(Object.isFrozen(result.ok && result.value.credential.transports)).toBe(true);
  });

  it("returns a record that survives a JSON round trip and signs in again", async () => {
    const first = await verify({ response: { signCount: 1 }, credential: { signCount: 0 } });
    const stored = JSON.parse(JSON.stringify(first.ok && first.value.credential)) as CredentialRecord;
    const { challenge } = rp.authenticationOptions();
    const second = await rp.verifyAuthentication(await authenticate({ challenge, signCount: 2 }), {
      challenge,
      credential: stored,
      userHandle: null,
    });

    expect(second.ok && second.value.credential.signCount).toBe(2);
  });

  it.each([
    ["no counter on either side", 0, 0, 0],
    ["a first counter", 0, 5, 5],
    ["a counter moving forward", 5, 6, 6],
  ])("accepts %s and records it", async (_, stored, signCount, kept) => {
    const result = await verify({ response: { signCount }, credential: { signCount: stored } });

    expect(result.ok && result.value.credential.signCount).toBe(kept);
  });

  it.each([
    ["the same counter", 5, 5],
    ["a counter going back", 5, 4],
    ["a counter dropping to zero, as a clone that keeps none would send", 5, 0],
    ["a counter going back from the maximum", 0xff_ff_ff_ff, 1],
  ])("refuses %s", async (_, stored, signCount) => {
    expect(await verify({ response: { signCount }, credential: { signCount: stored } })).toEqual(
      failure("counter_regressed", AUTHENTICATOR_DATA),
    );
  });

  it("reports a sign-in without user verification when it is not required, keeping uvInitialized", async () => {
    const party = createRelyingParty({ ...OPTIONS, userVerification: "preferred" });
    const result = await verify({ party, response: { flags: UP } });

    expect(result.ok && result.value.userVerified).toBe(false);
    expect(result.ok && result.value.credential.uvInitialized).toBe(true);
  });

  it("keeps uvInitialized false until the user is verified", async () => {
    const party = createRelyingParty({ ...OPTIONS, userVerification: "discouraged" });
    const result = await verify({ party, response: { flags: UP }, credential: { uvInitialized: false } });

    expect(result.ok && result.value.credential.uvInitialized).toBe(false);
  });

  it("records a change of backup state", async () => {
    const result = await verify({ response: { flags: UP | UV | BE | BS }, credential: { backupEligible: true } });

    expect(result.ok && result.value.credential.backupState).toBe(true);
  });

  it("accepts a known user's sign-in that carries no user handle", async () => {
    expect((await verify({ response: { userHandle: null }, userHandle: USER_HANDLE })).ok).toBe(true);
  });

  it("accepts a known user's sign-in that carries their user handle", async () => {
    expect((await verify({ userHandle: USER_HANDLE })).ok).toBe(true);
  });

  it("accepts extensions in the authenticator data", async () => {
    expect((await verify({ response: { extensions: encodeCbor(new Map([["ext", true]])) } })).ok).toBe(true);
  });

  it("accepts a listed top origin for a cross-origin sign-in", async () => {
    const party = createRelyingParty({ ...OPTIONS, topOrigins: ["https://shop.example"] });

    expect(
      (await verify({ party, response: { clientData: { crossOrigin: true, topOrigin: "https://shop.example" } } })).ok,
    ).toBe(true);
  });

  it("refuses a signature by another algorithm's key, checking with the stored algorithm", async () => {
    expect(await verify({ algorithm: "ES256", response: { algorithm: "EdDSA" } })).toEqual(
      failure("bad_signature", SIGNATURE),
    );
  });

  it("refuses a signature by another key", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);

    expect(await verify({ response: { privateKey: pair.privateKey } })).toEqual(failure("bad_signature", SIGNATURE));
  });

  it.each<[string, Case, ReturnType<typeof failure>]>([
    [
      "another credential than the stored one",
      { response: { credentialId: Uint8Array.of(1, 2, 3) } },
      failure("credential_not_allowed", ["rawId"]),
    ],
    [
      "a stored credential of another user than the one signing in",
      { userHandle: encodeBase64Url(Uint8Array.of(9)) },
      failure("credential_not_allowed", ["rawId"]),
    ],
    [
      "a user handle other than the credential's",
      { response: { userHandle: encodeBase64Url(Uint8Array.of(9)) } },
      failure("wrong_user", USER),
    ],
    ["a discoverable sign-in without a user handle", { response: { userHandle: null } }, failure("wrong_user", USER)],
    [
      "a known user's sign-in with another user handle",
      { response: { userHandle: encodeBase64Url(Uint8Array.of(9)) }, userHandle: USER_HANDLE },
      failure("wrong_user", USER),
    ],
    [
      "registration client data",
      { response: { clientData: { type: "webauthn.create" } } },
      failure("wrong_ceremony", CLIENT_DATA),
    ],
    [
      "another challenge",
      { response: { challenge: "AAAAAAAAAAAAAAAAAAAAAA" } },
      failure("wrong_challenge", CLIENT_DATA),
    ],
    [
      "another origin",
      { response: { clientData: { origin: "https://evil.example" } } },
      failure("wrong_origin", CLIENT_DATA),
    ],
    [
      "a cross-origin sign-in under an unlisted top origin",
      { response: { clientData: { crossOrigin: true, topOrigin: "https://evil.example" } } },
      failure("cross_origin", CLIENT_DATA),
    ],
    [
      "a same-origin sign-in that names an unlisted top origin",
      { response: { clientData: { crossOrigin: false, topOrigin: "https://evil.example" } } },
      failure("cross_origin", CLIENT_DATA),
    ],
    [
      "client data without a challenge",
      { response: { clientData: { challenge: undefined } } },
      failure("malformed", CLIENT_DATA),
    ],
    ["another RP ID", { response: { rpId: "example.com" } }, failure("wrong_rp_id", AUTHENTICATOR_DATA)],
    ["no user presence", { response: { flags: UV } }, failure("user_not_present", AUTHENTICATOR_DATA)],
    [
      "no user verification when required",
      { response: { flags: UP } },
      failure("user_not_verified", AUTHENTICATOR_DATA),
    ],
    [
      "backup state without eligibility",
      { response: { flags: UP | UV | BS } },
      failure("invalid_flags", AUTHENTICATOR_DATA),
    ],
    [
      "a credential that became backup eligible",
      { response: { flags: UP | UV | BE } },
      failure("backup_eligibility_changed", AUTHENTICATOR_DATA),
    ],
    [
      "a credential that stopped being backup eligible",
      { response: { flags: UP | UV }, credential: { backupEligible: true } },
      failure("backup_eligibility_changed", AUTHENTICATOR_DATA),
    ],
    [
      "an ES256 signature in the raw form",
      { response: { editSignature: (der) => rawFromDer(der) } },
      failure("bad_signature", SIGNATURE),
    ],
    [
      "an ES256 signature with a byte after it",
      { response: { editSignature: (der) => Uint8Array.from([...der, 0]) } },
      failure("bad_signature", SIGNATURE),
    ],
    [
      "an ES256 signature with a needless leading zero",
      { response: { editSignature: (der) => padR(derSignature(rawFromDer(der))) } },
      failure("bad_signature", SIGNATURE),
    ],
    [
      "an EdDSA signature a byte short",
      { algorithm: "EdDSA", response: { editSignature: (signature) => signature.subarray(1) } },
      failure("bad_signature", SIGNATURE),
    ],
    [
      "an RS256 signature a byte short",
      { algorithm: "RS256", response: { editSignature: (signature) => signature.subarray(1) } },
      failure("bad_signature", SIGNATURE),
    ],
    [
      "a signature with one bit changed",
      {
        algorithm: "EdDSA",
        response: { editSignature: (signature) => signature.map((byte, i) => (i === 0 ? byte ^ 1 : byte)) },
      },
      failure("bad_signature", SIGNATURE),
    ],
  ])("refuses %s", async (_, change, expected) => {
    expect(await verify(change)).toEqual(expected);
  });

  it.each<[string, (response: AuthenticationResponse) => unknown, ReturnType<typeof failure>]>([
    ["a response that is not an object", () => [], failure("malformed")],
    ["another credential type", (r) => ({ ...r, type: "password" }), failure("wrong_credential_type", ["type"])],
    ["an empty raw ID", (r) => ({ ...r, id: "", rawId: "" }), failure("malformed", ["rawId"])],
    ["an ID other than the raw ID", (r) => ({ ...r, id: "AQID" }), failure("credential_id_mismatch", ["id"])],
    ["no response member", (r) => ({ ...r, response: undefined }), failure("malformed", CLIENT_DATA)],
    [
      "client data over 4096 bytes",
      (r) => ({ ...r, response: { ...r.response, clientDataJSON: encodeBase64Url(new Uint8Array(4097)) } }),
      failure("too_large", CLIENT_DATA, { maximum: 4096 }),
    ],
    [
      "authenticator data that is not base64url",
      (r) => ({ ...r, response: { ...r.response, authenticatorData: "!" } }),
      failure("malformed", AUTHENTICATOR_DATA),
    ],
    [
      "authenticator data that is too short",
      (r) => ({ ...r, response: { ...r.response, authenticatorData: "AAAA" } }),
      failure("malformed", AUTHENTICATOR_DATA),
    ],
    [
      "authenticator data over 4096 bytes",
      (r) => ({ ...r, response: { ...r.response, authenticatorData: encodeBase64Url(new Uint8Array(4097)) } }),
      failure("too_large", AUTHENTICATOR_DATA, { maximum: 4096 }),
    ],
    [
      "no signature",
      (r) => ({ ...r, response: { ...r.response, signature: undefined } }),
      failure("malformed", SIGNATURE),
    ],
    [
      "a signature over 1024 bytes",
      (r) => ({ ...r, response: { ...r.response, signature: encodeBase64Url(new Uint8Array(1025)) } }),
      failure("too_large", SIGNATURE, { maximum: 1024 }),
    ],
    [
      "a user handle that is not base64url",
      (r) => ({ ...r, response: { ...r.response, userHandle: "a+b" } }),
      failure("malformed", USER),
    ],
  ])("refuses %s", async (_, edit, expected) => {
    expect(await verifyResponse(edit)).toEqual(expected);
  });

  it("refuses authenticator data that carries a new credential", async () => {
    const withCredential = await authenticatorData({ challenge: "" });

    expect(await verify({ response: { authenticatorData: withCredential } })).toEqual(
      failure("invalid_flags", AUTHENTICATOR_DATA),
    );
  });

  it("refuses the attested-credential flag without the credential it announces", async () => {
    expect(await verify({ response: { flags: UP | UV | 0x40 } })).toEqual(failure("malformed", AUTHENTICATOR_DATA));
  });

  it("never runs a getter on the response", async () => {
    const { challenge } = rp.authenticationOptions();
    const body = await authenticate({ challenge });
    let ran = false;
    const response = Object.defineProperty({ ...body }, "rawId", {
      get: () => {
        ran = true;
        return body.rawId;
      },
    });

    expect(
      await rp.verifyAuthentication(response, { challenge, credential: await record(), userHandle: null }),
    ).toEqual(failure("malformed", ["rawId"]));
    expect(ran).toBe(false);
  });

  it("puts no value from the response or the record in an issue", async () => {
    const results = await Promise.all([
      verify({ response: { clientData: { origin: "https://leak.example" } } }),
      verify({ response: { userHandle: "bGVha2VkLXVzZXI" } }),
      verifyResponse((response) => ({ ...response, id: "bGVha2VkLWlk" })),
    ]);
    const serialized = JSON.stringify(results);

    expect(results.every((result) => !result.ok)).toBe(true);
    for (const value of ["leak.example", "bGVha2VkLXVzZXI", "bGVha2VkLWlk", USER_HANDLE, CREDENTIAL_ID]) {
      expect(serialized).not.toContain(value);
    }
  });

  it.each<[string, (credential: CredentialRecord) => unknown]>([
    ["no record", () => undefined],
    ["a record without an ID", ({ id: _, ...rest }) => rest],
    ["an ID that is not base64url", (c) => ({ ...c, id: "QEFC=" })],
    ["a public key that is not base64url", (c) => ({ ...c, publicKey: "!" })],
    ["a public key that is not a COSE key", (c) => ({ ...c, publicKey: "AQID" })],
    ["an algorithm other than the key's", (c) => ({ ...c, algorithm: -8 })],
    ["an algorithm that is a string", (c) => ({ ...c, algorithm: "ES256" })],
    ["a user handle over 64 bytes", (c) => ({ ...c, userHandle: encodeBase64Url(new Uint8Array(65)) })],
    ["a negative counter", (c) => ({ ...c, signCount: -1 })],
    ["a counter over 32 bits", (c) => ({ ...c, signCount: 2 ** 32 })],
    ["a fractional counter", (c) => ({ ...c, signCount: 1.5 })],
    ["transports that are not strings", (c) => ({ ...c, transports: [1] })],
    ["uvInitialized that is not a boolean", (c) => ({ ...c, uvInitialized: "true" })],
    ["backupEligible that is missing", ({ backupEligible: _, ...rest }) => rest],
    ["backupState that is not a boolean", (c) => ({ ...c, backupState: 1 })],
    ["an AAGUID that is not a string", (c) => ({ ...c, aaguid: null })],
    ["an attestation format that is not a string", (c) => ({ ...c, attestationFormat: 0 })],
  ])("rejects with a TypeError for %s, a mistake in the calling code or the store", async (_, edit) => {
    const { challenge } = rp.authenticationOptions();
    const body = await authenticate({ challenge });

    await expect(
      rp.verifyAuthentication(body, {
        challenge,
        credential: edit(await record()) as CredentialRecord,
        userHandle: null,
      }),
    ).rejects.toThrow(TypeError);
  });

  it.each<[string, (challenge: string, credential: CredentialRecord) => unknown]>([
    ["no expectations", () => undefined],
    ["no challenge", (_, credential) => ({ credential })],
    ["a challenge under 16 bytes", (_, credential) => ({ challenge: "AAAA", credential })],
    ["a user handle that is not base64url", (challenge, credential) => ({ challenge, credential, userHandle: "a@b" })],
    // A known user's sign-in that forgot the user handle would accept another account's credential.
    [
      "no user handle, which must be null for a discoverable sign-in",
      (challenge, credential) => ({ challenge, credential }),
    ],
    ["an undefined user handle", (challenge, credential) => ({ challenge, credential, userHandle: undefined })],
  ])("rejects with a TypeError for %s", async (_, expected) => {
    const { challenge } = rp.authenticationOptions();
    const body = await authenticate({ challenge });

    await expect(rp.verifyAuthentication(body, expected(challenge, await record()) as never)).rejects.toThrow(
      TypeError,
    );
  });
});

// A DER signature with a needless zero byte in front of `r`.
function padR(der: Uint8Array): Uint8Array {
  return Uint8Array.from([0x30, (der[1] as number) + 1, 0x02, (der[3] as number) + 1, 0, ...der.subarray(4)]);
}

// The raw `r || s` inside a DER signature the test authenticator made.
function rawFromDer(der: Uint8Array): Uint8Array {
  const rLength = der[3] as number;
  const r = der.subarray(4, 4 + rLength);
  const s = der.subarray(6 + rLength);
  const pad = (bytes: Uint8Array) =>
    Uint8Array.from([...new Uint8Array(32), ...bytes.subarray(bytes[0] === 0 ? 1 : 0)].slice(-32));
  return Uint8Array.from([...pad(r), ...pad(s)]);
}
