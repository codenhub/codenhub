import { fail, ok } from "./result";
import type { CryptoResult } from "./types";

/** The salt length of new hashes, in bytes. */
export const SALT_BYTES = 16;
/** The derived key length of new hashes, in bytes. */
export const HASH_BYTES = 32;
/** RFC 9106's shortest salt. */
export const MIN_SALT_BYTES = 8;
/** The longest salt a stored hash may carry. */
export const MAX_SALT_BYTES = 64;
/** The shortest derived key worth trusting: below it, a random password matches too often. */
export const MIN_HASH_BYTES = 16;
/** The longest derived key a stored hash may carry. */
export const MAX_HASH_BYTES = 64;
/** RFC 9106's largest lane count. */
export const MAX_LANES = 0xff_ffff;
/** RFC 9106's largest memory and pass count. */
export const MAX_UINT32 = 0xffff_ffff;

/** Longer than any string the bounds above allow, so a huge value is refused before it is split. */
const MAX_ENCODED_LENGTH = 256;
const VERSION = 19;
const ALGORITHM = "argon2id";
const ALGORITHM_NAME = /^[a-z0-9-]{1,32}$/;
// Up to ten digits, no leading zero: anything longer is past every bound, and zero is refused below.
const NUMBER = "(0|[1-9][0-9]{0,9})";
const COST = new RegExp(`^m=${NUMBER},t=${NUMBER},p=${NUMBER}$`);
const VERSION_FIELD = new RegExp(`^v=${NUMBER}$`);
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUES = new Map([...BASE64_ALPHABET].map((character, value) => [character, value]));

/** The cost a hash was made with. */
export interface Cost {
  readonly memory: number;
  readonly passes: number;
  readonly parallelism: number;
}

/** A stored hash, read and within bounds. */
export interface StoredHash extends Cost {
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

/** The stored-hash bounds parsing enforces. */
export interface HashBounds {
  readonly maxMemory: number;
  readonly maxPasses: number;
  readonly maxParallelism: number;
}

/** Standard base64 without padding, as PHC strings use it. */
export function encodeBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const characters = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let k = 0; k < characters; k += 1) {
      text += BASE64_ALPHABET[(chunk >> (18 - 6 * k)) & 63];
    }
  }
  return text;
}

/**
 * Decodes canonical standard base64 without padding: no `=`, no whitespace, no other alphabet, and no
 * bits set past the last byte, so each byte string has exactly one encoding.
 *
 * @returns The bytes, or `undefined` when the text is not canonical.
 */
export function decodeBase64(text: string): Uint8Array | undefined {
  if (text.length % 4 === 1) {
    return undefined;
  }
  const bytes = new Uint8Array(Math.floor((text.length * 6) / 8));
  let buffer = 0;
  let bits = 0;
  let written = 0;
  for (const character of text) {
    const value = BASE64_VALUES.get(character);
    if (value === undefined) {
      return undefined;
    }
    buffer = ((buffer << 6) | value) & 0xfff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[written] = (buffer >> bits) & 0xff;
      written += 1;
    }
  }
  return (buffer & ((1 << bits) - 1)) === 0 ? bytes : undefined;
}

/** Writes the PHC string for a hash this package made. */
export function formatHash(stored: StoredHash): string {
  const cost = `m=${stored.memory},t=${stored.passes},p=${stored.parallelism}`;
  return `$${ALGORITHM}$v=${VERSION}$${cost}$${encodeBase64(stored.salt)}$${encodeBase64(stored.hash)}`;
}

const malformed = (check: string) =>
  fail("malformed_hash", `The stored hash is not a well-formed Argon2id PHC string (check: ${check}).`, { check });

const unsupported = (check: string) =>
  fail("unsupported_hash", `The stored hash is not one this package reads (check: ${check}).`, { check });

const overLimit = (check: string, maximum: number) =>
  fail("hash_over_limit", `The stored hash's ${check} is above the limit of ${maximum}.`, { check, maximum });

function readVersion(field: string | undefined): CryptoResult<undefined> {
  const version = field === undefined ? undefined : VERSION_FIELD.exec(field);
  if (version === null || version === undefined) {
    // A PHC string without `v=` is version 0x10 (16), which this package does not read.
    return field !== undefined && field.startsWith("m=") ? unsupported("version") : malformed("version");
  }
  return Number(version[1]) === VERSION ? ok(undefined) : unsupported("version");
}

function readCost(field: string, bounds: HashBounds): CryptoResult<Cost> {
  const match = COST.exec(field);
  if (match === null) {
    return malformed("parameters");
  }
  const [memory, passes, parallelism] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (memory > MAX_UINT32 || passes > MAX_UINT32 || parallelism > MAX_LANES) {
    return malformed("parameters");
  }
  if (passes < 1 || parallelism < 1 || memory < 8 * parallelism) {
    return malformed("parameters");
  }
  if (memory > bounds.maxMemory) {
    return overLimit("memory", bounds.maxMemory);
  }
  if (passes > bounds.maxPasses) {
    return overLimit("passes", bounds.maxPasses);
  }
  if (parallelism > bounds.maxParallelism) {
    return overLimit("parallelism", bounds.maxParallelism);
  }
  return ok({ memory, passes, parallelism });
}

/**
 * Reads a stored hash strictly: `$argon2id$v=19$m=<m>,t=<t>,p=<p>$<salt>$<hash>`, with canonical
 * unpadded base64, parameters in that order without leading zeros, and no other fields. Every bound is
 * checked here, before any hashing work.
 *
 * @param stored - Whatever the database returned.
 */
export function parseHash(stored: unknown, bounds: HashBounds): CryptoResult<StoredHash> {
  if (typeof stored !== "string") {
    return malformed("type");
  }
  if (stored.length > MAX_ENCODED_LENGTH) {
    return malformed("length");
  }
  const fields = stored.split("$");
  if (fields[0] !== "" || fields.length < 2) {
    return malformed("format");
  }
  const algorithm = fields[1]!;
  if (algorithm !== ALGORITHM) {
    return ALGORITHM_NAME.test(algorithm) ? unsupported("algorithm") : malformed("algorithm");
  }
  const version = readVersion(fields[2]);
  if (!version.ok) {
    return version;
  }
  if (fields.length !== 6) {
    return malformed("format");
  }
  const cost = readCost(fields[3]!, bounds);
  if (!cost.ok) {
    return cost;
  }
  const salt = decodeBase64(fields[4]!);
  if (salt === undefined || salt.length < MIN_SALT_BYTES) {
    return malformed("salt");
  }
  if (salt.length > MAX_SALT_BYTES) {
    return overLimit("salt", MAX_SALT_BYTES);
  }
  const hash = decodeBase64(fields[5]!);
  if (hash === undefined || hash.length === 0) {
    return malformed("hash");
  }
  if (hash.length < MIN_HASH_BYTES) {
    return unsupported("hash");
  }
  if (hash.length > MAX_HASH_BYTES) {
    return overLimit("hash", MAX_HASH_BYTES);
  }
  return ok({ ...cost.value, salt, hash });
}
