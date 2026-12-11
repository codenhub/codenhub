import { freezeFeedback } from "./bucket";
import { createDefinedAppError, isAppError, isPlainObject } from "./create-app-error";
import { createErrorRegistry, freezeRegistry } from "./registry";
import { err as toErr, type Err } from "./result";
import type { AppError, AppErrorOptions, ErrorFeedback, ReadonlyErrorRegistry } from "./types";

/** Options for raising one of a definition's errors. */
type DefinedErrorOptions = Pick<AppErrorOptions, "details"> & {
  /**
   * The failure behind this error, such as the database error caught while saving. It becomes the
   * error's `cause` and `originalError`, so logs and error trackers show it, and it never changes
   * the error's code or words: a registry that classifies the error again reads its code, not this.
   */
  readonly cause?: unknown;
};

/**
 * The errors one `defineErrors` call defines: a way to raise each code, to recognize it, and the
 * registry that words it.
 *
 * @typeParam Code - The codes the definition holds.
 */
export interface DefinedErrors<Code extends string> {
  /**
   * A read-only registry holding each code and its feedback. Merge it into the global registry
   * so a raw `{ code }` from elsewhere, such as a server response, gets the same words.
   */
  readonly registry: ReadonlyErrorRegistry;

  /**
   * Creates a `"known"` AppError for a code this definition holds, worded from this definition
   * whatever the global registry contains.
   *
   * @param code - One of the definition's codes.
   * @param options - `details` to attach, as `createAppError` takes them, and the `cause` behind it.
   * @returns A new AppError whose `code` is `code`. Its `cause` and `originalError` are `cause` when
   * one is given, and a plain `{ code }` object otherwise.
   * @throws {TypeError} If `code` is not one of the definition's codes, or `details` is invalid.
   */
  create(code: Code, options?: DefinedErrorOptions): AppError;

  /**
   * Same as `create`, wrapped in a failed `Result`.
   *
   * @param code - One of the definition's codes.
   * @param options - `details` to attach, as `createAppError` takes them, and the `cause` behind it.
   * @returns An `Err` holding a new AppError whose `code` is `code`.
   * @throws {TypeError} If `code` is not one of the definition's codes, or `details` is invalid.
   */
  err(code: Code, options?: DefinedErrorOptions): Err;

  /**
   * Tells whether a value is an AppError carrying one of this definition's codes, or the given
   * one, and narrows its `code` to match. An AppError with the same code that another registry
   * classified counts too, since the code is what identifies it.
   *
   * @param value - Any value, such as `result.error` or a caught error.
   * @param code - One of the definition's codes. Without it, any of them matches.
   * @returns `true` when `value` is an AppError whose `code` is `code`, or any defined code.
   */
  is<Matched extends Code>(value: unknown, code: Matched): value is AppError & { readonly code: Matched };

  /**
   * Tells whether a value is an AppError carrying any of this definition's codes, and narrows its
   * `code` to them.
   *
   * @param value - Any value, such as `result.error` or a caught error.
   * @returns `true` when `value` is an AppError whose `code` is one of the definition's codes.
   */
  is(value: unknown): value is AppError & { readonly code: Code };
}

/**
 * Defines a set of error codes and their feedback in one place, and returns typed functions to
 * raise and recognize them. A code outside the set is a type error wherever a code is passed, so
 * a typo cannot raise an error that nothing classifies.
 *
 * The errors are worded from the definition itself, so they keep their code and words even when
 * the global registry was never set up, as in a unit test.
 *
 * @example
 * ```ts
 * export const projectErrors = defineErrors({
 *   "project.name_missing": { message: "Give the project a name, then save again." },
 *   "project.save_failed": { message: "We couldn't save the project. Try again in a moment." },
 * });
 *
 * return projectErrors.err("project.name_missing", { details: { field: "name" } });
 *
 * // Keep the failure that caused it, for logs and error trackers.
 * return projectErrors.err("project.save_failed", { cause: caught });
 * ```
 *
 * @param definitions - A plain object from each code to its feedback. It is copied, so changing
 * it later changes nothing. A code alias is not accepted: a code defined here carries its own
 * words.
 * @returns The definition's registry and its `create`, `err`, and `is` functions.
 * @throws {TypeError} If `definitions` is not a non-empty plain object, a code is empty or has
 * whitespace around it, or a feedback is invalid.
 */
export function defineErrors<const Code extends string>(
  definitions: Readonly<Record<Code, Omit<ErrorFeedback, "domExceptionOnly">>>,
): DefinedErrors<Code> {
  if (typeof definitions !== "object" || definitions === null || !isPlainObject(definitions)) {
    throw new TypeError("defineErrors expects a plain object from each code to its feedback.");
  }

  const entries = Object.entries<ErrorFeedback>(definitions).map(([code, feedback]): [string, ErrorFeedback] => {
    if (code.trim().length === 0 || code.trim() !== code) {
      throw new TypeError(`defineErrors codes must be non-empty and have no whitespace around them: "${code}".`);
    }

    // freezeFeedback, unlike the code bucket, rejects an alias, which has no message of its own.
    return [code, freezeFeedback(feedback)];
  });

  if (entries.length === 0) {
    throw new TypeError("defineErrors expects at least one code.");
  }

  const codes = new Set(entries.map(([code]) => code));
  const mutableRegistry = createErrorRegistry();
  mutableRegistry.codes.addList(entries);
  const registry = freezeRegistry(mutableRegistry);

  const create = (code: Code, options: DefinedErrorOptions = {}): AppError => {
    if (!codes.has(code)) {
      throw new TypeError(`defineErrors has no code "${String(code)}".`);
    }

    return createDefinedAppError(code, registry, options.details, options.cause);
  };

  const is = (value: unknown, code?: Code): value is AppError & { readonly code: Code } =>
    isAppError(value) && value.code !== null && (code === undefined ? codes.has(value.code) : value.code === code);

  const defined: DefinedErrors<Code> = {
    registry,
    create,
    err: (code: Code, options?: DefinedErrorOptions): Err => toErr(create(code, options)),
    is: is as DefinedErrors<Code>["is"],
  };

  return Object.freeze(defined);
}
