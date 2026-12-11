import { afterEach, describe, expect, expectTypeOf, it } from "vitest";

import {
  attemptAsync,
  createAppError,
  createErrorRegistry,
  defineErrors,
  getErrorRegistry,
  setErrorRegistry,
  type AppError,
  type Err,
} from "./index";

const NAME_MISSING = {
  message: "Give the project a name, then save again.",
  messageKey: "error.project.nameMissing",
  source: "my-app.projects",
};

const NOT_FOUND = { message: "We couldn't find that project." };

const defineProjectErrors = () =>
  defineErrors({
    "project.name_missing": NAME_MISSING,
    "project.not_found": NOT_FOUND,
  });

describe("defineErrors", () => {
  const initialRegistry = getErrorRegistry();

  afterEach(() => {
    setErrorRegistry(initialRegistry);
  });

  it("should raise a known error with the definition's feedback when the global registry lacks the code", () => {
    setErrorRegistry(createErrorRegistry());
    const projectErrors = defineProjectErrors();

    const error = projectErrors.create("project.name_missing");

    expect(error).toMatchObject({
      type: "known",
      code: "project.name_missing",
      message: NAME_MISSING.message,
      messageKey: NAME_MISSING.messageKey,
      source: NAME_MISSING.source,
      isRetryable: false,
      details: null,
    });
  });

  it("should prefer the definition's feedback over a global mapping for the same code", () => {
    const registry = createErrorRegistry();
    registry.codes.add("project.not_found", { message: "Global wording." });
    setErrorRegistry(registry);

    expect(defineProjectErrors().create("project.not_found").message).toBe(NOT_FOUND.message);
  });

  it("should return an Err holding the error, with details attached", () => {
    const result = defineProjectErrors().err("project.name_missing", { details: { field: "name" } });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("project.name_missing");
    expect(result.error.details).toEqual({ field: "name" });
    expectTypeOf(result).toEqualTypeOf<Err>();
  });

  it("should keep the code when the error passes through attemptAsync", async () => {
    setErrorRegistry(createErrorRegistry());
    const projectErrors = defineProjectErrors();

    const result = await attemptAsync(async () => {
      throw projectErrors.create("project.not_found");
    });

    expect(!result.ok && projectErrors.is(result.error, "project.not_found")).toBe(true);
  });

  it("should throw a TypeError for a code it does not define", () => {
    const projectErrors = defineProjectErrors();

    // @ts-expect-error - a code outside the definition is a type error.
    expect(() => projectErrors.create("project.name_mising")).toThrow(TypeError);
    // @ts-expect-error - a code outside the definition is a type error.
    expect(() => projectErrors.err("project.name_mising")).toThrow(TypeError);
    // An inherited property is not a definition.
    // @ts-expect-error - a code outside the definition is a type error.
    expect(() => projectErrors.create("toString")).toThrow(TypeError);
  });

  it("should reject invalid details as createAppError does", () => {
    const projectErrors = defineProjectErrors();

    expect(() => projectErrors.create("project.not_found", { details: { id: 1n } })).toThrow(TypeError);
  });

  it("should keep details as JSON.stringify writes them, as createAppError does", () => {
    const at = new Date("2026-12-10T12:00:00.000Z");

    expect(defineProjectErrors().create("project.not_found", { details: { at } }).details).toEqual({
      at: "2026-12-10T12:00:00.000Z",
    });
  });

  describe("with a cause", () => {
    const caught = Object.assign(new Error("duplicate key value violates unique constraint"), { code: "23505" });

    it("should keep the cause as the error's cause and originalError, and its own code and words", () => {
      const projectErrors = defineProjectErrors();

      const error = projectErrors.create("project.not_found", { cause: caught, details: { id: 7 } });

      expect(error.cause).toBe(caught);
      expect(error.originalError).toBe(caught);
      expect(error).toMatchObject({ type: "known", code: "project.not_found", message: NOT_FOUND.message });
      expect(error.details).toEqual({ id: 7 });
      expect(error.toJSON()).not.toHaveProperty("cause");
      expect(projectErrors.err("project.not_found", { cause: caught }).error.cause).toBe(caught);
    });

    it("should keep a plain { code } as the cause when none is given", () => {
      const error = defineProjectErrors().create("project.not_found");

      expect(error.originalError).toEqual({ code: "project.not_found" });
      expect(error.cause).toBe(error.originalError);
    });

    // A layer that classifies again with its own registry, as attemptAsync(run, { registry }) does,
    // must not have the database error replace the code the application chose.
    it("should be classified again from its code, not its cause, when a registry is supplied", () => {
      const projectErrors = defineProjectErrors();
      const registry = createErrorRegistry();
      registry.codes.add("23505", { message: "That value already exists." });
      const error = projectErrors.create("project.not_found", { cause: caught });

      expect(createAppError(error, { registry })).toBe(error);
      expect(createAppError(new Error("checkout failed", { cause: error }), { registry })).toMatchObject({
        code: "project.not_found",
      });
    });

    it("should take a supplied registry's words for its own code", () => {
      const projectErrors = defineProjectErrors();
      const registry = createErrorRegistry();
      registry.codes.add("project.not_found", { message: "No such project." });
      const reworded = createAppError(projectErrors.create("project.not_found", { cause: caught }), { registry });

      expect(reworded).toMatchObject({ code: "project.not_found", message: "No such project." });
    });

    it("should keep its code when it passes through attemptAsync with a registry", async () => {
      const projectErrors = defineProjectErrors();
      const registry = createErrorRegistry();
      registry.codes.add("23505", { message: "That value already exists." });

      const result = await attemptAsync(
        async () => {
          throw projectErrors.create("project.not_found", { cause: caught });
        },
        { registry },
      );

      expect(!result.ok && result.error.code).toBe("project.not_found");
    });
  });

  it("should tell its own errors apart by code", () => {
    const projectErrors = defineProjectErrors();
    const error = projectErrors.create("project.not_found");

    expect(projectErrors.is(error)).toBe(true);
    expect(projectErrors.is(error, "project.not_found")).toBe(true);
    expect(projectErrors.is(error, "project.name_missing")).toBe(false);
  });

  it("should not claim an error whose code it does not define, or a value that is not an AppError", () => {
    const projectErrors = defineProjectErrors();
    const registry = createErrorRegistry();
    registry.codes.add("billing.declined", { message: "The card was declined." });

    expect(projectErrors.is(createAppError({ code: "billing.declined" }, { registry }))).toBe(false);
    expect(projectErrors.is(createAppError(new Error("boom")))).toBe(false);
    expect(projectErrors.is({ code: "project.not_found" })).toBe(false);
    expect(projectErrors.is(undefined)).toBe(false);
  });

  it("should recognize an error with a defined code that it did not raise", () => {
    const projectErrors = defineProjectErrors();
    const registry = createErrorRegistry([projectErrors.registry]);

    const error = createAppError({ code: "project.not_found" }, { registry });

    expect(projectErrors.is(error, "project.not_found")).toBe(true);
  });

  it("should narrow the code with is", () => {
    const projectErrors = defineProjectErrors();
    const error: unknown = projectErrors.create("project.not_found");

    if (projectErrors.is(error)) {
      expectTypeOf(error).toExtend<AppError>();
      expectTypeOf(error.code).toEqualTypeOf<"project.name_missing" | "project.not_found">();
    }

    if (projectErrors.is(error, "project.not_found")) {
      expectTypeOf(error.code).toEqualTypeOf<"project.not_found">();
    }

    // @ts-expect-error - a code outside the definition is a type error.
    expect(projectErrors.is(error, "project.not_fund")).toBe(false);
    // @ts-expect-error - a narrower type than the code checked would claim more than is true.
    expect(projectErrors.is<"project.not_found">(projectErrors.create("project.name_missing"))).toBe(true);
  });

  it("should expose a read-only registry that merges into another", () => {
    const projectErrors = defineProjectErrors();
    const registry = createErrorRegistry();

    registry.merge(projectErrors.registry);

    expect(registry.codes.get("project.name_missing")).toEqual(NAME_MISSING);
    expect("add" in projectErrors.registry.codes).toBe(false);
  });

  it("should not change when the object it was given changes", () => {
    const definitions: Record<string, { message: string }> = { "project.not_found": { message: "Before." } };
    const projectErrors = defineErrors(definitions);

    definitions["project.not_found"] = { message: "After." };
    definitions["project.added_later"] = { message: "Added later." };

    expect(projectErrors.create("project.not_found").message).toBe("Before.");
    expect(() => projectErrors.create("project.added_later")).toThrow(TypeError);
  });

  it("should not accept domExceptionOnly, which a code can never use", () => {
    // @ts-expect-error - a DOMException's code is never read, so the flag cannot apply to a code.
    expect(() => defineErrors({ "project.not_found": { ...NOT_FOUND, domExceptionOnly: true } })).toThrow(TypeError);
  });

  it.each([
    ["null", null],
    ["an array", [["project.not_found", NOT_FOUND]]],
    [
      "a class instance",
      new (class Definitions {
        "project.not_found" = NOT_FOUND;
      })(),
    ],
    ["an empty object", {}],
    ["a mapping without a message", { "project.not_found": { messageKey: "error.project.notFound" } }],
    ["a code alias", { "project.not_found": { code: "project.missing" } }],
    ["an empty code", { " ": NOT_FOUND }],
    ["a code with whitespace around it", { " project.not_found": NOT_FOUND }],
  ])("should throw a TypeError for %s", (_label, definitions) => {
    expect(() => defineErrors(definitions as never)).toThrow(TypeError);
  });
});
