import type * as webauthn from "../dist/index.js";
import type * as testing from "../dist/testing.js";
import type { SPEC_VECTORS } from "./integration/fixtures/spec-vectors";

/*
 * Checks that run against the built package in each runtime the tests cover besides Node.js, which runs
 * the unit tests on the source. Each runtime brings its own Web Crypto, so the same calls are made in each
 * and must give the same answer there.
 *
 * The modules are given to each check rather than imported, so this file imports nothing at run time: the
 * worker loads it beside the built package and the fixtures, and passes them in.
 */

export type Modules = {
  readonly webauthn: typeof webauthn;
  readonly testing: typeof testing;
  readonly vectors: typeof SPEC_VECTORS;
};

type Scenario = (modules: Modules) => Promise<void>;

const ALGORITHMS = ["ES256", "EdDSA", "Ed25519", "RS256"] as const;
type Algorithm = (typeof ALGORITHMS)[number];

const RP_ID = "id.example.com";
const user = (webauthn: Modules["webauthn"]) => ({
  id: webauthn.createUserHandle(),
  name: "user@example.com",
  displayName: "User",
});

function check(condition: boolean, what: string, actual: unknown): void {
  if (!condition) {
    throw new Error(`${what}: ${JSON.stringify(actual)}`);
  }
}

function relyingParty({ webauthn }: Modules, algorithm: Algorithm) {
  return webauthn.createRelyingParty({
    id: RP_ID,
    name: "Example",
    origins: [`https://${RP_ID}`],
    algorithms: [algorithm],
  });
}

async function register(modules: Modules, algorithm: Algorithm, authenticator: testing.Authenticator) {
  const rp = relyingParty(modules, algorithm);
  const owner = user(modules.webauthn);
  const { options, challenge } = rp.registrationOptions({ user: owner });
  const result = await rp.verifyRegistration(await authenticator.register(options), {
    challenge,
    userHandle: owner.id,
  });
  check(result.ok, `${algorithm} registration`, result);
  return (result as webauthn.WebAuthnOk<webauthn.Registration>).value.credential;
}

function registersAndSignsIn(algorithm: Algorithm): Scenario {
  return async (modules) => {
    const rp = relyingParty(modules, algorithm);
    const authenticator = modules.testing.createAuthenticator({
      algorithms: [algorithm],
      counter: true,
    });
    const credential = await register(modules, algorithm, authenticator);
    const { options, challenge } = rp.authenticationOptions({
      allow: [credential],
    });
    const result = await rp.verifyAuthentication(await authenticator.signIn(options), {
      challenge,
      credential,
      userHandle: credential.userHandle,
    });
    check(result.ok && result.value.credential.signCount === 2, `${algorithm} sign-in`, result);
  };
}

// The record names another credential's key, so the signature is a valid one from the wrong key.
function refusesAnotherKey(algorithm: Algorithm): Scenario {
  return async (modules) => {
    const rp = relyingParty(modules, algorithm);
    const authenticator = modules.testing.createAuthenticator({
      algorithms: [algorithm],
    });
    const credential = await register(modules, algorithm, authenticator);
    const other = await register(modules, algorithm, modules.testing.createAuthenticator({ algorithms: [algorithm] }));
    const { options, challenge } = rp.authenticationOptions({
      allow: [credential],
    });
    const result = await rp.verifyAuthentication(await authenticator.signIn(options), {
      challenge,
      credential: { ...credential, publicKey: other.publicKey },
      userHandle: credential.userHandle,
    });
    check(!result.ok && result.error.issues[0].code === "bad_signature", `${algorithm} wrong key`, result);
  };
}

// An RSA key with an exponent the package accepts but a runtime's Web Crypto may refuse, such as 65539,
// which workerd does not import. Untrusted key material must give a result there, never an exception.
async function refusesOrAcceptsUnusualExponent(modules: Modules): Promise<void> {
  const rp = relyingParty(modules, "RS256");
  const owner = user(modules.webauthn);
  const { options, challenge } = rp.registrationOptions({ user: owner });
  const response = await modules.testing.createAuthenticator({ algorithms: ["RS256"] }).register(options);
  const object = fromBase64Url(response.response.attestationObject);
  // The COSE key's exponent, label -2 (0x21), is 65537 as a 3-byte string (0x43 01 00 01); 65539 keeps the length.
  const at = findBytes(object, [0x21, 0x43, 0x01, 0x00, 0x01]);
  check(at !== -1, "RS256 exponent found", at);
  object[at + 4] = 0x03;
  const result = await rp.verifyRegistration(
    {
      ...response,
      response: {
        ...response.response,
        attestationObject: toBase64Url(object),
      },
    },
    { challenge, userHandle: owner.id },
  );
  check(result.ok || result.error.issues[0].code === "invalid_key", "RS256 exponent 65539", result);
}

function findBytes(haystack: Uint8Array, needle: readonly number[]): number {
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    if (needle.every((byte, offset) => haystack[start + offset] === byte)) {
      return start;
    }
  }
  return -1;
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function base64url(hex: string): string {
  const bytes = hex.match(/../g) ?? [];
  const binary = String.fromCharCode(...bytes.map((pair) => Number.parseInt(pair, 16)));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

// A WebAuthn Level 3 test vector, whose signatures were made outside this runtime.
function specVector(name: "none-es256" | "packed-rs256" | "packed-eddsa"): Scenario {
  return async ({ webauthn, vectors }) => {
    const { registration, authentication } = vectors[name];
    const rp = webauthn.createRelyingParty({
      id: "example.org",
      name: "Example",
      origins: ["https://example.org"],
      userVerification: "preferred",
    });
    const id = base64url(registration.credentialId);
    const registered = await rp.verifyRegistration(
      {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: base64url(registration.clientDataJSON),
          attestationObject: base64url(registration.attestationObject),
        },
        clientExtensionResults: {},
      },
      {
        challenge: base64url(registration.challenge),
        userHandle: webauthn.createUserHandle(),
      },
    );
    check(registered.ok, `${name} registration`, registered);
    const { credential } = (registered as webauthn.WebAuthnOk<webauthn.Registration>).value;
    const signedIn = await rp.verifyAuthentication(
      {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: base64url(authentication.clientDataJSON),
          authenticatorData: base64url(authentication.authenticatorData),
          signature: base64url(authentication.signature),
        },
        clientExtensionResults: {},
      },
      {
        challenge: base64url(authentication.challenge),
        credential,
        userHandle: credential.userHandle,
      },
    );
    check(signedIn.ok, `${name} sign-in`, signedIn);
  };
}

export const scenarios: Record<string, Scenario> = {
  ...Object.fromEntries(ALGORITHMS.map((alg) => [`${alg} registration and sign-in`, registersAndSignsIn(alg)])),
  ...Object.fromEntries(ALGORITHMS.map((alg) => [`${alg} signature from another key`, refusesAnotherKey(alg)])),
  "spec vector none-es256": specVector("none-es256"),
  "spec vector packed-rs256": specVector("packed-rs256"),
  "spec vector packed-eddsa": specVector("packed-eddsa"),
  "RS256 key with an exponent the runtime may refuse": refusesOrAcceptsUnusualExponent,
};

export async function runScenario(modules: Modules, name: string): Promise<string> {
  const scenario = scenarios[name];
  if (scenario === undefined) {
    return `unknown scenario: ${name}`;
  }
  try {
    await scenario(modules);
    return "ok";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
}
