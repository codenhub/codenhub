import { describe, expect, it } from "vitest";

import { decodeBase64Url, encodeBase64Url } from "./encoding/base64url";
import type { CborKey, CborValue } from "./encoding/cbor";
import { createRelyingParty, createUserHandle, type RelyingPartyOptions } from "./relying-party";
import {
  BE,
  BS,
  DEFAULT_CREDENTIAL_ID,
  ORIGIN,
  RP_ID,
  type RegistrationInput,
  type RegistrationResponse,
  UP,
  UV,
  register,
  testKey,
} from "./test-support/authenticator";
import { encodeCbor } from "./testing/cbor";

const OPTIONS: RelyingPartyOptions = { id: RP_ID, name: "Example", origins: [ORIGIN] };
const rp = createRelyingParty(OPTIONS);
const USER = { id: createUserHandle(), name: "ada@example.com", displayName: "Ada" };

function start(party = rp) {
  return party.registrationOptions({ user: USER });
}

async function verify(change: Partial<RegistrationInput> = {}, party = rp) {
  const { challenge } = start(party);
  const response = await register({ challenge, ...change });
  return party.verifyRegistration(response, { challenge, userHandle: USER.id });
}

async function verifyResponse(edit: (response: RegistrationResponse) => unknown, party = rp) {
  const { challenge } = start(party);
  const response = await register({ challenge });
  return party.verifyRegistration(edit(response), { challenge, userHandle: USER.id });
}

const failure = (code: string, path?: readonly string[], params?: Record<string, number>) => ({
  ok: false,
  error: { issues: [{ code, ...(path && { path }), ...(params && { params }) }] },
});

const CLIENT_DATA = ["response", "clientDataJSON"];
const ATTESTATION = ["response", "attestationObject"];

describe("createUserHandle", () => {
  it("makes 64 random bytes as base64url", () => {
    const handles = new Set(Array.from({ length: 100 }, createUserHandle));

    expect(handles.size).toBe(100);
    for (const handle of handles) {
      expect(decodeBase64Url(handle, 64)).toHaveLength(64);
    }
  });
});

describe("registrationOptions", () => {
  it("builds passkey options for the browser, with a fresh 32-byte challenge", () => {
    const { options, challenge } = start();

    expect(options).toEqual({
      rp: { id: RP_ID, name: "Example" },
      user: USER,
      challenge,
      pubKeyCredParams: [
        { type: "public-key", alg: -8 },
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      timeout: 300_000,
      excludeCredentials: [],
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
      attestation: "none",
      extensions: { credProps: true },
    });
    expect(decodeBase64Url(challenge, 32)).toHaveLength(32);
  });

  it("makes a different challenge every time", () => {
    expect(new Set(Array.from({ length: 100 }, () => start().challenge)).size).toBe(100);
  });

  it("follows the relying party's requirements", () => {
    const party = createRelyingParty({ ...OPTIONS, residentKey: "preferred", userVerification: "discouraged" });

    expect(start(party).options.authenticatorSelection).toEqual({
      residentKey: "preferred",
      requireResidentKey: false,
      userVerification: "discouraged",
    });
  });

  it("excludes the user's credentials, with their transports when known", () => {
    const { options } = rp.registrationOptions({
      user: USER,
      exclude: [{ id: "AQID", transports: ["usb", "nfc"] }, { id: "BAUG" }],
    });

    expect(options.excludeCredentials).toEqual([
      { type: "public-key", id: "AQID", transports: ["usb", "nfc"] },
      { type: "public-key", id: "BAUG" },
    ]);
  });

  it("returns frozen options", () => {
    const result = rp.registrationOptions({ user: USER, exclude: [{ id: "AQID", transports: ["usb"] }] });

    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.options.user)).toBe(true);
    expect(Object.isFrozen(result.options.excludeCredentials[0]?.transports)).toBe(true);
  });

  it.each([
    ["no user", {}],
    ["a user handle that is not base64url", { user: { ...USER, id: "ada@example.com" } }],
    ["an empty user handle", { user: { ...USER, id: "" } }],
    ["a user handle over 64 bytes", { user: { ...USER, id: encodeBase64Url(new Uint8Array(65)) } }],
    ["an empty name", { user: { ...USER, name: "" } }],
    ["no display name", { user: { id: USER.id, name: USER.name } }],
    ["exclude that is not an array", { user: USER, exclude: { id: "AQID" } }],
    ["an excluded credential without an ID", { user: USER, exclude: [{}] }],
    ["an excluded credential with padded base64url", { user: USER, exclude: [{ id: "AQI=" }] }],
    [
      "an excluded credential with transports that are not strings",
      { user: USER, exclude: [{ id: "AQID", transports: [1] }] },
    ],
  ])("throws a TypeError for %s", (_, input) => {
    expect(() => rp.registrationOptions(input as never)).toThrow(TypeError);
  });
});

