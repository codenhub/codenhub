import type { Factory } from "../core/types";
import { string, type StringOptions } from "../primitives/string";
import { coercing } from "./coerce";

/**
 * Creates a validator for text that also accepts finite numbers, bigints and booleans, converting them to
 * their string form, then applies the same constraints as {@link string}.
 *
 * @remarks
 * `NaN` and `Infinity`, `null`, `undefined`, objects, arrays, functions and symbols are not converted: guessing what an
 * object should look like as text would hide bugs. A value that cannot be converted fails with
 * `invalid_type` and `coerced: true` in `params`.
 *
 * @example
 * ```ts
 * coerceString({ min: 2 })(12); // { ok: true, value: "12" }
 * coerceString()(null); // { ok: false, ... }, code "invalid_type"
 * ```
 *
 * @param options - Constraints and clean-up, exactly as for `string`.
 * @returns A validator that produces a string.
 * @throws {RangeError} When `min`, `max` or `length` is not a non-negative integer, or no length satisfies them together.
 * @throws {TypeError} When `min`, `max` or `length` is not a number, `case` is not `"lower"` or `"upper"`, or a
 * check is not a function.
 */
export const coerceString: Factory<
  string,
  StringOptions,
  string | number | bigint | boolean
> = /* @__NO_SIDE_EFFECTS__ */ (...args: unknown[]) =>
  coercing("string", string(...(args as [])), args, (input) =>
    typeof input === "string" ||
    (typeof input === "number" && Number.isFinite(input)) ||
    typeof input === "bigint" ||
    typeof input === "boolean"
      ? [String(input)]
      : undefined,
  ) as never;
