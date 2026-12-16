import {
  type Authentication,
  type AuthenticationOptionsInput,
  type AuthenticationStart,
  authenticationOptions,
  type ExpectedAuthentication,
  readAuthentication,
  type UnverifiedAuthentication,
  verifyAuthentication,
} from "./authentication";
import { readConfig } from "./config";
import { encodeBase64Url } from "./encoding/base64url";
import {
  type ExpectedRegistration,
  type Registration,
  type RegistrationOptionsInput,
  type RegistrationStart,
  registrationOptions,
  verifyRegistration,
} from "./registration";
import type { ResidentKey, UserVerification, WebAuthnAlgorithm, WebAuthnResult } from "./types";

/** What {@link createRelyingParty} takes. */
export interface RelyingPartyOptions {
  /**
   * The RP ID: the domain credentials are bound to, such as `example.com`. Every origin must be it or a
   * subdomain of it, and it cannot change later without making every credential unusable.
   */
  readonly id: string;
  /** The site's name, which the browser may show while registering. */
  readonly name: string;
  /**
   * Every origin a response may come from, exactly as the browser writes it: `https://example.com`, with
   * no trailing slash, and a port only when it is not 443. `http:` is accepted on `localhost` for
   * development. An Android app signs in from `android:apk-key-hash:` followed by its signing certificate's
   * SHA-256 hash in base64url.
   */
  readonly origins: readonly string[];
  /**
   * Top-level origins allowed to embed the sign-in in an iframe. A response made inside a cross-origin
   * iframe, or any response that names a top origin, is refused unless its top origin is listed. Defaults
   * to none.
   */
  readonly topOrigins?: readonly string[];
  /** Whether to require user verification, such as a PIN or biometric. Defaults to `"required"`. */
  readonly userVerification?: UserVerification;
  /** Whether to require a discoverable credential. Defaults to `"required"`, as passkeys are. */
  readonly residentKey?: ResidentKey;
  /** The algorithms to accept, most preferred first. Defaults to `["EdDSA", "ES256", "RS256"]`. */
  readonly algorithms?: readonly WebAuthnAlgorithm[];
}

/** A configured relying party: builds options for the browser and checks what it sends back. */
export interface RelyingParty {
  /** The RP ID. */
  readonly id: string;
  /**
   * Builds registration options with a fresh challenge. Send `options` to the browser's
   * `PublicKeyCredential.parseCreationOptionsFromJSON()`, and keep `challenge` for checking the response.
   *
   * @throws {TypeError} When the user handle is not one from {@link createUserHandle}, the name is empty, or
   * an excluded credential has no valid ID.
   */
  registrationOptions(input: RegistrationOptionsInput): RegistrationStart;
  /**
   * Checks a registration response, as `credential.toJSON()` gives it in the browser, against every step of
   * WebAuthn Level 3 §7.1 that applies, and returns the credential record to store. It does not check
   * whether the credential ID is already registered: look it up, and refuse the registration when it is.
   *
   * @param response - The parsed request body. Any value is accepted, and one that is not a registration
   *   response fails with `malformed`.
   * @returns The frozen registration, or the first check that failed.
   * @throws {TypeError} When `expected` does not hold a challenge from {@link registrationOptions} and a user
   *   handle, a mistake in the calling code rather than in the response.
   */
  verifyRegistration(response: unknown, expected: ExpectedRegistration): Promise<WebAuthnResult<Registration>>;
  /**
   * Builds sign-in options with a fresh challenge. Send `options` to the browser's
   * `PublicKeyCredential.parseRequestOptionsFromJSON()`, and keep `challenge` for checking the response.
   * Without `allow`, the sign-in is discoverable: the user picks a passkey, and the response names it.
   *
   * @throws {TypeError} When an allowed credential has no valid ID.
   */
  authenticationOptions(input?: AuthenticationOptionsInput): AuthenticationStart;
  /**
   * Reads the credential ID and user handle a sign-in response claims, to find the stored credential record
   * to pass to {@link verifyAuthentication}. Nothing it returns is verified: use it only for that lookup.
   *
   * @param response - The parsed request body. Any value is accepted, and one that is not a sign-in response
   *   fails with `malformed`.
   */
  readAuthentication(response: unknown): WebAuthnResult<UnverifiedAuthentication>;
  /**
   * Checks a sign-in response, as `credential.toJSON()` gives it in the browser, against the stored credential
   * record and every step of WebAuthn Level 3 §7.2 that applies, and returns the updated record to store.
   *
   * @param response - The parsed request body. Any value is accepted, and one that is not a sign-in response
   *   fails with `malformed`.
   * @returns The frozen sign-in, or the first check that failed.
   * @throws {TypeError} When `expected` does not hold a challenge from {@link authenticationOptions} and a
   *   credential record from {@link verifyRegistration} or an earlier sign-in, a mistake in the calling code or
   *   the store rather than in the response.
   */
  verifyAuthentication(response: unknown, expected: ExpectedAuthentication): Promise<WebAuthnResult<Authentication>>;
}

const USER_HANDLE_BYTES = 64;

/**
 * Creates a relying party from its configuration, checked once here.
 *
 * @throws {TypeError} When an option is unknown or invalid, such as an origin that is not the RP ID or a
 *   subdomain of it, or an `http:` origin other than `localhost`.
 */
export function createRelyingParty(options: RelyingPartyOptions): RelyingParty {
  const config = readConfig(options);
  return Object.freeze({
    id: config.id,
    registrationOptions: (input: RegistrationOptionsInput) => registrationOptions(config, input),
    verifyRegistration: (response: unknown, expected: ExpectedRegistration) =>
      verifyRegistration(config, response, expected),
    authenticationOptions: (input?: AuthenticationOptionsInput) => authenticationOptions(config, input),
    readAuthentication,
    verifyAuthentication: (response: unknown, expected: ExpectedAuthentication) =>
      verifyAuthentication(config, response, expected),
  });
}

/**
 * Creates a user handle: 64 random bytes as base64url, as WebAuthn Level 3 §14.6.1 recommends. Make one per
 * account, store it on the account, and never derive it from an email address or username: authenticators
 * keep it, and may show it to anyone holding the device.
 */
export function createUserHandle(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(USER_HANDLE_BYTES)));
}