describe("verifyRegistration", () => {
  it.each(["ES256", "EdDSA", "Ed25519", "RS256"] as const)(
    "accepts an %s credential and returns its record",
    async (algorithm) => {
      const party = createRelyingParty({ ...OPTIONS, algorithms: [algorithm] });
      const result = await verify({ algorithm, flags: UP | UV | BE | BS, signCount: 7 }, party);
      const key = await testKey(algorithm);

      expect(result).toEqual({
        ok: true,
        value: {
          credential: {
            id: encodeBase64Url(DEFAULT_CREDENTIAL_ID),
            publicKey: encodeBase64Url(key.cose),
            algorithm: { ES256: -7, EdDSA: -8, Ed25519: -19, RS256: -257 }[algorithm],
            userHandle: USER.id,
            signCount: 7,
            transports: ["internal", "hybrid"],
            uvInitialized: true,
            backupEligible: true,
            backupState: true,
            aaguid: "00112233-4455-6677-8899-aabbccddeeff",
            attestationFormat: "none",
          },
          discoverable: true,
        },
      });
    },
  );

  it("returns a frozen result that serializes to JSON and back unchanged", async () => {
    const result = await verify();
    if (!result.ok) {
      throw new Error(result.error.issues[0].code);
    }

    expect(Object.isFrozen(result.value.credential)).toBe(true);
    expect(Object.isFrozen(result.value.credential.transports)).toBe(true);
    expect(JSON.parse(JSON.stringify(result.value.credential))).toEqual(result.value.credential);
  });

  it("records an AAGUID of zeros, as most passkey providers send with no attestation", async () => {
    const result = await verify({ aaguid: new Uint8Array(16) });

    expect(result.ok && result.value.credential.aaguid).toBe("00000000-0000-0000-0000-000000000000");
  });

  it("accepts an attestation statement without verifying it, and records its format", async () => {
    const statement = new Map<CborKey, CborValue>([
      ["alg", -7],
      ["sig", Uint8Array.of(1, 2, 3)],
    ] as const);
    const result = await verify({ format: "packed", statement });

    expect(result.ok && result.value.credential.attestationFormat).toBe("packed");
  });

  it("accepts a response without user verification when it is only preferred, and records that", async () => {
    const party = createRelyingParty({ ...OPTIONS, userVerification: "preferred" });
    const result = await verify({ flags: UP }, party);

    expect(result.ok && result.value.credential.uvInitialized).toBe(false);
  });

  it("accepts a response from any listed origin", async () => {
    const party = createRelyingParty({ ...OPTIONS, origins: [ORIGIN, "https://app.id.example.com"] });

    expect((await verify({ clientData: { origin: "https://app.id.example.com" } }, party)).ok).toBe(true);
  });

  it("accepts a cross-origin response from an allowed top origin", async () => {
    const party = createRelyingParty({ ...OPTIONS, topOrigins: ["https://shop.example"] });
    const clientData = { crossOrigin: true, topOrigin: "https://shop.example" };

    expect((await verify({ clientData }, party)).ok).toBe(true);
  });

  it("accepts a response with authenticator extension outputs", async () => {
    const extensions = encodeCbor(new Map<CborKey, CborValue>([["credProtect", 2]]));

    expect((await verify({ extensions })).ok).toBe(true);
  });

  it.each([
    ["true", { credProps: { rk: true } }, true],
    ["false", { credProps: { rk: false } }, false],
    ["undefined without credProps", {}, undefined],
    ["undefined when rk is not a boolean", { credProps: { rk: "yes" } }, undefined],
    ["undefined when the results are missing", undefined, undefined],
  ])("reports discoverable as %s", async (_, clientExtensionResults, discoverable) => {
    const result = await verifyResponse((response) => ({ ...response, clientExtensionResults }));

    expect(result.ok && result.value.discoverable).toBe(discoverable);
  });

  it.each([
    ["missing", undefined, []],
    ["not an array", "usb", []],
    ["with values that cannot be transports", ["usb", 1, "", "x".repeat(33), null], ["usb"]],
    ["with repeats", ["usb", "nfc", "usb"], ["usb", "nfc"]],
    ["with unknown names", ["usb", "smart-card"], ["usb", "smart-card"]],
    ["longer than 8", ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], ["a", "b", "c", "d", "e", "f", "g", "h"]],
  ])("records transports %s", async (_, transports, expected) => {
    const result = await verifyResponse((response) => ({
      ...response,
      response: { ...response.response, transports },
    }));

    expect(result.ok && result.value.credential.transports).toEqual(expected);
  });

  describe("refuses", () => {
    it.each([
      ["null", null],
      ["a string", "{}"],
      ["an array", []],
      ["a number", 1],
    ])("%s as malformed", async (_, response) => {
      expect(await verifyResponse(() => response)).toEqual(failure("malformed"));
    });

    it.each([
      ["missing", undefined],
      ["of another kind", "password"],
      ["with different case", "Public-Key"],
    ])("a credential type %s", async (_, type) => {
      expect(await verifyResponse((response) => ({ ...response, type }))).toEqual(
        failure("wrong_credential_type", ["type"]),
      );
    });

    it("a member behind a getter, without running it", async () => {
      let ran = false;
      const result = await verifyResponse((response) =>
        Object.defineProperty({ ...response }, "type", {
          get: () => {
            ran = true;
            return "public-key";
          },
        }),
      );

      expect(result).toEqual(failure("wrong_credential_type", ["type"]));
      expect(ran).toBe(false);
    });

    it.each([
      ["missing", undefined],
      ["padded", `${encodeBase64Url(DEFAULT_CREDENTIAL_ID)}==`],
      ["in standard base64", "+/+/"],
    ])("a raw ID %s as malformed", async (_, rawId) => {
      expect(await verifyResponse((response) => ({ ...response, rawId }))).toEqual(failure("malformed", ["rawId"]));
    });

    it("a raw ID over 1023 bytes as too large", async () => {
      const rawId = encodeBase64Url(new Uint8Array(1024));

      expect(await verifyResponse((response) => ({ ...response, id: rawId, rawId }))).toEqual(
        failure("too_large", ["rawId"], { maximum: 1023 }),
      );
    });

    it("an ID that differs from the raw ID", async () => {
      expect(await verifyResponse((response) => ({ ...response, id: "AQID" }))).toEqual(
        failure("credential_id_mismatch", ["id"]),
      );
    });

    it("a raw ID that differs from the authenticator's credential ID", async () => {
      const rawId = encodeBase64Url(Uint8Array.of(1, 2, 3));

      expect(await verifyResponse((response) => ({ ...response, id: rawId, rawId }))).toEqual(
        failure("credential_id_mismatch", ["rawId"]),
      );
    });

    it.each([
      ["no response member", (response: RegistrationResponse) => ({ ...response, response: undefined })],
      [
        "no client data",
        (response: RegistrationResponse) => ({
          ...response,
          response: { ...response.response, clientDataJSON: undefined },
        }),
      ],
      [
        "client data that is not JSON",
        (response: RegistrationResponse) => ({
          ...response,
          response: { ...response.response, clientDataJSON: "e30K" },
        }),
      ],
    ])("%s as malformed client data", async (_, edit) => {
      expect(await verifyResponse(edit)).toEqual(failure("malformed", CLIENT_DATA));
    });

    it("client data over 4 KiB as too large", async () => {
      const clientDataJSON = encodeBase64Url(new Uint8Array(4097).fill(0x20));

      expect(
        await verifyResponse((response) => ({ ...response, response: { ...response.response, clientDataJSON } })),
      ).toEqual(failure("too_large", CLIENT_DATA, { maximum: 4096 }));
    });

    it("client data from a sign-in", async () => {
      expect(await verify({ clientData: { type: "webauthn.get" } })).toEqual(failure("wrong_ceremony", CLIENT_DATA));
    });

    it("a challenge one character off", async () => {
      const { challenge } = start();
      const changed = `${challenge.slice(0, -1)}${challenge.endsWith("A") ? "B" : "A"}`;
      const response = await register({ challenge: changed });

      expect(await rp.verifyRegistration(response, { challenge, userHandle: USER.id })).toEqual(
        failure("wrong_challenge", CLIENT_DATA),
      );
    });

    it.each([
      ["padded", (challenge: string) => `${challenge}=`],
      ["in standard base64", (challenge: string) => challenge.replaceAll("-", "+").replaceAll("_", "/")],
    ])("the expected challenge's bytes written %s", async (_, rewrite) => {
      const challenge = "-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_-_8";
      const response = await register({ challenge: rewrite(challenge) });

      expect(await rp.verifyRegistration(response, { challenge, userHandle: USER.id })).toEqual(
        failure("wrong_challenge", CLIENT_DATA),
      );
    });

    it.each([
      ["with a trailing slash", `${ORIGIN}/`],
      ["in other case", "https://ID.example.com"],
      ["with the default port written out", `${ORIGIN}:443`],
      ["on http:", "http://id.example.com"],
      ["on a subdomain not listed", "https://evil.id.example.com"],
      ["on another site", "https://example.org"],
      ["empty", ""],
    ])("an origin %s", async (_, origin) => {
      expect(await verify({ clientData: { origin } })).toEqual(failure("wrong_origin", CLIENT_DATA));
    });

    it("a cross-origin response when no top origin is allowed", async () => {
      expect(await verify({ clientData: { crossOrigin: true, topOrigin: "https://shop.example" } })).toEqual(
        failure("cross_origin", CLIENT_DATA),
      );
    });

    it.each([
      ["an unlisted top origin", { crossOrigin: true, topOrigin: "https://evil.example" }],
      ["no top origin", { crossOrigin: true }],
    ])("a cross-origin response with %s", async (_, clientData) => {
      const party = createRelyingParty({ ...OPTIONS, topOrigins: ["https://shop.example"] });

      expect(await verify({ clientData }, party)).toEqual(failure("cross_origin", CLIENT_DATA));
    });

    it("a same-origin response that names an unlisted top origin", async () => {
      const party = createRelyingParty({ ...OPTIONS, topOrigins: ["https://shop.example"] });
      const clientData = { crossOrigin: false, topOrigin: "https://evil.example" };

      expect(await verify({ clientData }, party)).toEqual(failure("cross_origin", CLIENT_DATA));
    });

    const attestationObject = (value: unknown) => (response: RegistrationResponse) => ({
      ...response,
      response: { ...response.response, attestationObject: value },
    });

    it.each([
      ["missing", undefined],
      ["padded", "oA=="],
      ["not CBOR", encodeBase64Url(Uint8Array.of(0xff))],
      ["an array", encodeBase64Url(encodeCbor([]))],
      [
        "without authenticator data",
        encodeBase64Url(
          encodeCbor(
            new Map<CborKey, CborValue>([
              ["fmt", "none"],
              ["attStmt", new Map()],
            ]),
          ),
        ),
      ],
      [
        "with authenticator data as text",
        encodeBase64Url(
          encodeCbor(
            new Map<CborKey, CborValue>([
              ["fmt", "none"],
              ["attStmt", new Map()],
              ["authData", "x"],
            ]),
          ),
        ),
      ],
      [
        "without a format",
        encodeBase64Url(
          encodeCbor(
            new Map<CborKey, CborValue>([
              ["attStmt", new Map()],
              ["authData", new Uint8Array(37)],
            ]),
          ),
        ),
      ],
      [
        "with a statement that is not a map",
        encodeBase64Url(
          encodeCbor(
            new Map<CborKey, CborValue>([
              ["fmt", "none"],
              ["attStmt", []],
              ["authData", new Uint8Array(37)],
            ]),
          ),
        ),
      ],
    ])("an attestation object %s as malformed", async (_, value) => {
      expect(await verifyResponse(attestationObject(value))).toEqual(failure("malformed", ATTESTATION));
    });

    it("an attestation object over 16 KiB as too large", async () => {
      expect(await verifyResponse(attestationObject(encodeBase64Url(new Uint8Array(16385))))).toEqual(
        failure("too_large", ATTESTATION, { maximum: 16384 }),
      );
    });

    it("authenticator data with a byte after it as malformed", async () => {
      expect(await verify({ extensions: Uint8Array.of(0xa0, 0x00) })).toEqual(failure("malformed", ATTESTATION));
    });

    it("authenticator data for another RP ID", async () => {
      expect(await verify({ rpId: "example.com" })).toEqual(failure("wrong_rp_id", ATTESTATION));
    });

    it("a response without the user present", async () => {
      expect(await verify({ flags: UV })).toEqual(failure("user_not_present", ATTESTATION));
    });

    it.each(["required", undefined] as const)(
      "a response without user verification when it is %s",
      async (userVerification) => {
        const party = createRelyingParty({ ...OPTIONS, ...(userVerification && { userVerification }) });

        expect(await verify({ flags: UP }, party)).toEqual(failure("user_not_verified", ATTESTATION));
      },
    );

    it("a credential backed up without being eligible for backup", async () => {
      expect(await verify({ flags: UP | UV | BS })).toEqual(failure("invalid_flags", ATTESTATION));
    });

    it("an algorithm the relying party did not offer", async () => {
      const party = createRelyingParty({ ...OPTIONS, algorithms: ["ES256"] });

      expect(await verify({ algorithm: "EdDSA" }, party)).toEqual(failure("algorithm_not_offered", ATTESTATION));
    });

    it("an algorithm the package does not support", async () => {
      const es384 = encodeCbor(
        new Map<CborKey, CborValue>([
          [1, 2],
          [3, -35],
          [-1, 2],
          [-2, new Uint8Array(48)],
          [-3, new Uint8Array(48)],
        ]),
      );

      expect(await verify({ publicKey: es384 })).toEqual(failure("unsupported_algorithm", ATTESTATION));
    });

    it("an Ed25519 key labeled ES256", async () => {
      const key = await testKey("Ed25519");
      const mislabeled = encodeCbor(
        new Map<CborKey, CborValue>([
          [1, 1],
          [3, -7],
          [-1, 6],
          [-2, key.cose.slice(-32)],
        ]),
      );

      expect(await verify({ publicKey: mislabeled })).toEqual(failure("invalid_key", ATTESTATION));
    });

    it("a key that is not a COSE map", async () => {
      expect(await verify({ publicKey: encodeCbor([1, 2]) })).toEqual(failure("invalid_key", ATTESTATION));
    });

    it("an ES256 point off the curve", async () => {
      const offCurve = encodeCbor(
        new Map<CborKey, CborValue>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, new Uint8Array(32).fill(1)],
          [-3, new Uint8Array(32).fill(1)],
        ]),
      );

      expect(await verify({ publicKey: offCurve })).toEqual(failure("invalid_key", ATTESTATION));
    });

    it("an attestation format outside WebAuthn's registry", async () => {
      expect(await verify({ format: "custom" })).toEqual(failure("unsupported_attestation", ATTESTATION));
    });

    it("a none attestation with a statement as malformed", async () => {
      expect(await verify({ statement: new Map<CborKey, CborValue>([["sig", Uint8Array.of(1)]]) })).toEqual(
        failure("malformed", ATTESTATION),
      );
    });

    it("never puts response values in a failure", async () => {
      const { challenge } = start();
      const results = await Promise.all([
        verify({ clientData: { origin: "https://leak.example" } }),
        verify({ clientData: { challenge: "bGVha2VkLWNoYWxsZW5nZS12YWx1ZQ" } }),
        verifyResponse((response) => ({ ...response, id: "bGVha2VkLWlk" })),
      ]);
      const serialized = JSON.stringify(results);

      expect(results.every((result) => !result.ok)).toBe(true);
      for (const value of ["leak.example", "bGVha2VkLWNoYWxsZW5nZS12YWx1ZQ", "bGVha2VkLWlk", challenge, USER.id]) {
        expect(serialized).not.toContain(value);
      }
    });
  });

  it.each([
    ["no expectations", undefined],
    ["no challenge", { userHandle: USER.id }],
    ["a challenge under 16 bytes", { challenge: encodeBase64Url(new Uint8Array(15)), userHandle: USER.id }],
    ["a padded challenge", { challenge: `${encodeBase64Url(new Uint8Array(32))}=`, userHandle: USER.id }],
    ["no user handle", { challenge: encodeBase64Url(new Uint8Array(32)) }],
    [
      "a user handle over 64 bytes",
      { challenge: encodeBase64Url(new Uint8Array(32)), userHandle: encodeBase64Url(new Uint8Array(65)) },
    ],
  ])("rejects with a TypeError for %s, a mistake in the calling code", async (_, expected) => {
    const response = await register({ challenge: start().challenge });

    await expect(rp.verifyRegistration(response, expected as never)).rejects.toThrow(TypeError);
  });
});
