// A CBOR encoder for the software authenticator and the tests: the shortest form of each head, and map keys
// in insertion order.
import type { CborValue } from "../encoding/cbor";

function head(major: number, argument: number): number[] {
  if (argument < 24) {
    return [(major << 5) | argument];
  }
  if (argument < 0x100) {
    return [(major << 5) | 24, argument];
  }
  if (argument < 0x10000) {
    return [(major << 5) | 25, argument >> 8, argument & 0xff];
  }
  return [(major << 5) | 26, argument >>> 24, (argument >>> 16) & 0xff, (argument >>> 8) & 0xff, argument & 0xff];
}

function items(value: CborValue): number[] {
  if (typeof value === "boolean") {
    return [value ? 0xf5 : 0xf4];
  }
  if (typeof value === "number") {
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = new TextEncoder().encode(value);
    return [...head(3, bytes.length), ...bytes];
  }
  if (value instanceof Uint8Array) {
    return [...head(2, value.length), ...value];
  }
  if (value instanceof Map) {
    return [...head(5, value.size), ...[...value].flatMap(([key, entry]) => [...items(key), ...items(entry)])];
  }
  return [...head(4, (value as readonly CborValue[]).length), ...(value as readonly CborValue[]).flatMap(items)];
}

export function encodeCbor(value: CborValue): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(items(value));
}
