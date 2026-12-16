/**
 * A signature algorithm a credential's key may use: ES256 (P-256), EdDSA and Ed25519 (both Ed25519 keys;
 * Ed25519 is RFC 9864's fully-specified name), or RS256 (RSA PKCS #1 v1.5 with SHA-256).
 */
export type WebAuthnAlgorithm = "ES256" | "EdDSA" | "Ed25519" | "RS256";

/**
 * Whether the authenticator must verify the user, with a PIN or biometric, besides checking they are present.
 * `"required"` refuses a response without it; `"preferred"` and `"discouraged"` accept one and report what was seen.
 */
export type UserVerification = "required" | "preferred" | "discouraged";

/**
 * Whether the credential must be discoverable, so the user can sign in without first giving a username.
 * Passkeys are; a security key used as a second factor need not be.
 */
export type ResidentKey = "required" | "preferred" | "discouraged";

/**
 * Stable category of a failure, to branch on without parsing messages.
 *
 * A minor release may add codes when a new check needs its own name; an existing one never changes meaning.
 * Handle an unknown code as a failure like any other.
 */
export type WebAuthnIssueCode =
  // The response's form
  | "malformed"
  | "too_large"
  | "wrong_credential_type"
  | "credential_id_mismatch"
  // Client data
  | "wrong_ceremony"
  | "wrong_challenge"
  | "wrong_origin"
  | "cross_origin"
  // Authenticator data
  | "wrong_rp_id"
  | "user_not_present"
  | "user_not_verified"
  | "invalid_flags"
  // The credential's key
  | "unsupported_algorithm"
  | "algorithm_not_offered"
  | "invalid_key"
  | "unsupported_attestation"
  // The stored credential, at sign-in
  | "credential_not_allowed"
  | "wrong_user"
  | "backup_eligibility_changed"
  | "bad_signature"
  | "counter_regressed";

/**
 * One reason a response was refused. It never holds a value taken from the response, such as a challenge,
 * origin, credential ID or key: it names the check that failed and where.
 */
export interface WebAuthnIssue {
  readonly code: WebAuthnIssueCode;
  /**
   * Where in the response the issue lies, such as `["response", "clientDataJSON"]`. Omitted when the issue
   * concerns the response as a whole.
   */
  readonly path?: readonly string[];
  /** Facts from this package's limits or the caller's configuration, such as `{ maximum: 4096 }`. */
  readonly params?: Readonly<Record<string, string | number | boolean>>;
}

/** Successful outcome, carrying its frozen value. */
export interface WebAuthnOk<T> {
  readonly ok: true;
  readonly value: T;
}

/** Failed outcome. `issues` holds the first check that failed, and is never empty. */
export interface WebAuthnErr {
  readonly ok: false;
  readonly error: { readonly issues: readonly [WebAuthnIssue, ...WebAuthnIssue[]] };
}

/**
 * What every check of an untrusted response returns instead of throwing. The shape matches the other
 * `@codenhub` packages' results, so code that handles one handles the others.
 */
export type WebAuthnResult<T> = WebAuthnOk<T> | WebAuthnErr;

/**
 * A registered credential, to store as it is: a plain JSON object whose binary fields are base64url text.
 * Its form is kept across releases, so a record stored by one release is read by every later one.
 */
export interface CredentialRecord {
  /** The credential ID. Look the record up by it when the user signs in. */
  readonly id: string;
  /** The credential's public key, as the COSE key the authenticator sent. */
  readonly publicKey: string;
  /** The key's COSE algorithm number: -7 (ES256), -8 (EdDSA), -19 (Ed25519) or -257 (RS256). */
  readonly algorithm: number;
  /** The user handle of the account the credential belongs to. */
  readonly userHandle: string;
  /** The authenticator's signature counter; 0 when it keeps none, as synced passkeys do. */
  readonly signCount: number;
  /** How the browser can reach the authenticator, such as `"internal"` or `"usb"`: hints for later sign-ins. */
  readonly transports: readonly string[];
  /** Whether the user was verified at registration or any sign-in since. */
  readonly uvInitialized: boolean;
  /** Whether the credential may be backed up or synced, such as a passkey in a password manager. Never changes. */
  readonly backupEligible: boolean;
  /** Whether the credential was backed up when last used. */
  readonly backupState: boolean;
  /**
   * The authenticator model's AAGUID as a UUID, or all zeros when it gives none. Unverified: without a
   * verified attestation, any authenticator can claim any AAGUID.
   */
  readonly aaguid: string;
  /** The attestation statement's format, such as `"none"` or `"packed"`. Recorded, not verified. */
  readonly attestationFormat: string;
}
