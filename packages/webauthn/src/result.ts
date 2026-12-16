import type { WebAuthnErr, WebAuthnIssue, WebAuthnIssueCode, WebAuthnOk } from "./types";

// Freezes the plain objects and arrays a result holds. Results are built here from known shapes, so the
// walk needs no guard against cycles or accessors.
export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !ArrayBuffer.isView(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

export const ok = <T>(value: T): WebAuthnOk<T> => deepFreeze({ ok: true, value });

export function fail(code: WebAuthnIssueCode, path?: readonly string[], params?: WebAuthnIssue["params"]): WebAuthnErr {
  const issue: WebAuthnIssue = { code, ...(path && { path }), ...(params && { params }) };
  return deepFreeze({ ok: false, error: { issues: [issue] } });
}

// An own data property of an untrusted value, or undefined. A getter or a proxy trap never runs, so reading
// the response cannot throw or change it.
export function field(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}
