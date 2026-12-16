import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { describe, expect, it } from "vitest";

import { createRelyingParty, type CredentialRecord, type WebAuthnAlgorithm } from "../../src";
import { decodeBase64Url, encodeBase64Url } from "../../src/encoding/base64url";
import {
  type AuthenticationInput,
  authenticate,
  BE,
  BS,
  ORIGIN,
  register,
  type RegistrationInput,
  RP_ID,
  UP,
  USER_HANDLE,
  UV,
} from "../../src/test-support/authenticator";
import { createAuthenticator } from "../../src/testing";
import { KEY_GENERATION } from "../../src/testing/keys";

// Cross-checks against @simplewebauthn/server, the library most relying parties in JavaScript use: what it
// accepts is accepted here and the reverse, both refuse the same broken responses, and the places they
// deliberately differ are pinned below, so a change on either side shows up here.

const ALGORITHMS = ["ES256", "EdDSA", "RS256"] as const;
const rp = createRelyingParty({ id: RP_ID, name: "Example", origins: [ORIGIN], algorithms: [...ALGORITHMS] });
const CHALLENGE = encodeBase64Url(Uint8Array.from({ length: 32 }, (_, index) => index));

// SimpleWebAuthn throws for most refusals and returns `verified: false` for a few, such as a bad signature.
async function accepts(verify: () => Promise<{ readonly verified: boolean }>): Promise<boolean> {
  try {
    return (await verify()).verified;
  } catch {
    return false;
  }
}

function theirRegistration(response: unknown, challenge = CHALLENGE) {
  return verifyRegistrationResponse({
    response: response as RegistrationResponseJSON,
    expectedChallenge: challenge,
    expectedOrigin: ORIGIN,
    expectedRPID: RP_ID,
    requireUserVerification: true,
  });
}

function theirAuthentication(response: unknown, credential: CredentialRecord, challenge = CHALLENGE) {
  return verifyAuthenticationResponse({
    response: response as AuthenticationResponseJSON,
    expectedChallenge: challenge,
    expectedOrigin: ORIGIN,
    expectedRPID: RP_ID,
    credential: {
      id: credential.id,
      publicKey: decodeBase64Url(credential.publicKey, 4096) as Uint8Array<ArrayBuffer>,
      counter: credential.signCount,
    },
    requireUserVerification: true,
  });
}

async function registered(algorithm: WebAuthnAlgorithm = "ES256", input: Partial<RegistrationInput> = {}) {
  const result = await rp.verifyRegistration(await register({ challenge: CHALLENGE, algorithm, ...input }), {
    challenge: CHALLENGE,
    userHandle: USER_HANDLE,
  });
  if (!result.ok) {
    throw new Error(`registration refused: ${result.error.issues[0].code}`);
  }
  return result.value.credential;
}

