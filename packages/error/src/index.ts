/**
 * Typed error normalization, result helpers, and the error registry.
 *
 * @packageDocumentation
 */

export { appErrorFromJSON, createAppError, isAppError } from "./create-app-error";
export { DEFAULT_APP_ERROR_MESSAGE } from "./default-message";
export { defineErrors, type DefinedErrors } from "./define-errors";
export { createErrorRegistry, getErrorRegistry, setErrorRegistry, freezeRegistry } from "./registry";
export {
  all,
  andThen,
  andThenAsync,
  attempt,
  attemptAsync,
  err,
  map,
  mapAsync,
  match,
  ok,
  orElse,
  orElseAsync,
  unwrap,
  unwrapOr,
  type Err,
  type Ok,
  type Result,
} from "./result";
export type {
  AppError,
  AppErrorOptions,
  AppErrorSource,
  AppErrorType,
  ErrorCodeAlias,
  ErrorFeedback,
  ErrorMapping,
  ErrorPatternDefinition,
  ErrorPatternRegistryBucket,
  ErrorPrefixDefinition,
  ErrorPrefixRegistryBucket,
  ErrorRegistry,
  ErrorRegistryBucket,
  ReadonlyErrorRegistry,
} from "./types";
