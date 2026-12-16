// Sign-in (WebAuthn Level 3 §7.2): the options the browser takes, and the checks on its response against
// the stored credential record.
import {
  checkAuthenticatorData,
  checkClientData,
  createChallenge,
  type CredentialDescriptorJSON,
  decodeMember,
  MAX_USER_HANDLE_BYTES,
  readChallenge,
  readCredentialId,
  readDescriptor,
  requireBase64Url,
  sha256,
  TIMEOUT_MS,
} from "./ceremony";
import type { RelyingPartyConfig } from "./config";
import { decodeBase64Url } from "./encoding/base64url";
import { type CoseKey, importCoseKey, readCoseKey } from "./keys/cose-key";
import { MAX_SIGNATURE_BYTES, verifySignature } from "./keys/signature";
import {
  MAX_AUTHENTICATOR_DATA_BYTES,
  MAX_CREDENTIAL_ID_BYTES,
  readAuthenticatorData,
} from "./response/authenticator-data";
import { deepFreeze, fail, field, ok } from "./result";
import type { CredentialRecord, UserVerification, WebAuthnErr, WebAuthnResult } from "./types";

/**
 * Sign-in options in the JSON form `PublicKeyCredential.parseRequestOptionsFromJSON()` takes. Send them to
 * the browser as they are.
 */
export interface RequestOptionsJSON {
  readonly challenge: string;
  /** Milliseconds the browser gives the user to finish. */
  readonly timeout: number;
  readonly rpId: string;
  /** The credentials the user may sign in with, or empty for a discoverable sign-in. */
  readonly allowCredentials: readonly CredentialDescriptorJSON[];
  readonly userVerification: UserVerification;
}

/** What {@link RelyingParty.authenticationOptions} takes. */
export interface AuthenticationOptionsInput {
  /**
   * The credentials of the user signing in, such as their stored {@link CredentialRecord}s, when the user is
   * already known. Leave it out for a discoverable sign-in, where the user picks a passkey, including from
   * the browser's autofill.
   */
  readonly allow?: readonly { readonly id: string; readonly transports?: readonly string[] }[];
}

/** Sign-in options to send, and the challenge in them to keep for checking the response. */
export interface AuthenticationStart {
  readonly options: RequestOptionsJSON;
  /**
   * The challenge, as base64url. Keep it with the session that asked for it, for one use: pass it to
   * {@link RelyingParty.verifyAuthentication} and delete it before checking.
   */
  readonly challenge: string;
}

/**
 * What {@link RelyingParty.readAuthentication} reads from a sign-in response, to find the stored credential.
 * Nothing here is verified.
 */
export interface UnverifiedAuthentication {
  /** The credential ID the response claims, as base64url. Look the credential record up by it. */
  readonly credentialId: string;
  /** The user handle the response claims, as base64url, or undefined when it carries none. */
  readonly userHandle: string | undefined;
}

/** What {@link RelyingParty.verifyAuthentication} checks the response against. */
export interface ExpectedAuthentication {
  /** The challenge from {@link AuthenticationStart.challenge}. */
  readonly challenge: string;
  /** The stored record of the credential the response names. */
  readonly credential: CredentialRecord;
  /**
   * The user handle of the account signing in, when the user was known before the sign-in, as when the
   * options allowed their credentials: a credential of any other account is then refused. `null` for a
   * discoverable sign-in, where the response must carry the credential's user handle. Required, so a known
   * user's sign-in cannot forget it and accept another account's credential.
   */
  readonly userHandle: string | null;
}

/** A verified sign-in. */
export interface Authentication {
  /**
   * The credential record, updated with its new signature counter, backup state and `uvInitialized`. Store
   * it in place of the old one.
   */
  readonly credential: CredentialRecord;
  /** Whether the authenticator verified the user, such as with a PIN or biometric, in this sign-in. */
  readonly userVerified: boolean;
}

const MAX_SIGN_COUNT = 0xff_ff_ff_ff;
// The largest COSE key, an RSA key with an 8192-bit modulus, is under half of this.
const MAX_PUBLIC_KEY_BYTES = 4096;

const USER_HANDLE_PATH = ["response", "userHandle"];
const AUTHENTICATOR_DATA_PATH = ["response", "authenticatorData"];
const SIGNATURE_PATH = ["response", "signature"];

