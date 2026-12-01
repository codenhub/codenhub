import type { CryptoErr, CryptoIssue, CryptoIssueCode, CryptoOk } from "./types";

/** Wraps a value in a frozen successful result. */
export const ok = <T>(value: T): CryptoOk<T> => Object.freeze({ ok: true as const, value });

/** Builds a frozen failed result with one issue. `params` names a check or a limit, never an input value. */
export const fail = (code: CryptoIssueCode, message: string, params?: Record<string, string | number>): CryptoErr => {
  const issue: CryptoIssue =
    params === undefined
      ? Object.freeze({ code, message })
      : Object.freeze({ code, message, params: Object.freeze(params) });
  return Object.freeze({ ok: false as const, error: Object.freeze({ issues: Object.freeze([issue] as const) }) });
};
