import { describe, expect, it } from "vitest";

import {
  createAppError,
  createErrorRegistry,
  freezeRegistry,
  type ErrorRegistry,
  type ReadonlyErrorRegistry,
} from "./index";
import { browserErrorNames, browserErrorRegistry } from "./registries/browser";
import { nodeErrorNames, nodeErrorRegistry } from "./registries/node";

const NOT_FOUND = { message: "That file is gone.", messageKey: "error.app.fileGone", domExceptionOnly: true };

class NotFoundError extends Error {
  override name = "NotFoundError";
}

const domException = (name: string, message = "The object can not be found here."): DOMException =>
  new DOMException(message, name);

const plainError = (name: string, message = "The object can not be found here."): Error =>
  Object.assign(new Error(message), { name });

describe("domExceptionOnly", () => {
  it("should match a flagged name only on a DOMException", () => {
    const registry = createErrorRegistry();
    registry.names.add("NotFoundError", NOT_FOUND);

    expect(createAppError(domException("NotFoundError"), { registry })).toMatchObject({
      type: "known",
      code: "NotFoundError",
      messageKey: "error.app.fileGone",
    });
    expect(createAppError(new NotFoundError("Project 42 not found"), { registry })).toMatchObject({
      type: "unknown",
      code: null,
    });
  });

  it("should match an unflagged or false entry on any error with that name", () => {
    const registry = createErrorRegistry();
    registry.names.add("NotFoundError", { ...NOT_FOUND, domExceptionOnly: false });

    expect(createAppError(new NotFoundError("Project 42 not found"), { registry }).type).toBe("known");
  });

  it("should apply to a code alias, which then takes the code's words only for a DOMException", () => {
    const registry = createErrorRegistry();
    registry.codes.add("workspace.permission_denied", { message: "You can't change this folder." });
    registry.names.add("NotAllowedError", { code: "workspace.permission_denied", domExceptionOnly: true });

    expect(createAppError(domException("NotAllowedError"), { registry })).toMatchObject({
      type: "known",
      code: "workspace.permission_denied",
    });
    expect(createAppError(plainError("NotAllowedError"), { registry }).type).toBe("unknown");
  });

  it("should fall through to the next bucket when a flagged entry does not apply", () => {
    const registry = createErrorRegistry();
    registry.names.add("NotFoundError", NOT_FOUND);
    registry.messages.add("Project 42 not found", { message: "We couldn't find that project." });

    expect(createAppError(new NotFoundError("Project 42 not found"), { registry })).toMatchObject({
      type: "known",
      message: "We couldn't find that project.",
    });
  });

  it.each([
    ["messages", (registry: ErrorRegistry) => registry.messages.add("The object can not be found here", NOT_FOUND)],
    ["prefixes", (registry: ErrorRegistry) => registry.prefixes.add("The object can not", NOT_FOUND)],
    ["patterns", (registry: ErrorRegistry) => registry.patterns.add(/can not be found/, NOT_FOUND)],
  ])("should apply to %s", (_bucket, register) => {
    const registry = createErrorRegistry();
    register(registry);

    expect(createAppError(domException("SomeError"), { registry }).messageKey).toBe("error.app.fileGone");
    expect(createAppError(plainError("SomeError"), { registry }).type).toBe("unknown");
  });

  it("should match a DOMException found as the cause of another error", () => {
    const registry = createErrorRegistry();
    registry.names.add("NotFoundError", NOT_FOUND);

    const wrapped = new Error("Loading failed", { cause: domException("NotFoundError") });

    expect(createAppError(wrapped, { registry }).code).toBe("NotFoundError");
  });

  it("should reject the flag on a code, since a DOMException's code is never read", () => {
    const registry = createErrorRegistry();

    expect(() => registry.codes.add("E_GONE", NOT_FOUND)).toThrow(TypeError);
    expect(() =>
      registry.codes.addList([
        ["E_OK", { message: "Fine." }],
        ["E_GONE", NOT_FOUND],
      ]),
    ).toThrow(TypeError);
    expect(registry.codes.values()).toEqual([]);
  });

  it("should reject a merge whose source holds a flagged code, leaving the target unchanged", () => {
    const source: ReadonlyErrorRegistry = {
      codes: { get: () => undefined, values: () => [["E_GONE", NOT_FOUND]] },
      names: { get: () => undefined, values: () => [["NotFoundError", NOT_FOUND]] },
      messages: { get: () => undefined, values: () => [] },
      prefixes: { values: () => [] },
      patterns: { values: () => [] },
    };
    const registry = createErrorRegistry();

    expect(() => registry.merge(source)).toThrow(TypeError);
    expect(registry.names.values()).toEqual([]);
  });

  it.each([["yes"], [1], [null]])("should reject a non-boolean flag such as %j", (flag) => {
    const registry = createErrorRegistry();

    expect(() => registry.names.add("NotFoundError", { message: "Gone.", domExceptionOnly: flag as never })).toThrow(
      TypeError,
    );
    expect(() => registry.names.add("NotFoundError", { code: "E_GONE", domExceptionOnly: flag as never })).toThrow(
      TypeError,
    );
  });

  it("should keep the flag through values, merge, and freezeRegistry", () => {
    const registry = createErrorRegistry();
    registry.names.add("NotFoundError", NOT_FOUND);
    registry.names.add("NotAllowedError", { code: "workspace.permission_denied", domExceptionOnly: true });
    registry.patterns.add(/can not be found/, NOT_FOUND);

    const frozen = freezeRegistry(createErrorRegistry([registry]));

    expect(frozen.names.get("NotFoundError")).toEqual(NOT_FOUND);
    expect(frozen.names.get("NotAllowedError")).toEqual({
      code: "workspace.permission_denied",
      domExceptionOnly: true,
    });
    expect(frozen.patterns.values()[0]).toMatchObject({ domExceptionOnly: true });
    expect(createAppError(new NotFoundError("x"), { registry: frozen }).type).toBe("unknown");
  });

  it("should honor the flag from a hand-written registry", () => {
    const registry: ReadonlyErrorRegistry = {
      codes: { get: () => undefined, values: () => [] },
      names: { get: (name) => (name === "NotFoundError" ? NOT_FOUND : undefined), values: () => [] },
      messages: { get: () => undefined, values: () => [] },
      prefixes: { values: () => [] },
      patterns: { values: () => [] },
    };

    expect(createAppError(new NotFoundError("x"), { registry }).type).toBe("unknown");
    expect(createAppError(domException("NotFoundError"), { registry }).type).toBe("known");
  });
});

