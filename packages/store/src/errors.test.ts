import { createErrorRegistry } from "@codenhub/error";
import { describe, expect, it } from "vitest";

import { StoreError, storeErrors, type StoreErrorCode } from "./errors";

const CODES: readonly StoreErrorCode[] = [
  "store.read_failed",
  "store.write_failed",
  "store.quota_exceeded",
  "store.invalid_value",
];

describe("StoreError", () => {
  it("is an Error named StoreError", () => {
    const error = new StoreError("store.read_failed");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("StoreError");
  });

  it("keeps its code", () => {
    expect(new StoreError("store.quota_exceeded").code).toBe("store.quota_exceeded");
  });

  it.each(CODES)("has a message for %s", (code) => {
    expect(new StoreError(code).message).not.toBe("");
  });

  it("keeps the cause it is given", () => {
    const cause = new Error("disk failed");

    expect(new StoreError("store.write_failed", cause).cause).toBe(cause);
  });

  it("has no own cause when none is given", () => {
    expect(Object.hasOwn(new StoreError("store.invalid_value"), "cause")).toBe(false);
  });
});

describe("storeErrors", () => {
  it("has an entry for every code and no other", () => {
    expect(Object.keys(storeErrors).sort()).toEqual([...CODES].sort());
  });

  it.each(CODES)("gives %s the source store", (code) => {
    expect(storeErrors[code].source).toBe("store");
  });

  it.each(CODES)("gives %s a message without implementation terms", (code) => {
    expect(storeErrors[code].message).not.toMatch(/driver|backend|store\.|json|schema|quota/i);
  });

  it("registers in an @codenhub/error registry as its README shows", () => {
    const registry = createErrorRegistry();
    for (const [code, feedback] of Object.entries(storeErrors)) {
      registry.codes.add(code, feedback);
    }

    expect(registry.codes.get("store.quota_exceeded")).toEqual(storeErrors["store.quota_exceeded"]);
  });
});
