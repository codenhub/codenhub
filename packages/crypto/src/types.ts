/** Why a call failed, as {@link CryptoIssue.code} names it. */
export type CryptoIssueCode =
  /** The stored hash is not a well-formed Argon2 PHC string: a database row that is empty, cut short, or edited. */
  | "malformed_hash"
  /** The stored hash is well formed but not one this package reads, such as bcrypt or Argon2 before version 19. */
  | "unsupported_hash"
  /** The stored hash asks for more memory, passes, lanes, or bytes than the hasher's limits allow. */
  | "hash_over_limit"
  /** The password is longer, in UTF-8 bytes after Unicode NFKC, than the hasher's limit. */
  | "password_too_long";

/** One reason a call failed. It never holds the password, the stored hash, or any part of either. */
export interface CryptoIssue {
  /** Stable failure category. */
  readonly code: CryptoIssueCode;
  /** A sentence for logs, naming the check that failed, never the input. */
  readonly message: string;
  /**
   * Which check failed, such as `{ check: "memory", maximum: 65536 }`, taken from the package's own checks
   * and the hasher's limits. Never an input value.
   */
  readonly params?: Readonly<Record<string, string | number>>;
}

/** A successful result. */
export interface CryptoOk<T> {
  /** Always `true`. */
  readonly ok: true;
  /** What the call produced. */
  readonly value: T;
}

/** Everything a failed call found. */
export interface CryptoFailure {
  /** The failures, in the order the checks ran. Never empty, so `issues[0]` is always an issue. */
  readonly issues: readonly [CryptoIssue, ...CryptoIssue[]];
}

/** A failed result. */
export interface CryptoErr {
  /** Always `false`. */
  readonly ok: false;
  /** What failed. */
  readonly error: CryptoFailure;
}

/** What {@link PasswordHasher.hash} and {@link PasswordHasher.verify} return: the value, or why there is none. */
export type CryptoResult<T> = CryptoOk<T> | CryptoErr;

/** The outcome of checking a password against a stored hash. */
export interface PasswordCheck {
  /** Whether the password matches the stored hash. */
  readonly isMatch: boolean;
  /**
   * Whether to store a fresh {@link PasswordHasher.hash} of the password now, because the stored hash is weaker
   * than what the hasher makes. Always `false` when the password does not match.
   */
  readonly needsRehash: boolean;
}

/**
 * Upper bounds on what a stored hash or a password may ask of a check. A hash past them fails as
 * `hash_over_limit` before any work starts, so a row in the database cannot make a check allocate
 * gigabytes or run for minutes.
 */
export interface PasswordLimits {
  /** The most memory a stored hash may use, in KiB. Defaults to 65536 (64 MiB). */
  readonly maxMemory?: number;
  /** The most passes a stored hash may use. Defaults to 10. */
  readonly maxPasses?: number;
  /** The most lanes a stored hash may use. Defaults to 16. */
  readonly maxParallelism?: number;
  /** The longest password, in UTF-8 bytes after Unicode NFKC. Defaults to 1024. */
  readonly maxPasswordBytes?: number;
}

/**
 * The cost of new hashes, and the limits on stored ones. Leave it out for OWASP's first recommended
 * configuration: 19 MiB, two passes, one lane.
 */
export interface PasswordHasherOptions {
  /**
   * Memory per hash, in KiB. Defaults to 19456 (19 MiB). With `passes`, it must meet at least one of OWASP's
   * configurations: 47104 KiB and 1 pass, 19456 and 2, 12288 and 3, 9216 and 4, or 7168 and 5.
   */
  readonly memory?: number;
  /** Passes over the memory. Defaults to 2. */
  readonly passes?: number;
  /** Lanes. Defaults to 1. More lanes do not add work on runtimes that run them one after another. */
  readonly parallelism?: number;
  /** Bounds on stored hashes and passwords. The hasher's own cost must fit inside them. */
  readonly limits?: PasswordLimits;
}

/** Hashes passwords with Argon2id and checks them against stored hashes. */
export interface PasswordHasher {
  /**
   * Hashes a password with a fresh 16-byte salt.
   *
   * @param password - The password as the user typed it. It is normalized to Unicode NFKC first.
   * @returns The PHC string to store, such as `$argon2id$v=19$m=19456,t=2,p=1$…$…`, or `password_too_long`.
   * @throws {TypeError} When `password` is not a string.
   */
  hash(password: string): Promise<CryptoResult<string>>;
  /**
   * Checks a password against a stored hash.
   *
   * @param password - The password as the user typed it. A password over the limit never matches.
   * @param stored - The PHC string from the database, whatever it holds. `null` or `undefined`, as from an
   *   empty column, fails as `malformed_hash`.
   * @returns Whether it matches and whether to rehash, or `malformed_hash`, `unsupported_hash`, or
   *   `hash_over_limit` when the stored hash cannot be checked.
   * @throws {TypeError} When `password` is not a string.
   */
  verify(password: string, stored: string | null | undefined): Promise<CryptoResult<PasswordCheck>>;
}
