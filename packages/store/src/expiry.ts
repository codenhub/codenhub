/**
 * The header before the JSON of a value that expires: `!e:<expiresAt>;<JSON>`, with the expiry in
 * milliseconds since the epoch. JSON text never starts with `!`, so a value without one is plain JSON.
 */
const HEADER = /^!e:(\d{1,16});/;

/** Stored text split into its JSON and its expiry. */
export interface Stored {
  readonly json: string;
  /** Milliseconds since the epoch, or `undefined` for a value that never expires. */
  readonly expiresAt: number | undefined;
}

/** Puts the expiry header before `json`, when there is an expiry. */
export function withExpiry(json: string, expiresAt: number | undefined): string {
  return expiresAt === undefined ? json : `!e:${expiresAt};${json}`;
}

/**
 * Splits stored text into its JSON and its expiry.
 *
 * @returns The parts, or `undefined` when the text starts with `!` but has no header this version reads.
 */
export function splitExpiry(text: string): Stored | undefined {
  if (!text.startsWith("!")) {
    return { json: text, expiresAt: undefined };
  }
  const header = HEADER.exec(text);
  return header === null ? undefined : { json: text.slice(header[0].length), expiresAt: Number(header[1]) };
}

/** The expiry in stored text, or `undefined` when it has none or a header this version does not read. */
export function expiryOf(text: string): number | undefined {
  return splitExpiry(text)?.expiresAt;
}

/**
 * When a value written now with `ttl` expires: rounded up to the millisecond, and no later than the
 * largest integer a number holds exactly, so the header always reads back the same.
 */
export function expiresAfter(ttl: number): number {
  return Math.min(Math.ceil(Date.now() + ttl), Number.MAX_SAFE_INTEGER);
}

/** @throws TypeError naming `name` when `ttl` is not a positive finite number. */
export function checkTtl(ttl: unknown, name: string): asserts ttl is number | undefined {
  if (ttl !== undefined && (typeof ttl !== "number" || !Number.isFinite(ttl) || ttl <= 0)) {
    throw new TypeError(`${name} must be a positive finite number of milliseconds.`);
  }
}
