import { assertOrder, assertSize } from "../core/result";
import { report } from "../core/run";
import type { Message } from "../core/types";

/** The names of the size options, for the options a collection reads. */
export const SIZE_OPTIONS = "min max length";

/** Size constraints shared by arrays, sets, maps and records, where the size of a record is its number of keys. Every option is optional. */
export interface SizeOptions {
  /** Requires at least this many items. A non-negative integer. */
  min?: number | undefined;
  /** Allows at most this many items. A non-negative integer. */
  max?: number | undefined;
  /** Requires exactly this many items. A non-negative integer. */
  length?: number | undefined;
}

/**
 * Rejects a size option that is not a number, or not a non-negative integer, and limits no size can satisfy
 * together, since each is a mistake in the schema and not in the input. `noun` is what the messages call
 * the size, such as the length of a string.
 */
export function assertSizeOptions({ min, max, length }: SizeOptions, noun = "Size"): void {
  const lower = noun.toLowerCase();
  for (const [name, size] of [
    [`Minimum ${lower}`, min],
    [`Maximum ${lower}`, max],
    [noun, length],
  ] as const) {
    if (size !== undefined) {
      assertSize(name, size);
    }
  }
  assertOrder("min", min, "max", max);
  assertOrder("min", min, "length", length);
  assertOrder("length", length, "max", max);
}

/**
 * Reports each bound a size is outside of, at the value being validated, worded by `message`, and says
 * whether it reported any.
 */
export function reportSize(
  size: number,
  type: string,
  { min, max, length }: SizeOptions,
  message: Message | undefined,
): boolean {
  let isOutside = false;
  if (min !== undefined && size < min) {
    isOutside = true;
    report("too_small", { minimum: min, type }, message);
  }
  if (max !== undefined && size > max) {
    isOutside = true;
    report("too_big", { maximum: max, type }, message);
  }
  if (length !== undefined && size !== length) {
    isOutside = true;
    report(
      size < length ? "too_small" : "too_big",
      { [size < length ? "minimum" : "maximum"]: length, exact: true, type },
      message,
    );
  }
  return isOutside;
}
