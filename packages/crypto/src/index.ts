/**
 * Argon2id password hashing that gives the same bytes on Node.js, Bun, Deno, Cloudflare Workers and browsers.
 *
 * @packageDocumentation
 */

import { embeddedArgon2id } from "./embedded";
import { createHasher } from "./hasher";
import type { PasswordHasher, PasswordHasherOptions } from "./types";

export type {
  CryptoErr,
  CryptoFailure,
  CryptoIssue,
  CryptoIssueCode,
  CryptoOk,
  CryptoResult,
  PasswordCheck,
  PasswordHasher,
  PasswordHasherOptions,
  PasswordLimits,
} from "./types";

/**
 * Creates an Argon2id password hasher. Its hashes are the same bytes on every runtime, so a hash made on
 * Node.js is checked on Cloudflare Workers, and the reverse.
 *
 * Node.js uses its native Argon2id. Cloudflare Workers loads the package's WebAssembly file as a module,
 * and every other runtime compiles the same WebAssembly from bytes the package carries.
 *
 * @example
 * ```ts
 * import { createPasswordHasher } from "@codenhub/crypto";
 *
 * const passwords = createPasswordHasher();
 *
 * const created = await passwords.hash("correct horse battery staple");
 * if (created.ok) await saveHash(userId, created.value);
 *
 * const check = await passwords.verify("correct horse battery staple", storedHash);
 * if (check.ok && check.value.isMatch && check.value.needsRehash) {
 *   const fresh = await passwords.hash("correct horse battery staple");
 *   // Only if the row still holds storedHash, so a password reset in between wins.
 *   if (fresh.ok) await replaceHash(userId, storedHash, fresh.value);
 * }
 * ```
 *
 * @param options - The cost of new hashes and the limits on stored ones. Leave it out for OWASP's first
 *   configuration: 19 MiB, two passes, one lane.
 * @returns The hasher. Creating one does no work; the first call loads the implementation.
 * @throws {TypeError} When an option is unknown or not a positive integer, when the cost is below every
 *   OWASP configuration, or when the cost is above the limits.
 */
export function createPasswordHasher(options?: PasswordHasherOptions): PasswordHasher {
  return createHasher(embeddedArgon2id, options);
}
