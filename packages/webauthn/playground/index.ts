// Records a registration and a sign-in from a real authenticator as a test fixture. The relying party runs in
// the page, so nothing leaves the machine except the fixture the debug server writes into the tests.
import { createRelyingParty, createUserHandle } from "@codenhub/webauthn";
import type { WebAuthnAlgorithm, WebAuthnResult } from "@codenhub/webauthn";

const ALGORITHMS: readonly WebAuthnAlgorithm[] = ["EdDSA", "ES256", "RS256", "Ed25519"];
const USER_VERIFICATION = "preferred";
const RESIDENT_KEY = "preferred";

const form = document.querySelector<HTMLFormElement>("#recorder")!;
const nameInput = document.querySelector<HTMLInputElement>("#name")!;
const descriptionInput = document.querySelector<HTMLInputElement>("#description")!;
const firstSelect = document.querySelector<HTMLSelectElement>("#first")!;
const output = document.querySelector<HTMLPreElement>("#output")!;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void submit();
});

async function submit(): Promise<void> {
  const button = form.querySelector("button")!;
  button.disabled = true;
  try {
    await record();
  } catch (error) {
    show(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
  } finally {
    button.disabled = false;
  }
}

async function record(): Promise<void> {
  const first = firstSelect.value as WebAuthnAlgorithm;
  const algorithms = [first, ...ALGORITHMS.filter((algorithm) => algorithm !== first)];
  const party = createRelyingParty({
    id: location.hostname,
    name: "WebAuthn recorder",
    origins: [location.origin],
    userVerification: USER_VERIFICATION,
    residentKey: RESIDENT_KEY,
    algorithms,
  });

  // A fresh random handle and fixed names: nothing in the fixture can point to a person.
  const userHandle = createUserHandle();
  const creation = party.registrationOptions({
    user: { id: userHandle, name: "webauthn-fixture", displayName: "WebAuthn fixture" },
  });
  show("Registering: follow the browser's prompt.");
  const created = await navigator.credentials.create({
    // Cast: the DOM types take mutable arrays, and this package's options are frozen; the browser only reads them.
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
      creation.options as PublicKeyCredentialCreationOptionsJSON,
    ),
  });
  const registrationResponse = toJSON(created);
  const registration = await party.verifyRegistration(registrationResponse, {
    challenge: creation.challenge,
    userHandle,
  });

  let authentication: Fixture["authentication"] = null;
  let signIn: WebAuthnResult<unknown> | undefined;
  if (registration.ok) {
    const { credential } = registration.value;
    const request = party.authenticationOptions({
      allow: [{ id: credential.id, transports: credential.transports }],
    });
    show("Signing in: follow the browser's prompt again.");
    const got = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(
        request.options as PublicKeyCredentialRequestOptionsJSON,
      ),
    });
    const authenticationResponse = toJSON(got);
    signIn = await party.verifyAuthentication(authenticationResponse, {
      challenge: request.challenge,
      credential,
      userHandle,
    });
    authentication = { challenge: request.challenge, response: authenticationResponse };
  }

  const fixture: Fixture = {
    name: nameInput.value,
    description: descriptionInput.value,
    recorded: new Date().toISOString().slice(0, 7),
    userAgent: navigator.userAgent,
    rp: {
      id: party.id,
      origin: location.origin,
      algorithms,
      userVerification: USER_VERIFICATION,
      residentKey: RESIDENT_KEY,
    },
    registration: { challenge: creation.challenge, userHandle, response: registrationResponse },
    authentication,
  };

  const saved = await save(fixture);
  show(
    [
      `Registration: ${verdict(registration)}`,
      `Sign-in: ${signIn === undefined ? "not tried" : verdict(signIn)}`,
      saved.text,
      registration.ok
        ? `Algorithm ${registration.value.credential.algorithm}, format ${registration.value.credential.attestationFormat}, AAGUID ${registration.value.credential.aaguid}.`
        : "",
      saved.ok
        ? "Delete the passkey from the device now: the fixture keeps everything the tests need."
        : "Nothing was saved: delete the passkey just made, and record again under another name.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

/** What the debug server saves, and `tests/integration/recorded.test.ts` replays. */
interface Fixture {
  readonly name: string;
  readonly description: string;
  readonly recorded: string;
  readonly userAgent: string;
  readonly rp: {
    readonly id: string;
    readonly origin: string;
    readonly algorithms: readonly WebAuthnAlgorithm[];
    readonly userVerification: typeof USER_VERIFICATION;
    readonly residentKey: typeof RESIDENT_KEY;
  };
  readonly registration: { readonly challenge: string; readonly userHandle: string; readonly response: unknown };
  readonly authentication: { readonly challenge: string; readonly response: unknown } | null;
}

function toJSON(credential: Credential | null): unknown {
  if (!(credential instanceof PublicKeyCredential)) {
    throw new TypeError("The browser returned no public key credential.");
  }
  return credential.toJSON();
}

function verdict(result: WebAuthnResult<unknown>): string {
  if (result.ok) {
    return "accepted";
  }
  const issues = result.error.issues.map((issue) => `${issue.code} at ${issue.path?.join(".") || "(root)"}`);
  return `refused (${issues.join(", ")}): a real response this package refuses is a finding, so report it`;
}

async function save(fixture: Fixture): Promise<{ readonly ok: boolean; readonly text: string }> {
  const response = await fetch(`/__fixtures/${fixture.name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fixture),
  });
  const text = await response.text();
  return { ok: response.ok, text: response.ok ? `Saved ${text}.` : `Not saved (${response.status}): ${text}` };
}

function show(text: string): void {
  output.textContent = text;
}