describe("interop with @simplewebauthn/server", () => {
  describe("both accept", () => {
    it.each(ALGORITHMS)("a %s registration, and read the same credential from it", async (algorithm) => {
      const response = await register({ challenge: CHALLENGE, algorithm, flags: UP | UV | BE | BS });
      const ours = await rp.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE });
      const theirs = await theirRegistration(response);

      if (!ours.ok || !theirs.verified) {
        throw new Error("a registration was refused");
      }
      const { credential } = ours.value;
      const info = theirs.registrationInfo;
      expect(credential.id).toBe(info.credential.id);
      expect(credential.publicKey).toBe(encodeBase64Url(info.credential.publicKey));
      expect(credential.signCount).toBe(info.credential.counter);
      expect(credential.aaguid).toBe(info.aaguid);
      expect(credential.attestationFormat).toBe(info.fmt);
      expect(credential.uvInitialized).toBe(info.userVerified);
      expect(credential.backupEligible).toBe(info.credentialDeviceType === "multiDevice");
      expect(credential.backupState).toBe(info.credentialBackedUp);
    });

    it.each(ALGORITHMS)("a %s sign-in, each checking it with the record the other made", async (algorithm) => {
      const credential = await registered(algorithm);
      const response = await authenticate({ challenge: CHALLENGE, algorithm, signCount: 7 });

      const ours = await rp.verifyAuthentication(response, { challenge: CHALLENGE, credential });
      const theirs = await theirAuthentication(response, credential);

      expect(ours).toMatchObject({ ok: true, value: { userVerified: true, credential: { signCount: 7 } } });
      expect(theirs).toMatchObject({ verified: true, authenticationInfo: { newCounter: 7, userVerified: true } });
    });

    it("the software authenticator's responses to SimpleWebAuthn's options", async () => {
      const authenticator = createAuthenticator({ origin: ORIGIN, counter: true });
      const creation = await generateRegistrationOptions({
        rpName: "Example",
        rpID: RP_ID,
        userName: "user@example.com",
        challenge: decodeBase64Url(CHALLENGE, 64) as Uint8Array<ArrayBuffer>,
      });
      const registration = await authenticator.register(creation as never);
      const verified = await theirRegistration(registration);
      if (!verified.verified) {
        throw new Error("registration refused");
      }

      const request = await generateAuthenticationOptions({
        rpID: RP_ID,
        challenge: decodeBase64Url(CHALLENGE, 64) as Uint8Array<ArrayBuffer>,
      });
      // The software authenticator takes this package's options, which always list allowCredentials.
      const signIn = await authenticator.signIn({
        ...request,
        allowCredentials: request.allowCredentials ?? [],
      } as never);
      const { credential } = verified.registrationInfo;
      await expect(
        verifyAuthenticationResponse({
          response: signIn,
          expectedChallenge: CHALLENGE,
          expectedOrigin: ORIGIN,
          expectedRPID: RP_ID,
          credential,
        }),
      ).resolves.toMatchObject({ verified: true, authenticationInfo: { newCounter: 2 } });
    });
  });

  describe("both refuse", () => {
    const registrations: readonly [string, Partial<RegistrationInput>, string?][] = [
      ["a sign-in's client data", { clientData: { type: "webauthn.get" } }],
      ["another challenge", {}, encodeBase64Url(new Uint8Array(32))],
      ["an origin with a trailing slash", { clientData: { origin: `${ORIGIN}/` } }],
      ["an origin on http:", { clientData: { origin: "http://id.example.com" } }],
      ["an origin on a subdomain", { clientData: { origin: "https://evil.id.example.com" } }],
      ["an unlisted top origin", { clientData: { crossOrigin: true, topOrigin: "https://evil.example" } }],
      ["another RP ID", { rpId: "example.com" }],
      ["no user presence", { flags: UV }],
      ["no user verification", { flags: UP }],
      ["backup state without eligibility", { flags: UP | UV | BS }],
      ["an attestation format outside the registry", { format: "x-custom" }],
    ];

    it.each(registrations)("a registration with %s", async (_, input, challenge = CHALLENGE) => {
      const response = await register({ challenge, ...input });

      const ours = await rp.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE });
      expect(ours.ok).toBe(false);
      expect(await accepts(() => theirRegistration(response))).toBe(false);
    });

    const otherKey = async () =>
      ((await crypto.subtle.generateKey(KEY_GENERATION.ES256, false, ["sign", "verify"])) as CryptoKeyPair).privateKey;

    const signIns: readonly [string, () => Promise<Partial<AuthenticationInput>>, Partial<CredentialRecord>?][] = [
      ["a registration's client data", async () => ({ clientData: { type: "webauthn.create" } })],
      ["another challenge", async () => ({ challenge: encodeBase64Url(new Uint8Array(32)) })],
      ["another origin", async () => ({ clientData: { origin: "https://example.org" } })],
      ["another RP ID", async () => ({ rpId: "example.com" })],
      ["no user presence", async () => ({ flags: UV })],
      ["no user verification", async () => ({ flags: UP })],
      ["backup state without eligibility", async () => ({ flags: UP | UV | BS })],
      ["a signature from another key", async () => ({ privateKey: await otherKey() })],
      ["a signature with one byte changed", async () => ({ editSignature: flipLast })],
      ["a counter going back", async () => ({ signCount: 4 }), { signCount: 5 }],
      ["a counter that repeats", async () => ({ signCount: 5 }), { signCount: 5 }],
      ["a counter that drops to zero", async () => ({ signCount: 0 }), { signCount: 5 }],
    ];

    it.each(signIns)("a sign-in with %s", async (_, input, stored = {}) => {
      const credential = { ...(await registered()), ...stored };
      const response = await authenticate({ challenge: CHALLENGE, ...(await input()) });

      expect((await rp.verifyAuthentication(response, { challenge: CHALLENGE, credential })).ok).toBe(false);
      expect(await accepts(() => theirAuthentication(response, credential))).toBe(false);
    });
  });

  // Each difference is a choice this package made on purpose; the test names say which side refuses.
  describe("differ on purpose", () => {
    it("a cross-origin response with no top origin is refused here and accepted there", async () => {
      // Safari sends crossOrigin without topOrigin, which SimpleWebAuthn lets through; here the top-level page
      // must be one the caller listed (scope, "Cross-origin calls").
      const response = await register({ challenge: CHALLENGE, clientData: { crossOrigin: true } });

      expect(await rp.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE })).toMatchObject({
        ok: false,
        error: { issues: [{ code: "cross_origin" }] },
      });
      expect(await accepts(() => theirRegistration(response))).toBe(true);
    });

    it("a registration whose rawId is not the attested credential is refused here and accepted there", async () => {
      // SimpleWebAuthn records the credential ID from the authenticator data and does not compare rawId with it.
      const response = await register({ challenge: CHALLENGE });
      const other = encodeBase64Url(new Uint8Array(16));
      const changed = { ...response, id: other, rawId: other };

      expect((await rp.verifyRegistration(changed, { challenge: CHALLENGE, userHandle: USER_HANDLE })).ok).toBe(false);
      expect(await accepts(() => theirRegistration(changed))).toBe(true);
    });

    it("an attestation statement is recorded here and verified there", async () => {
      // Decision 3: passkeys are accepted from any authenticator, so a statement's contents are not checked.
      const response = await register({ challenge: CHALLENGE, format: "packed", statement: new Map([["alg", -7]]) });

      expect(await rp.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE })).toMatchObject({
        ok: true,
        value: { credential: { attestationFormat: "packed" } },
      });
      expect(await accepts(() => theirRegistration(response))).toBe(false);
    });

    it("a credential that stops being backup eligible is refused here and accepted there", async () => {
      const credential = await registered("ES256", { flags: UP | UV | BE });
      const response = await authenticate({ challenge: CHALLENGE, flags: UP | UV });

      expect(await rp.verifyAuthentication(response, { challenge: CHALLENGE, credential })).toMatchObject({
        ok: false,
        error: { issues: [{ code: "backup_eligibility_changed" }] },
      });
      expect(await accepts(() => theirAuthentication(response, credential))).toBe(true);
    });

    it("an Ed25519 key under its fully specified algorithm (-19) is accepted here only", async () => {
      const party = createRelyingParty({ id: RP_ID, name: "Example", origins: [ORIGIN], algorithms: ["Ed25519"] });
      const response = await register({ challenge: CHALLENGE, algorithm: "Ed25519" });

      expect((await party.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE })).ok).toBe(
        true,
      );
      expect(await accepts(() => theirRegistration(response))).toBe(false);
    });

    it("a top origin in a same-origin response is ignored here and refused there", async () => {
      // A browser sets topOrigin only with crossOrigin: true (WebAuthn Level 3, §5.8.1).
      const response = await register({
        challenge: CHALLENGE,
        clientData: { crossOrigin: false, topOrigin: "https://evil.example" },
      });

      expect((await rp.verifyRegistration(response, { challenge: CHALLENGE, userHandle: USER_HANDLE })).ok).toBe(true);
      expect(await accepts(() => theirRegistration(response))).toBe(false);
    });
  });
});

function flipLast(signature: Uint8Array): Uint8Array {
  const changed = signature.slice();
  changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 0x01;
  return changed;
}
