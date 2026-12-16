const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const INVALID = -1;

function sextet(code: number): number {
  if (code >= 0x41 && code <= 0x5a) {
    return code - 0x41;
  }
  if (code >= 0x61 && code <= 0x7a) {
    return code - 0x61 + 26;
  }
  if (code >= 0x30 && code <= 0x39) {
    return code - 0x30 + 52;
  }
  if (code === 0x2d) {
    return 62;
  }
  return code === 0x5f ? 63 : INVALID;
}

// Bits of the last character that encode no byte, by the length of the final group: 2 characters carry
// one byte and 4 spare bits, 3 carry two bytes and 2 spare bits.
const SPARE_BITS_MASK: Readonly<Record<number, number>> = { 2: 0b1111, 3: 0b11 };

export type Base64UrlFailure = "malformed" | "too_large";

/**
 * Decodes canonical unpadded base64url, the form `PublicKeyCredential.toJSON()` writes: only
 * `A-Z a-z 0-9 - _`, no `=`, and zero in the spare bits of the last character, so each byte string has
 * exactly one encoding. The length is checked against `maxBytes` before any character is read.
 */
export function decodeBase64Url(text: unknown, maxBytes: number): Uint8Array<ArrayBuffer> | Base64UrlFailure {
  if (typeof text !== "string") {
    return "malformed";
  }
  if (text.length > Math.ceil((maxBytes * 4) / 3)) {
    return "too_large";
  }
  if (text.length % 4 === 1) {
    return "malformed";
  }
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let buffer = 0;
  let bufferedBits = 0;
  let written = 0;
  let last = 0;
  for (let index = 0; index < text.length; index++) {
    last = sextet(text.charCodeAt(index));
    if (last === INVALID) {
      return "malformed";
    }
    buffer = ((buffer << 6) | last) & 0xffffff;
    bufferedBits += 6;
    if (bufferedBits >= 8) {
      bufferedBits -= 8;
      bytes[written++] = (buffer >> bufferedBits) & 0xff;
    }
  }
  const mask = SPARE_BITS_MASK[text.length % 4];
  return mask !== undefined && (last & mask) !== 0 ? "malformed" : bytes;
}

/** Encodes bytes as unpadded base64url, the form the browser's `parse…FromJSON()` reads. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let text = "";
  let index = 0;
  for (; index + 2 < bytes.length; index += 3) {
    const group = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8) | (bytes[index + 2] as number);
    text +=
      ALPHABET.charAt(group >> 18) +
      ALPHABET.charAt((group >> 12) & 63) +
      ALPHABET.charAt((group >> 6) & 63) +
      ALPHABET.charAt(group & 63);
  }
  const remaining = bytes.length - index;
  if (remaining === 1) {
    const group = (bytes[index] as number) << 16;
    text += ALPHABET.charAt(group >> 18) + ALPHABET.charAt((group >> 12) & 63);
  } else if (remaining === 2) {
    const group = ((bytes[index] as number) << 16) | ((bytes[index + 1] as number) << 8);
    text += ALPHABET.charAt(group >> 18) + ALPHABET.charAt((group >> 12) & 63) + ALPHABET.charAt((group >> 6) & 63);
  }
  return text;
}
