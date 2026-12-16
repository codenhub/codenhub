// Registration (WebAuthn Level 3 §7.1): the options the browser takes, and the checks on its response.
import {
  checkAuthenticatorData,
  checkClientData,
  createChallenge,
  type CredentialDescriptorJSON,
  decodeMember,
  equalBytes,
  MAX_USER_HANDLE_BYTES,
  readChallenge,
  readCredentialId,
  readDescriptor,
  requireBase64Url,
  TIMEOUT_MS,
} from "./ceremony";
import type { RelyingPartyConfig } from "./config";
import { encodeBase64Url } from "./encoding/base64url";
import { importCoseKey, readCoseKey } from "./keys/cose-key";
import { MAX_ATTESTATION_OBJECT_BYTES, readAttestationObject } from "./response/attestation-object";
import { readAuthenticatorData } from "./response/authenticator-data";
import { deepFreeze, fail, field, ok } from "./result";
import type { CredentialRecord, ResidentKey, UserVerification, WebAuthnResult } from "./types";

/**
 * Registration options in the JSON form `PublicKeyCredential.parseCreationOptionsFromJSON()` takes. Send
 * them to the browser as they are.
 */
export interface CreationOptionsJSON {
  readonly rp: { readonly id: string; readonly name: string };
  readonly user: { readonly id: string; readonly name: string; readonly displayName: string };
  readonly challenge: string;
  readonly pubKeyCredParams: readonly { readonly type: "public-key"; readonly alg: number }[];
  /** Milliseconds the browser gives the user to finish. */
  readonly timeout: number;
  readonly excludeCredentials: readonly CredentialDescriptorJSON[];
  readonly authenticatorSelection: {
    readonly residentKey: ResidentKey;
    readonly requireResidentKey: boolean;
    readonly userVerification: UserVerification;
  };
  readonly attestation: "none";
  readonly extensions: { readonly credProps: true };
}

/** The account a new credential is registered to. */
export interface RegistrationUser {
  /** The user handle, as base64url: from {@link createUserHandle}, kept on the account and never changed. */
  readonly id: string;
  /** The account's name, such as an email address, which the browser shows to tell accounts apart. */
  readonly name: string;
  /** The name the user goes by, such as "Ada Lovelace"; may be empty. */
  readonly displayName: string;
}

/** What {@link RelyingParty.registrationOptions} takes. */
export interface RegistrationOptionsInput {
  readonly user: RegistrationUser;
  /**
   * The user's credentials already registered, such as their stored {@link CredentialRecord}s, so the browser
   * does not register a second credential on the same authenticator.
   */
  readonly exclude?: readonly { readonly id: string; readonly transports?: readonly string[] }[];
}

/** Registration options to send, and the challenge in them to keep for checking the response. */
export interface RegistrationStart {
  readonly options: CreationOptionsJSON;
  /**
   * The challenge, as base64url. Keep it with the session that asked for it, for one use: pass it to
   * {@link RelyingParty.verifyRegistration} and delete it before checking.
   */
  readonly challenge: string;
}

/** What {@link RelyingParty.verifyRegistration} checks the response against. */
export interface ExpectedRegistration {
  /** The challenge from {@link RegistrationStart.challenge}. */
  readonly challenge: string;
  /** The user handle the options named, recorded in the credential. */
  readonly userHandle: string;
}

/** A verified registration. */
export interface Registration {
  /** The record to store with the user's account. */
  readonly credential: CredentialRecord;
  /**
   * Whether the credential is discoverable, as the browser reported through the `credProps` extension, or
   * undefined when it did not say.
   */
  readonly discoverable: boolean | undefined;
}

const MAX_TRANSPORTS = 8;
const MAX_TRANSPORT_LENGTH = 32;

// The attestation statement formats WebAuthn's IANA registry defines (RFC 8809). Other formats are refused,
// since the specification fails a format the relying party does not know.
const ATTESTATION_FORMATS: ReadonlySet<string> = new Set([
  "packed",
  "tpm",
  "android-key",
  "android-safetynet",
  "fido-u2f",
  "apple",
  "none",
  "compound",
]);

const ATTESTATION_PATH = ["response", "attestationObject"];

