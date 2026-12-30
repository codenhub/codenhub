import { runOf } from "../core/child";
import { toValidator } from "../core/make";
import { assertUnshared } from "../core/result";
import { after, count, cut, detached, FAIL, straighten, type Run } from "../core/run";
import type { AnyValidator, Composed, Infer, ValidationIssue } from "../core/types";
import { NO_WORDS } from "../core/words";
import type { AnyFunction } from "../primitives/func";
import type { LiteralValue } from "../primitives/literal";

/**
 * A primitive fallback, or a function that receives the issues and returns the fallback. An object or a
 * list would be shared by every result, so it is returned by a function. When a function is among the
 * types of the fallback, only the function that returns it is accepted, since the fallback itself would be
 * called.
 */
type Replacement<T> = [Extract<T, AnyFunction>] extends [never]
  ? (T & LiteralValue) | ((issues: readonly ValidationIssue[]) => T)
  : (issues: readonly ValidationIssue[]) => T;

/**
 * Wraps a validator so a value that fails it is replaced by a fallback instead of being rejected.
 * The result never fails.
 *
 * @remarks
 * The fallback is trusted and is not validated. A function is called with the issues that were
 * found, so it can log them, and its return value becomes the result. A function that reads an argument,
 * such as `Array` or `String`, is given those issues too, so wrap it: `() => []`, not `Array`. A primitive is used as it is. An
 * object or an array must come from a function, such as `() => []`, since one value would be shared by
 * every result and a change to one would show up in the next: the types reject it, and so does
 * `fallback` when it is created. A fallback that is itself a function has to be
 * returned from one, `fallback(func(), () => noop)`, which the types require when the wrapped validator
 * can produce a function. Use this sparingly: it turns
 * bad input into a valid-looking value, so reserve it for data where a sensible default is safer
 * than an error, such as a stored preference that may be out of date.
 *
 * @example
 * ```ts
 * const pageSize = fallback(number({ int: true, min: 1, max: 100 }), 20);
 * pageSize(50); // { ok: true, value: 50 }
 * pageSize("lots"); // { ok: true, value: 20 }
 * ```
 *
 * @typeParam TValidator - The wrapped validator.
 * @param validator - The validator to try first.
 * @param value - The fallback, or a function that receives the issues and returns it.
 * @returns A validator that produces the wrapped type and never fails.
 * @throws {TypeError} When `validator` is not a validator of this copy of the package, or `value` is an object or an array.
 */
/* @__NO_SIDE_EFFECTS__ */
export function fallback<TValidator extends AnyValidator>(
  validator: TValidator,
  value: Replacement<Infer<TValidator>>,
): Composed<TValidator, Infer<TValidator>> {
  // A child that is not a validator of this copy of the package is a mistake in the schema, so it is named here.
  const runInner = runOf(validator, "validator");
  assertUnshared("A fallback object", value);
  const replace = (produced: unknown, from: number): unknown => {
    if (produced !== FAIL) {
      return produced;
    }
    // Taken out of the validation, so the parent of this validator never sees what was replaced.
    const found = straighten(cut(from) ?? []);
    return typeof value === "function"
      ? detached(value as (issues: readonly ValidationIssue[]) => unknown, found)
      : value;
  };
  const run: Run = (input) => after(runInner.w, count(), runInner(input), replace);
  run.w = runInner.w;
  // It reports nothing, so it has no words, its validator's included.
  return toValidator(run, { kind: "fallback", inner: validator, value }, NO_WORDS);
}
