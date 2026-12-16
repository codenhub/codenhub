import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createRelyingParty, type ResidentKey, type UserVerification, type WebAuthnAlgorithm } from "../../src";

// Responses recorded from real authenticators with the recorder page (`pnpm hub debug webauthn`). Each one
// replays against a relying party built from the settings it was recorded with.
interface Fixture {
  readonly name: string;
  readonly description: string;
  readonly rp: {
    readonly id: string;
    readonly origin: string;
    readonly algorithms: readonly WebAuthnAlgorithm[];
    readonly userVerification: UserVerification;
    readonly residentKey: ResidentKey;
  };
  readonly registration: { readonly challenge: string; readonly userHandle: string; readonly response: unknown };
  readonly authentication: { readonly challenge: string; readonly response: unknown } | null;
}

const DIRECTORY = join(import.meta.dirname, "fixtures", "recorded");

function readFiles(): string[] {
  try {
    return readdirSync(DIRECTORY)
      .filter((file) => file.endsWith(".json"))
      .toSorted();
  } catch {
    // No fixture is recorded yet.
    return [];
  }
}

const FILES = readFiles();
const FIXTURES = FILES.map((file) => JSON.parse(readFileSync(join(DIRECTORY, file), "utf8")) as Fixture);

describe("recorded responses", () => {
  it("names each fixture after its file", () => {
    expect(FIXTURES.map((fixture) => `${fixture.name}.json`)).toStrictEqual(FILES);
  });

  it.each(FIXTURES.map((fixture) => [fixture.name, fixture] as [string, Fixture]))(
    "accepts %s",
    async (_name, fixture) => {
      const party = createRelyingParty({
        id: fixture.rp.id,
        name: "WebAuthn recorder",
        origins: [fixture.rp.origin],
        userVerification: fixture.rp.userVerification,
        residentKey: fixture.rp.residentKey,
        algorithms: fixture.rp.algorithms,
      });
      const { challenge, userHandle, response } = fixture.registration;
      const registration = await party.verifyRegistration(response, { challenge, userHandle });
      expect(registration).toMatchObject({ ok: true });
      if (!registration.ok) {
        return;
      }
      expect(fixture.authentication).not.toBeNull();
      const signIn = await party.verifyAuthentication(fixture.authentication?.response, {
        challenge: fixture.authentication?.challenge ?? "",
        credential: registration.value.credential,
        userHandle,
      });
      expect(signIn).toMatchObject({ ok: true });
    },
  );
});
