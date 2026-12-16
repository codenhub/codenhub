// A CBOR (RFC 8949) decoder for the subset WebAuthn uses: the attestation object, COSE keys, attestation
// statements and authenticator extension outputs. Anything outside that subset is refused rather than
// read, so no input reaches a code path the package does not need.

export type CborKey = number | string;

export type CborValue = number | string | boolean | Uint8Array | readonly CborValue[] | ReadonlyMap<CborKey, CborValue>;

export type CborFailure = "malformed" | "unsupported" | "duplicate_key" | "too_deep";

export type CborFailed = { readonly ok: false; readonly reason: CborFailure };

/** Containers that may nest inside one another. A COSE key is 1 deep and an attestation object 3. */
export const MAX_CBOR_DEPTH = 8;

const UNSIGNED = 0;
const NEGATIVE = 1;
const BYTES = 2;
const TEXT = 3;
const ARRAY = 4;
const MAP = 5;
const TAG = 6;
const SIMPLE = 7;

const FALSE = 20;
const TRUE = 21;

// Additional information 24 to 27 is followed by a 1, 2, 4 or 8-byte argument; 28 to 30 are reserved,
// and 31 marks an indefinite length, which CTAP2's canonical form forbids.
const ARGUMENT_BYTES: Readonly<Record<number, number>> = { 24: 1, 25: 2, 26: 4, 27: 8 };

class CborFault {
  constructor(readonly reason: CborFailure) {}
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

class Reader {
  private readonly view: DataView;

  constructor(
    private readonly bytes: Uint8Array,
    public offset: number,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private take(count: number): number {
    if (count > this.bytes.length - this.offset) {
      throw new CborFault("malformed");
    }
    const start = this.offset;
    this.offset += count;
    return start;
  }

  // The argument of an item's head. Values above 2^53 - 1 cannot be held exactly, and nothing WebAuthn
  // encodes reaches them, so they are refused.
  private argument(info: number): number {
    if (info < 24) {
      return info;
    }
    const size = ARGUMENT_BYTES[info];
    if (size === undefined) {
      throw new CborFault("malformed");
    }
    const at = this.take(size);
    if (size === 1) {
      return this.view.getUint8(at);
    }
    if (size === 2) {
      return this.view.getUint16(at);
    }
    if (size === 4) {
      return this.view.getUint32(at);
    }
    const high = this.view.getUint32(at);
    if (high > 0x1fffff) {
      throw new CborFault("unsupported");
    }
    return high * 2 ** 32 + this.view.getUint32(at + 4);
  }

  // A length or count. One past 2^53 - 1 claims more bytes than any input holds, so it is truncated input,
  // not an unsupported value. Nothing is allocated for a count: items are read one at a time, and a short
  // input fails at the first one missing.
  private length(info: number): number {
    try {
      return this.argument(info);
    } catch (error) {
      throw error instanceof CborFault && error.reason === "unsupported" ? new CborFault("malformed") : error;
    }
  }

  item(depth: number): CborValue {
    const head = this.view.getUint8(this.take(1));
    const major = head >> 5;
    const info = head & 0x1f;
    switch (major) {
      case UNSIGNED:
        return this.argument(info);
      case NEGATIVE: {
        const value = this.argument(info);
        // -1 - value leaves the exact range only for value = 2^53 - 1.
        if (value === Number.MAX_SAFE_INTEGER) {
          throw new CborFault("unsupported");
        }
        return -1 - value;
      }
      case BYTES: {
        const length = this.length(info);
        // A view, not a copy: callers only read the bytes, and the input is the package's own decode.
        const start = this.take(length);
        return this.bytes.subarray(start, start + length);
      }
      case TEXT: {
        const length = this.length(info);
        const start = this.take(length);
        try {
          return utf8.decode(this.bytes.subarray(start, start + length));
        } catch {
          throw new CborFault("malformed");
        }
      }
      case ARRAY: {
        const count = this.length(info);
        const inner = this.enter(depth);
        const items: CborValue[] = [];
        for (let index = 0; index < count; index++) {
          items.push(this.item(inner));
        }
        return items;
      }
      case MAP: {
        const count = this.length(info);
        const inner = this.enter(depth);
        const entries = new Map<CborKey, CborValue>();
        for (let index = 0; index < count; index++) {
          const key = this.item(inner);
          if (typeof key !== "number" && typeof key !== "string") {
            throw new CborFault("unsupported");
          }
          if (entries.has(key)) {
            throw new CborFault("duplicate_key");
          }
          entries.set(key, this.item(inner));
        }
        return entries;
      }
      case TAG:
        throw new CborFault("unsupported");
      case SIMPLE:
        if (info === FALSE || info === TRUE) {
          return info === TRUE;
        }
        // The break code 31 belongs only inside indefinite lengths; every other simple value and float
        // is not used by WebAuthn.
        throw new CborFault(info === 31 || (info >= 28 && info <= 30) ? "malformed" : "unsupported");
      default:
        throw new CborFault("malformed");
    }
  }

  private enter(depth: number): number {
    if (depth >= MAX_CBOR_DEPTH) {
      throw new CborFault("too_deep");
    }
    return depth + 1;
  }
}

/** Reads the one CBOR item that starts at `start`, and where it ends, so what follows can be read next. */
export function decodeCborItem(
  bytes: Uint8Array,
  start: number,
): { readonly ok: true; readonly value: CborValue; readonly end: number } | CborFailed {
  const reader = new Reader(bytes, start);
  try {
    const value = reader.item(0);
    return { ok: true, value, end: reader.offset };
  } catch (error) {
    if (error instanceof CborFault) {
      return { ok: false, reason: error.reason };
    }
    throw error;
  }
}

/** Reads `bytes` as exactly one CBOR item; bytes left after it make the input malformed. */
export function decodeCbor(bytes: Uint8Array): { readonly ok: true; readonly value: CborValue } | CborFailed {
  const result = decodeCborItem(bytes, 0);
  if (!result.ok) {
    return result;
  }
  return result.end === bytes.length ? { ok: true, value: result.value } : { ok: false, reason: "malformed" };
}