export function authenticationOptions(
  config: RelyingPartyConfig,
  input: AuthenticationOptionsInput | undefined,
): AuthenticationStart {
  if (input !== undefined && (typeof input !== "object" || input === null)) {
    throw new TypeError("authenticationOptions takes an options object, or nothing");
  }
  const allow = field(input, "allow") ?? [];
  if (!Array.isArray(allow)) {
    throw new TypeError("allow must be an array of the user's credential records");
  }
  const challenge = createChallenge();
  const options: RequestOptionsJSON = {
    challenge,
    timeout: TIMEOUT_MS,
    rpId: config.id,
    allowCredentials: allow.map(readDescriptor),
    userVerification: config.userVerification,
  };
  return deepFreeze({ options, challenge });
}

export function readAuthentication(response: unknown): WebAuthnResult<UnverifiedAuthentication> {
  const rawId = readCredentialId(response);
  if (!(rawId instanceof Uint8Array)) {
    return rawId;
  }
  const userHandle = readUserHandle(field(field(response, "response"), "userHandle"));
  if (typeof userHandle === "object") {
    return userHandle;
  }
  return ok({ credentialId: field(response, "rawId") as string, userHandle });
}

export async function verifyAuthentication(
  config: RelyingPartyConfig,
  response: unknown,
  expectedInput: unknown,
): Promise<WebAuthnResult<Authentication>> {
  const expected = await readExpected(expectedInput);
  const { credential } = expected;
  const rawId = readCredentialId(response);
  if (!(rawId instanceof Uint8Array)) {
    return rawId;
  }
  // §7.2 steps 5 and 6: the credential must be the one the caller looked up, and belong to the user signing in.
  if (field(response, "rawId") !== credential.id) {
    return fail("credential_not_allowed", ["rawId"]);
  }
  if (expected.userHandle !== undefined && expected.userHandle !== credential.userHandle) {
    return fail("credential_not_allowed", ["rawId"]);
  }
  const body = field(response, "response");
  const clientData = checkClientData(config, field(body, "clientDataJSON"), "webauthn.get", expected.challenge);
  if (!(clientData instanceof Uint8Array)) {
    return clientData;
  }
  const userHandle = readUserHandle(field(body, "userHandle"));
  if (typeof userHandle === "object") {
    return userHandle;
  }
  // A known user's sign-in may omit the user handle; a discoverable one names the user only through it.
  if (userHandle === undefined ? expected.userHandle === undefined : userHandle !== credential.userHandle) {
    return fail("wrong_user", USER_HANDLE_PATH);
  }

  const authDataBytes = decodeMember(
    field(body, "authenticatorData"),
    MAX_AUTHENTICATOR_DATA_BYTES,
    AUTHENTICATOR_DATA_PATH,
  );
  if (!(authDataBytes instanceof Uint8Array)) {
    return authDataBytes;
  }
  const authData = readAuthenticatorData(authDataBytes);
  if (!authData.ok) {
    return fail(authData.reason, AUTHENTICATOR_DATA_PATH);
  }
  const refused = await checkAuthenticatorData(config, authData.value, AUTHENTICATOR_DATA_PATH);
  if (refused !== undefined) {
    return refused;
  }
  const { flags, signCount, attestedCredential } = authData.value;
  // §6.1: an authenticator sets the attested-credential flag only when it makes a credential.
  if (attestedCredential !== undefined) {
    return fail("invalid_flags", AUTHENTICATOR_DATA_PATH);
  }
  // Backup eligibility is fixed when a credential is made, so a change means another credential or authenticator.
  if (flags.backupEligible !== credential.backupEligible) {
    return fail("backup_eligibility_changed", AUTHENTICATOR_DATA_PATH);
  }

  const signature = decodeMember(field(body, "signature"), MAX_SIGNATURE_BYTES, SIGNATURE_PATH);
  if (!(signature instanceof Uint8Array)) {
    return signature;
  }
  const clientDataHash = await sha256(clientData);
  const signed = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signed.set(authDataBytes);
  signed.set(clientDataHash, authDataBytes.length);
  // Invariant 2: the algorithm is the stored credential's, never one the response names.
  if (!(await verifySignature(expected.key, expected.algorithm, signature, signed))) {
    return fail("bad_signature", SIGNATURE_PATH);
  }

  // Decision 4 and §7.2 step 22: once either counter is non-zero, the new one must move forward. Synced passkeys
  // report zero every time and are never checked; a stored counter followed by zero is a clone's sign (§6.1.1).
  if ((signCount !== 0 || credential.signCount !== 0) && signCount <= credential.signCount) {
    return fail("counter_regressed", AUTHENTICATOR_DATA_PATH);
  }
  return ok({
    credential: {
      ...credential,
      signCount,
      backupState: flags.backupState,
      uvInitialized: credential.uvInitialized || flags.userVerified,
    },
    userVerified: flags.userVerified,
  });
}

