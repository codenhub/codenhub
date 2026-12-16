import { describe, expect, it } from "vitest";

import { manglePrivate } from "./mangle-private.ts";

describe("manglePrivate", () => {
  it("converts internal-only fields and methods on unexported classes to ES #private", () => {
    const source = [
      "class InternalToast {",
      "  constructor(label) {",
      "    this.currentRootClassName = label;",
      "    this.autoDismissTimerId = null;",
      "  }",
      "  restartAutoDismissIfShown() {",
      "    this.autoDismissTimerId = 1;",
      "    return this.currentRootClassName;",
      "  }",
      "  show() {",
      "    return this.restartAutoDismissIfShown();",
      "  }",
      "}",
      "export function createToast(label) {",
      "  const toast = new InternalToast(label);",
      "  return { show: () => toast.show() };",
      "}",
    ].join("\n");

    const result = manglePrivate(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["InternalToast"]);
    expect(result!.records).toBe(3);
    expect(result!.code).toContain("#currentRootClassName;");
    expect(result!.code).toContain("#autoDismissTimerId;");
    expect(result!.code).toContain("#restartAutoDismissIfShown()");
    expect(result!.code).toContain("this.#currentRootClassName = label;");
    // `show` is accessed via `toast.show()` outside the class, so it must stay public.
    expect(result!.code).toContain("show() {");
    expect(result!.code).not.toContain("#show()");
  });

  it("skips exported classes, subclassed bases, and properties accessed on other receivers", () => {
    const source = [
      "export class ExportedBox {",
      "  constructor() { this.internalState = 1; }",
      "  readInternalState() { return this.internalState; }",
      "}",
      "class Base {",
      "  constructor() { this.sharedSecret = 2; }",
      "}",
      "class Child extends Base {",
      "  read() { return this.sharedSecret; }",
      "}",
      "export const make = () => new Child().read();",
    ].join("\n");

    expect(manglePrivate(source)).toBeUndefined();
  });

  it("skips members referenced inside nested non-arrow functions where this is rebound", () => {
    const source = [
      "class Rebound {",
      "  constructor() { this.reboundField = 1; }",
      "  run() { return function () { return this.reboundField; }; }",
      "}",
      "export const make = () => new Rebound().run();",
    ].join("\n");

    expect(manglePrivate(source)).toBeUndefined();
  });
});
