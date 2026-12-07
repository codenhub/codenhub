import { MAX_KEY_BYTES } from "./limits";

/** UTF-8 takes at most three bytes for each UTF-16 code unit, so a key this short never needs counting. */
const ALWAYS_SHORT_ENOUGH = Math.floor(MAX_KEY_BYTES / 3);

let encoder: TextEncoder | undefined;

/**
 * Checks a key or prefix: a well-formed string, so every backend stores it as UTF-8, within the byte limit.
 *
 * @throws TypeError naming `name` and the rule, never the key, which may hold an identifier.
 */
export function checkKeyText(text: unknown, name: string, functionName: string): asserts text is string {
  if (typeof text !== "string") {
    throw new TypeError(`${functionName}: ${name} must be a string.`);
  }
  if (!text.isWellFormed()) {
    throw new TypeError(`${functionName}: ${name} must be well-formed Unicode, without lone surrogates.`);
  }
}

/**
 * Checks a store's prefix: well-formed text that leaves room for at least a one-byte key, so a store
 * whose every call would be refused fails when it is created instead.
 *
 * @throws TypeError naming the rule, never the prefix.
 */
export function checkPrefix(prefix: unknown, functionName: string): asserts prefix is string {
  checkKeyText(prefix, "options.prefix", functionName);
  if (prefix.length >= ALWAYS_SHORT_ENOUGH && utf8Length(prefix) >= MAX_KEY_BYTES) {
    throw new TypeError(
      `${functionName}: options.prefix must be shorter than ${MAX_KEY_BYTES} UTF-8 bytes, leaving room for a key.`,
    );
  }
}

/**
 * Joins a store's prefix and a key into the key its driver sees.
 *
 * @throws TypeError when the key is not a non-empty well-formed string, the joined key is `.` or `..`,
 *   which Cloudflare KV refuses, or the joined key is too long.
 */
export function fullKey(prefix: string, key: unknown, functionName: string): string {
  checkKeyText(key, "key", functionName);
  if (key === "") {
    throw new TypeError(`${functionName}: key must not be empty.`);
  }
  const joined = prefix + key;
  const problem = joinedKeyProblem(joined);
  if (problem !== undefined) {
    throw new TypeError(`${functionName}: key ${problem} with the store's prefix.`);
  }
  return joined;
}

/**
 * Whether a store could name `joined`, a full key a driver listed: one written by other code, such as
 * `.` in `localStorage`, may not be, and listing it would give a key that every other method refuses.
 */
export function isAddressable(joined: string): boolean {
  return joined.isWellFormed() && joinedKeyProblem(joined) === undefined;
}

function joinedKeyProblem(joined: string): string | undefined {
  if (joined === "." || joined === "..") {
    return 'must not be "." or ".."';
  }
  if (joined.length > ALWAYS_SHORT_ENOUGH && utf8Length(joined) > MAX_KEY_BYTES) {
    return `is longer than ${MAX_KEY_BYTES} UTF-8 bytes`;
  }
  return undefined;
}

function utf8Length(text: string): number {
  encoder ??= new TextEncoder();
  return encoder.encode(text).length;
}
