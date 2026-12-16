export { createRelyingParty, createUserHandle } from "./relying-party";
export type { RelyingParty, RelyingPartyOptions } from "./relying-party";
export type {
  Authentication,
  AuthenticationOptionsInput,
  AuthenticationStart,
  ExpectedAuthentication,
  RequestOptionsJSON,
  UnverifiedAuthentication,
} from "./authentication";
export type { CredentialDescriptorJSON } from "./ceremony";
export type {
  CreationOptionsJSON,
  ExpectedRegistration,
  Registration,
  RegistrationOptionsInput,
  RegistrationStart,
  RegistrationUser,
} from "./registration";
export type {
  CredentialRecord,
  ResidentKey,
  UserVerification,
  WebAuthnAlgorithm,
  WebAuthnErr,
  WebAuthnIssue,
  WebAuthnIssueCode,
  WebAuthnOk,
  WebAuthnResult,
} from "./types";