// The response's user handle: undefined when it carries none, which the browser writes as null or leaves out.
// A user handle is never empty (§5.4.3), so an empty one is read as none too.
function readUserHandle(value: unknown): string | undefined | WebAuthnErr {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const bytes = decodeMember(value, MAX_USER_HANDLE_BYTES, USER_HANDLE_PATH);
  return bytes instanceof Uint8Array ? (value as string) : bytes;
}

type Expected = {
  readonly challenge: string;
  readonly credential: CredentialRecord;
  readonly userHandle: string | undefined;
  readonly key: CryptoKey;
  readonly algorithm: CoseKey["algorithm"];
};

// The caller's expectations, from this package's own challenge and record: anything else is a mistake in
// the calling code, or a store that changed the record, so it throws instead of failing the response.
async function readExpected(expected: unknown): Promise<Expected> {
  const challenge = readChallenge(
    field(expected, "challenge"),
    "challenge must be the challenge authenticationOptions() returned",
  );
  const userHandle = field(expected, "userHandle");
  if (userHandle !== null) {
    requireBase64Url(
      userHandle,
      MAX_USER_HANDLE_BYTES,
      "userHandle must be the user handle of the account signing in, or null for a discoverable sign-in",
    );
  }
  const { credential, key } = readRecord(field(expected, "credential"));
  const imported = await importCoseKey(key);
  if (!imported.ok) {
    throw new TypeError(invalidRecord("publicKey"));
  }
  return {
    challenge,
    credential,
    userHandle: userHandle === null ? undefined : (userHandle as string),
    key: imported.value,
    algorithm: key.algorithm,
  };
}

const invalidRecord = (name: string): string =>
  `credential.${name} is not what verifyRegistration() recorded; pass the stored credential record as it is`;

function readRecord(record: unknown): { credential: CredentialRecord; key: CoseKey } {
  const read = <T>(name: string, valid: (value: unknown) => boolean): T => {
    const value = field(record, name);
    if (!valid(value)) {
      throw new TypeError(invalidRecord(name));
    }
    return value as T;
  };
  const base64Url = (maxBytes: number) => (value: unknown) => {
    const bytes = decodeBase64Url(value, maxBytes);
    return typeof bytes !== "string" && bytes.length > 0;
  };
  const boolean = (value: unknown) => typeof value === "boolean";
  const string = (value: unknown) => typeof value === "string";

  const publicKey = read<string>("publicKey", base64Url(MAX_PUBLIC_KEY_BYTES));
  const algorithm = read<number>("algorithm", Number.isInteger);
  const key = readCoseKey(decodeBase64Url(publicKey, MAX_PUBLIC_KEY_BYTES) as Uint8Array);
  if (!key.ok || key.value.algorithm !== algorithm) {
    throw new TypeError(invalidRecord(key.ok ? "algorithm" : "publicKey"));
  }
  const transports = read<readonly string[]>(
    "transports",
    (value) => Array.isArray(value) && value.every((transport) => typeof transport === "string"),
  );
  const credential: CredentialRecord = {
    id: read("id", base64Url(MAX_CREDENTIAL_ID_BYTES)),
    publicKey,
    algorithm,
    userHandle: read("userHandle", base64Url(MAX_USER_HANDLE_BYTES)),
    signCount: read(
      "signCount",
      (value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_SIGN_COUNT,
    ),
    transports: [...transports],
    uvInitialized: read("uvInitialized", boolean),
    backupEligible: read("backupEligible", boolean),
    backupState: read("backupState", boolean),
    aaguid: read("aaguid", string),
    attestationFormat: read("attestationFormat", string),
  };
  return { credential, key: key.value };
}