export function registrationOptions(config: RelyingPartyConfig, input: RegistrationOptionsInput): RegistrationStart {
  const user = field(input, "user");
  const userId = field(user, "id");
  const name = field(user, "name");
  const displayName = field(user, "displayName");
  requireBase64Url(userId, MAX_USER_HANDLE_BYTES, "user.id must be a user handle from createUserHandle()");
  if (typeof name !== "string" || name.length === 0) {
    throw new TypeError("user.name must be a non-empty string, such as the account's email address");
  }
  if (typeof displayName !== "string") {
    throw new TypeError("user.displayName must be a string, and may be empty");
  }
  const exclude = field(input, "exclude") ?? [];
  if (!Array.isArray(exclude)) {
    throw new TypeError("exclude must be an array of the user's credential records");
  }
  const challenge = createChallenge();
  const options: CreationOptionsJSON = {
    rp: { id: config.id, name: config.name },
    user: { id: userId as string, name, displayName },
    challenge,
    pubKeyCredParams: config.algorithms.map((alg) => ({ type: "public-key", alg })),
    timeout: TIMEOUT_MS,
    excludeCredentials: exclude.map(readDescriptor),
    authenticatorSelection: {
      residentKey: config.residentKey,
      requireResidentKey: config.residentKey === "required",
      userVerification: config.userVerification,
    },
    attestation: "none",
    extensions: { credProps: true },
  };
  return deepFreeze({ options, challenge });
}

function readExpected(expected: unknown): ExpectedRegistration {
  const challenge = readChallenge(
    field(expected, "challenge"),
    "challenge must be the challenge registrationOptions() returned",
  );
  const userHandle = field(expected, "userHandle");
  requireBase64Url(userHandle, MAX_USER_HANDLE_BYTES, "userHandle must be the user handle the options named");
  return { challenge, userHandle: userHandle as string };
}

export async function verifyRegistration(
  config: RelyingPartyConfig,
  response: unknown,
  expectedInput: unknown,
): Promise<WebAuthnResult<Registration>> {
  const expected = readExpected(expectedInput);
  const rawId = readCredentialId(response);
  if (!(rawId instanceof Uint8Array)) {
    return rawId;
  }
  const body = field(response, "response");
  const clientData = checkClientData(config, field(body, "clientDataJSON"), "webauthn.create", expected.challenge);
  if (!(clientData instanceof Uint8Array)) {
    return clientData;
  }

  const attestationBytes = decodeMember(
    field(body, "attestationObject"),
    MAX_ATTESTATION_OBJECT_BYTES,
    ATTESTATION_PATH,
  );
  if (!(attestationBytes instanceof Uint8Array)) {
    return attestationBytes;
  }
  const attestation = readAttestationObject(attestationBytes);
  if (!attestation.ok) {
    return fail("malformed", ATTESTATION_PATH);
  }
  const authData = readAuthenticatorData(attestation.value.authData);
  if (!authData.ok) {
    return fail(authData.reason, ATTESTATION_PATH);
  }
  const refused = await checkAuthenticatorData(config, authData.value, ATTESTATION_PATH);
  if (refused !== undefined) {
    return refused;
  }
  const { flags, signCount, attestedCredential } = authData.value;
  if (attestedCredential === undefined) {
    return fail("malformed", ATTESTATION_PATH);
  }
  if (!equalBytes(attestedCredential.credentialId, rawId)) {
    return fail("credential_id_mismatch", ["rawId"]);
  }

  const key = readCoseKey(attestedCredential.publicKey);
  if (!key.ok) {
    return fail(key.reason === "unsupported_algorithm" ? "unsupported_algorithm" : "invalid_key", ATTESTATION_PATH);
  }
  if (!config.algorithms.includes(key.value.algorithm)) {
    return fail("algorithm_not_offered", ATTESTATION_PATH);
  }
  const imported = await importCoseKey(key.value);
  if (!imported.ok) {
    return fail("invalid_key", ATTESTATION_PATH);
  }

  // Decision 3: a statement is recorded, not verified, so any authenticator is accepted, as passkeys intend.
  const { format, statement } = attestation.value;
  if (!ATTESTATION_FORMATS.has(format)) {
    return fail("unsupported_attestation", ATTESTATION_PATH);
  }
  if (format === "none" && statement.size !== 0) {
    return fail("malformed", ATTESTATION_PATH);
  }

  const credential: CredentialRecord = {
    id: field(response, "rawId") as string,
    publicKey: encodeBase64Url(attestedCredential.publicKey),
    algorithm: key.value.algorithm,
    userHandle: expected.userHandle,
    signCount,
    transports: readTransports(field(body, "transports")),
    uvInitialized: flags.userVerified,
    backupEligible: flags.backupEligible,
    backupState: flags.backupState,
    aaguid: formatUuid(attestedCredential.aaguid),
    attestationFormat: format,
  };
  const rk = field(field(field(response, "clientExtensionResults"), "credProps"), "rk");
  return ok({ credential, discoverable: typeof rk === "boolean" ? rk : undefined });
}

// Transports are hints for later sign-ins, so values that cannot be one are dropped rather than failing the
// registration. Unknown names are kept, as §5.8.4 asks, for browsers that know them.
function readTransports(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const transports = new Set<string>();
  for (const transport of value) {
    if (transports.size === MAX_TRANSPORTS) {
      break;
    }
    if (typeof transport === "string" && transport.length > 0 && transport.length <= MAX_TRANSPORT_LENGTH) {
      transports.add(transport);
    }
  }
  return [...transports];
}

function formatUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