describe("browser preset names", () => {
  it.each(Object.keys(browserErrorNames).filter((name) => name !== "ChunkLoadError"))(
    "should word a %s DOMException, but not an application class with that name",
    (name) => {
      const registry = browserErrorRegistry;

      expect(createAppError(domException(name), { registry })).toMatchObject({ type: "known", code: name });
      expect(createAppError(plainError(name), { registry })).toMatchObject({ type: "unknown", code: null });
    },
  );

  it("should word ChunkLoadError on any error with that name, since webpack throws its own class", () => {
    expect(
      createAppError(plainError("ChunkLoadError", "Loading chunk 7 failed."), { registry: browserErrorRegistry }),
    ).toMatchObject({
      type: "known",
      code: "ChunkLoadError",
    });
  });
});

describe("Node.js preset names", () => {
  it("should word a TimeoutError DOMException, such as AbortSignal.timeout gives, but not a library's class", () => {
    expect(createAppError(domException("TimeoutError"), { registry: nodeErrorRegistry }).code).toBe("TimeoutError");
    expect(createAppError(plainError("TimeoutError"), { registry: nodeErrorRegistry }).type).toBe("unknown");
  });

  it("should word an AbortError on any error with that name, since Node's own AbortError is a plain Error", () => {
    expect(nodeErrorNames.AbortError).not.toHaveProperty("domExceptionOnly");
    expect(
      createAppError(plainError("AbortError", "The operation was aborted"), { registry: nodeErrorRegistry }).code,
    ).toBe("AbortError");
    expect(createAppError(domException("AbortError"), { registry: nodeErrorRegistry }).code).toBe("AbortError");
  });
});
