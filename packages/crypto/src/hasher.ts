import type { Argon2id } from "./engine";
import { readOptions, type Settings } from "./options";
import { formatHash, HASH_BYTES, parseHash, SALT_BYTES, type StoredHash } from "./phc";
import { fail, ok } from "./result";
import type { CryptoResult, PasswordCheck, PasswordHasher, PasswordHasherOptions } from "./types";

/** Fills a byte array with cryptographically secure random bytes. */
export type RandomFill = (bytes: Uint8Array<ArrayBuffer>) => void;

const encoder = new TextEncoder();

// NFKC can shorten a string, as when it composes a letter and its marks into one character, but no
// sequence shrinks to an eighth of its UTF-16 length, so a string this long is over the limit whatever
// it normalizes to, and it is refused before normalization costs anything.
const NORMALIZATION_SHRINK_BOUND = 8;

const NO_MATCH: PasswordCheck = Object.freeze({ isMatch: false, needsRehash: false });

function requireString(password: unknown): asserts password is string {
  if (typeof password !== "string") {
    throw new TypeError("password must be a string");
  }
}

/** Normalizes to NFKC and encodes as UTF-8, or returns `undefined` when the result is over `maxBytes`. */
function encodePassword(password: string, maxBytes: number): Uint8Array | undefined {
  if (password.length > maxBytes * NORMALIZATION_SHRINK_BOUND) {
    return undefined;
  }
  const bytes = encoder.encode(password.normalize("NFKC"));
  if (bytes.length > maxBytes) {
    bytes.fill(0);
    return undefined;
  }
  return bytes;
}

/** Compares two byte arrays in time that depends only on their lengths. */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) {
    difference |= left[i]! ^ right[i]!;
  }
  return difference === 0;
}

function needsRehash(stored: StoredHash, settings: Settings): boolean {
  const { cost } = settings;
  return (
    stored.memory < cost.memory ||
    stored.passes < cost.passes ||
    stored.salt.length < SALT_BYTES ||
    stored.hash.length < HASH_BYTES
  );
}

/**
 * Builds a hasher on one Argon2id implementation. Each entry point passes the implementation its
 * runtime uses.
 *
 * @throws {TypeError} When the options are invalid, as {@link readOptions} describes.
 */
export function createHasher(
  argon2id: Argon2id,
  options: PasswordHasherOptions | undefined,
  fillRandom: RandomFill = (bytes) => crypto.getRandomValues(bytes),
): PasswordHasher {
  const settings = readOptions(options);
  const tooLong = () =>
    fail("password_too_long", `The password is longer than ${settings.limits.maxPasswordBytes} UTF-8 bytes.`, {
      maximum: settings.limits.maxPasswordBytes,
    });

  return Object.freeze({
    async hash(password: string): Promise<CryptoResult<string>> {
      requireString(password);
      const bytes = encodePassword(password, settings.limits.maxPasswordBytes);
      if (bytes === undefined) {
        return tooLong();
      }
      const salt = new Uint8Array(SALT_BYTES);
      fillRandom(salt);
      try {
        const hash = await argon2id({ ...settings.cost, password: bytes, salt, tagLength: HASH_BYTES });
        const encoded = formatHash({ ...settings.cost, salt, hash });
        hash.fill(0);
        return ok(encoded);
      } finally {
        bytes.fill(0);
      }
    },

    async verify(password: string, stored: string | null | undefined): Promise<CryptoResult<PasswordCheck>> {
      requireString(password);
      const parsed = parseHash(stored, settings.limits);
      if (!parsed.ok) {
        return parsed;
      }
      const bytes = encodePassword(password, settings.limits.maxPasswordBytes);
      if (bytes === undefined) {
        return ok(NO_MATCH);
      }
      const target = parsed.value;
      try {
        const derived = await argon2id({
          password: bytes,
          salt: target.salt,
          memory: target.memory,
          passes: target.passes,
          parallelism: target.parallelism,
          tagLength: target.hash.length,
        });
        const isMatch = constantTimeEqual(derived, target.hash);
        derived.fill(0);
        return ok(isMatch ? Object.freeze({ isMatch, needsRehash: needsRehash(target, settings) }) : NO_MATCH);
      } finally {
        bytes.fill(0);
      }
    },
  });
}
