import type { ErrorFeedback } from "@codenhub/error";

/** Why a store call failed, as {@link StoreError.code} names it. */
export type StoreErrorCode =
  /** The backend failed while reading a value or listing keys. */
  | "store.read_failed"
  /** The backend failed while writing or removing a value. */
  | "store.write_failed"
  /** The backend refused a write because its storage is full. */
  | "store.quota_exceeded"
  /** The stored text is not JSON, or the store's schema rejected the value it holds. */
  | "store.invalid_value";

const MESSAGES: Readonly<Record<StoreErrorCode, string>> = {
  "store.read_failed": "The store's driver failed to read.",
  "store.write_failed": "The store's driver failed to write.",
  "store.quota_exceeded": "The store's driver is out of space.",
  "store.invalid_value": "The stored value is not valid.",
};

/**
 * A store call that failed for a reason outside the caller's code: the backend, or the data it holds.
 *
 * @remarks
 * The message names what failed, never the key or the value. `cause` holds the backend's own error for
 * `store.read_failed`, `store.write_failed` and `store.quota_exceeded`; a backend's message may name the
 * key, such as a file path, so treat `cause` as you would the key before logging it.
 */
export class StoreError extends Error {
  /** Stable failure category; `storeErrors` has a message for each. */
  readonly code: StoreErrorCode;

  /**
   * @param code - The failure category.
   * @param cause - The backend's error, when there is one.
   */
  constructor(code: StoreErrorCode, cause?: unknown) {
    super(MESSAGES[code], cause === undefined ? undefined : { cause });
    this.name = "StoreError";
    this.code = code;
  }
}

/**
 * End-user feedback for every {@link StoreErrorCode}, for registering in an `@codenhub/error` registry.
 *
 * @example
 * With `getErrorRegistry` imported from `@codenhub/error`:
 * ```ts
 * for (const [code, feedback] of Object.entries(storeErrors)) {
 *   getErrorRegistry().codes.add(code, feedback);
 * }
 * ```
 */
// `satisfies` rather than a type annotation, so the published declarations do not import
// `@codenhub/error`, which is only a dev dependency.
export const storeErrors = {
  "store.read_failed": {
    message: "We couldn't load your saved data. Try again in a moment.",
    source: "store",
  },
  "store.write_failed": {
    message: "We couldn't save your changes. Try again in a moment.",
    source: "store",
  },
  "store.quota_exceeded": {
    message: "We couldn't save your changes because storage is full. Free up some space and try again.",
    source: "store",
  },
  "store.invalid_value": {
    message: "We couldn't read your saved data because it is damaged or out of date.",
    source: "store",
  },
} as const satisfies Readonly<Record<StoreErrorCode, ErrorFeedback>>;
