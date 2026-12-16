/**
 * A software authenticator for tests, which registers and signs in without a browser.
 *
 * @packageDocumentation
 */
export {
  type AuthenticationResponseJSON,
  type Authenticator,
  type AuthenticatorOptions,
  createAuthenticator,
  type RegistrationResponseJSON,
} from "./testing/authenticator";
