import { leaf } from "../core/leaf";
import { toValidator } from "../core/make";
import { assertBounds, assertOption, assertOrder, describeType } from "../core/result";
import { report } from "../core/run";
import { split } from "../core/split";
import type { Factory, Message, MessageOptions } from "../core/types";
import { wordInteger, wordSize, wordType } from "../core/words";

/**
 * Constraints and clean-up for {@link number}. Every option is optional. Rarer constraints, such as
 * `multipleOf` or `nonZero`, are checks given after the options.
 */
export interface NumberOptions extends MessageOptions {
  /** Requires a value of at least this. */
  min?: number | undefined;
  /** Requires a value of at most this. */
  max?: number | undefined;
  /** Requires a value strictly greater than this. */
  gt?: number | undefined;
  /** Requires a value strictly less than this. */
  lt?: number | undefined;
  /**
   * Requires a whole number.
   *
   * @defaultValue false
   */
  int?: boolean | undefined;
  /**
   * Requires a whole number that a double represents exactly, that is within `Number.MAX_SAFE_INTEGER`.
   *
   * @defaultValue false
   */
  safeInt?: boolean | undefined;
  /** Moves the value into this range instead of rejecting it, before the constraints run and in the output. */
  clamp?: { min: number; max: number } | undefined;
}

const outOfRange = (side: "min" | "max", bound: number, isInclusive: boolean, message: Message | undefined): unknown =>
  report(
    side === "min" ? "too_small" : "too_big",
    {
      [side === "min" ? "minimum" : "maximum"]: bound,
      inclusive: isInclusive,
      type: "number",
    },
    message,
  );

const invalidValue = (format: string, message: Message | undefined): unknown =>
  report("invalid_value", { type: "number", format }, message);

const WORDS = [wordType, wordSize, wordInteger];

const isNumber = (input: unknown): boolean => typeof input === "number" && Number.isFinite(input);

/**
 * Creates a validator for finite numbers. `NaN` and the infinities are always rejected.
 *
 * @remarks
 * `clamp` runs first, then every constraint on the clamped number, each failing one reporting its own
 * issue, and the checks once every constraint has passed. `clamp` moves a finite number into its range;
 * an infinity is rejected before it, as by every `number`, since it more often means a fault upstream
 * than a value to clamp.
 *
 * @example
 * ```ts
 * const age = number({ int: true, min: 0, max: 130 });
 * age(42); // { ok: true, value: 42 }
 * age(-1); // { ok: false, error: { issues: [{ code: "too_small", ... }] } }
 * number({ min: 0 }, multipleOf(0.01)); // money
 * ```
 *
 * @throws {TypeError} When a bound is not a number, `int` or `safeInt` is not a boolean, or `clamp` is not a range with
 * a number `min` and `max`.
 * @throws {RangeError} When a bound is `NaN`, a lower bound is `Infinity` or an upper one `-Infinity`,
 * no number can satisfy the bounds together, or `clamp`
 * has a `NaN` bound, a minimum of `Infinity` or a maximum of `-Infinity`, a minimum above its maximum,
 * or a range whose every value breaks a bound. Bounds
 * that hold numbers but no whole one, such as `{ int: true, gt: 1, lt: 2 }`, are not caught here, and
 * reject every input.
 */
export const number: Factory<number, NumberOptions> = /* @__NO_SIDE_EFFECTS__ */ (...args: unknown[]) => {
  const [options, checks] = split<NumberOptions, number>(args, "min max gt lt int safeInt clamp");
  const { min, max, gt, lt, int, safeInt, message } = options;
  const range: unknown = options.clamp;
  if (range !== undefined && (typeof range !== "object" || range === null || Array.isArray(range))) {
    throw new TypeError(`clamp must be a range with a number min and max, received ${describeType(range)}`);
  }
  // Copied, so changing the range after the validator is made changes nothing.
  const clamp = options.clamp && { min: options.clamp.min, max: options.clamp.max };
  assertOption("int", int, "boolean");
  assertOption("safeInt", safeInt, "boolean");
  for (const [name, bound] of Object.entries({ min, max, gt, lt })) {
    assertOption(name, bound, "number");
    if (Number.isNaN(bound)) {
      throw new RangeError(`${name} must be a number, received NaN`);
    }
    // Only finite numbers pass, so a lower bound of Infinity or an upper one of -Infinity shuts out all.
    if (bound === (name === "min" || name === "gt" ? Infinity : -Infinity)) {
      throw new RangeError(`No finite number can satisfy ${name} ${bound}`);
    }
  }
  assertBounds(options);
  if (clamp !== undefined) {
    for (const [name, bound] of Object.entries(clamp)) {
      // Both are required, so a missing one is named as undefined rather than taken for no option.
      if (typeof bound !== "number") {
        throw new TypeError(`clamp.${name} must be a number, received ${describeType(bound)}`);
      }
    }
    if (Number.isNaN(clamp.min) || Number.isNaN(clamp.max)) {
      throw new RangeError("clamp bounds must be numbers, received NaN");
    }
    // A range from Infinity, or up to -Infinity, would clamp every number to an infinity, which `number`
    // never produces.
    if (clamp.min === Infinity || clamp.max === -Infinity) {
      throw new RangeError(`No finite number can satisfy clamp ${clamp.min} to ${clamp.max}`);
    }
    if (clamp.min > clamp.max) {
      throw new RangeError(`clamp minimum ${clamp.min} is greater than maximum ${clamp.max}`);
    }
    // Every value leaves the clamp inside its range, so a bound that range lies wholly outside of rejects all.
    assertOrder("min", min, "clamp.max", clamp.max);
    assertOrder("gt", gt, "clamp.max", clamp.max, true);
    assertOrder("clamp.min", clamp.min, "max", max);
    assertOrder("clamp.min", clamp.min, "lt", lt, true);
  }

  // `int: false` and `safeInt: false` ask for nothing, as leaving them out does.
  const isPlain =
    clamp === undefined &&
    min === undefined &&
    max === undefined &&
    gt === undefined &&
    lt === undefined &&
    int !== true &&
    safeInt !== true;
  // A number no option reads is the value as it is, and is passed without a list for issues it cannot have.
  const run = leaf<number>(
    "number",
    isNumber,
    message,
    checks,
    isPlain
      ? undefined
      : (input) => {
          const value = clamp === undefined ? input : Math.min(Math.max(input, clamp.min), clamp.max);
          if (min !== undefined && value < min) {
            outOfRange("min", min, true, message);
          }
          if (gt !== undefined && value <= gt) {
            outOfRange("min", gt, false, message);
          }
          if (max !== undefined && value > max) {
            outOfRange("max", max, true, message);
          }
          if (lt !== undefined && value >= lt) {
            outOfRange("max", lt, false, message);
          }
          if (int === true && !Number.isInteger(value)) {
            invalidValue("int", message);
          } else if (safeInt === true && !Number.isSafeInteger(value)) {
            // A fraction that int already reported is not reported again as an unsafe integer.
            invalidValue("safeInt", message);
          }
          return value;
        },
  );
  // The range the validator clamps to, and not the caller's object, which may change after.
  const read = clamp === undefined ? options : Object.freeze({ ...options, clamp: Object.freeze(clamp) });
  return toValidator(run, { kind: "number", options: read, checks }, WORDS) as never;
};
