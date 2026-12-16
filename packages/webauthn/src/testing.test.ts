import { describe, expect, it } from "vitest";

import { createRelyingParty, createUserHandle } from "./index";
import { createAuthenticator } from "./testing";

const OPTIONS = { id: "id.example.com", name: "Example", origins: ["https://id.example.com"] };
const rp = createRelyingParty(OPTIONS);
const user = { id: createUserHandle(), name: "ada@example.com", displayName: "Ada" };

async function registered(authenticator = createAuthenticator(), party = rp) {
  const { options, challenge } = party.registrationOptions({ user });
  const result = await party.verifyRegistration(await authenticator.register(options), {
    challenge,
    userHandle: user.id,
  });
  if (!result.ok) {
    throw new Error(`registration failed: ${result.error.issues[0].code}`);
  }
  return result.value.credential;
}

async function signIn(authenticator: ReturnType<typeof createAuthenticator>, credential: unknown, party = rp) {
  const { options, challenge } = party.authenticationOptions();
  return party.verifyAuthentication(await authenticator.signIn(options), {
    challenge,
    credential: credential as never,
    userHandle: null,
  });
}

describe("createAuthenticator", () => {
  it.each(["ES256", "EdDSA", "Ed25519", "RS256"] as const)("registers and signs in with %s", async (algorithm) => {
    const party = createRelyingParty({ ...OPTIONS, algorithms: [algorithm] });
    const authenticator = createAuthenticator({ algorithms: [algorithm] });
    const credential = await registered(authenticator, party);
    const result = await signIn(authenticator, credential, party);

    expect(credential.algorithm).toBe({ ES256: -7, EdDSA: -8, Ed25519: -19, RS256: -257 }[algorithm]);
    expect(result).toEqual({ ok: true, value: { credential, userVerified: true } });
  });

  it("makes a passkey by default: discoverable, verified, no counter, not synced", async () => {
    const authenticator = createAuthenticator();
    const { options } = rp.registrationOptions({ user });
    const response = await authenticator.register(options);
    const credential = await registered(authenticator);

    expect(response.clientExtensionResults).toEqual({ credProps: { rk: true } });
    expect(response.response.transports).toEqual(["internal", "hybrid"]);
    expect(credential).toMatchObject({
      algorithm: -8,
      signCount: 0,
      uvInitialized: true,
      backupEligible: false,
      backupState: false,
      aaguid: "00000000-0000-0000-0000-000000000000",
      attestationFormat: "none",
    });
  });

  it("takes the first offered algorithm it supports", async () => {
    const party = createRelyingParty({ ...OPTIONS, algorithms: ["RS256", "ES256"] });

    expect((await registered(createAuthenticator({ algorithms: ["ES256", "RS256"] }), party)).algorithm).toBe(-257);
  });

  it("makes synced passkeys", async () => {
    const credential = await registered(createAuthenticator({ synced: true }));

    expect(credential).toMatchObject({ backupEligible: true, backupState: true });
  });

  it("counts its signatures when it keeps a counter", async () => {
    const authenticator = createAuthenticator({ counter: true });
    const credential = await registered(authenticator);
    const first = await signIn(authenticator, credential);
    const second = await signIn(authenticator, first.ok && first.value.credential);

    expect(credential.signCount).toBe(1);
    expect(second.ok && second.value.credential.signCount).toBe(3);
    // Replaying the first sign-in's record: the counter has moved on, so a clone holding it is caught.
    expect(await signIn(authenticator, { ...credential, signCount: 5 })).toEqual({
      ok: false,
      error: { issues: [{ code: "counter_regressed", path: ["response", "authenticatorData"] }] },
    });
  });

  it("leaves the user unverified when it does not verify users", async () => {
    const authenticator = createAuthenticator({ verifiesUser: false });
    const { options, challenge } = rp.registrationOptions({ user });

    expect(
      await rp.verifyRegistration(await authenticator.register(options), { challenge, userHandle: user.id }),
    ).toEqual({
      ok: false,
      error: { issues: [{ code: "user_not_verified", path: ["response", "attestationObject"] }] },
    });
  });

  it("reports the origin it is given", async () => {
    const authenticator = createAuthenticator({ origin: "https://evil.example" });
    const { options, challenge } = rp.registrationOptions({ user });
    const result = await rp.verifyRegistration(await authenticator.register(options), {
      challenge,
      userHandle: user.id,
    });

    expect(result.ok || result.error.issues[0].code).toBe("wrong_origin");
  });

  it("signs in with the allowed credential", async () => {
    const authenticator = createAuthenticator();
    const first = await registered(authenticator);
    await registered(authenticator);
    const { options, challenge } = rp.authenticationOptions({ allow: [first] });
    const response = await authenticator.signIn(options);

    expect(response.id).toBe(first.id);
    expect((await rp.verifyAuthentication(response, { challenge, credential: first, userHandle: user.id })).ok).toBe(
      true,
    );
  });

  describe("with discoverable: false", () => {
    // A security key used as a second factor: the credential is not stored on the authenticator, so it signs
    // in only when the options list it, and the response carries no user handle.
    const secondFactor = createRelyingParty({ ...OPTIONS, residentKey: "discouraged" });

    it("reports a credential that is not discoverable", async () => {
      const authenticator = createAuthenticator({ discoverable: false });
      const { options, challenge } = secondFactor.registrationOptions({ user });
      const result = await secondFactor.verifyRegistration(await authenticator.register(options), {
        challenge,
        userHandle: user.id,
      });

      expect(result.ok && result.value.discoverable).toBe(false);
    });

    it("signs in a known user without a user handle", async () => {
      const authenticator = createAuthenticator({ discoverable: false });
      const credential = await registered(authenticator, secondFactor);
      const { options, challenge } = secondFactor.authenticationOptions({ allow: [credential] });
      const response = await authenticator.signIn(options);

      expect(response.response).not.toHaveProperty("userHandle");
      expect(await secondFactor.verifyAuthentication(response, { challenge, credential, userHandle: user.id })).toEqual(
        { ok: true, value: { credential, userVerified: true } },
      );
    });

    it("refuses a discoverable sign-in, as a browser finds no credential to offer", async () => {
      const authenticator = createAuthenticator({ discoverable: false });
      await registered(authenticator, secondFactor);

      await expect(authenticator.signIn(secondFactor.authenticationOptions().options)).rejects.toMatchObject({
        name: "NotAllowedError",
      });
    });
  });

  it("signs in with its newest credential in a discoverable sign-in", async () => {
    const authenticator = createAuthenticator();
    await registered(authenticator);
    const newest = await registered(authenticator);

    expect((await authenticator.signIn(rp.authenticationOptions().options)).id).toBe(newest.id);
  });

  it("takes options that leave out the credential lists, as the browser does", async () => {
    const authenticator = createAuthenticator();
    const creation = { ...rp.registrationOptions({ user }).options, excludeCredentials: undefined };
    const registration = await authenticator.register(creation);
    const request = { ...rp.authenticationOptions().options, allowCredentials: undefined };

    expect((await authenticator.signIn(request)).id).toBe(registration.id);
  });

  it("refuses to register a second credential the options exclude", async () => {
    const authenticator = createAuthenticator();
    const credential = await registered(authenticator);
    const { options } = rp.registrationOptions({ user, exclude: [credential] });

    await expect(authenticator.register(options)).rejects.toMatchObject({ name: "InvalidStateError" });
  });

  it("refuses options that offer none of its algorithms", async () => {
    const { options } = rp.registrationOptions({ user });

    await expect(
      createAuthenticator({ algorithms: ["ES256"] }).register({ ...options, pubKeyCredParams: [] }),
    ).rejects.toMatchObject({ name: "NotSupportedError", message: expect.stringContaining("none of the offered") });
  });

  it("refuses to sign in without a credential the options allow", async () => {
    const authenticator = createAuthenticator();
    await registered(authenticator);

    await expect(
      authenticator.signIn(rp.authenticationOptions({ allow: [{ id: "AQID" }] }).options),
    ).rejects.toMatchObject({
      name: "NotAllowedError",
    });
    await expect(
      authenticator.signIn({ ...rp.authenticationOptions().options, rpId: "other.example" }),
    ).rejects.toMatchObject({ name: "NotAllowedError" });
  });
});
