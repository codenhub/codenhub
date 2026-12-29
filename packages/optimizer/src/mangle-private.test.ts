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

  it("skips escaping instances, subclasses, static members, nested classes, delete, and #private collisions", () => {
    const escaping = [
      "class Result {",
      "  constructor(value, error) { this.value = value; this.error = error; }",
      "  isOk() { return this.error === null; }",
      "}",
      "export function createResult(v) { return new Result(v, null); }",
    ].join("\n");
    expect(manglePrivate(escaping)).toBeUndefined();

    const unsafeThis = [
      "class Bag {",
      "  constructor() { this.alpha = 1; this.beta = 2; }",
      "  clone() { return { ...this }; }",
      "}",
      "const bag = new Bag();",
      "export const run = () => bag.clone();",
    ].join("\n");
    expect(manglePrivate(unsafeThis)).toBeUndefined();

    const collisionAndDelete = [
      "class Cache {",
      "  #state = 0;",
      "  constructor() { this.state = 1; this.cached = 2; this.alpha = 3; this.beta = 4; }",
      "  clear() { delete this.cached; return this.#state + this.state + this.alpha + this.beta; }",
      "}",
      "const cache = new Cache();",
      "export const run = () => cache.clear();",
    ].join("\n");
    const result = manglePrivate(collisionAndDelete);
    expect(result).toBeDefined();
    expect(result!.code).toContain("delete this.cached");
    expect(result!.code).toContain("this.state");
    expect(result!.code).toContain("#alpha");
    expect(result!.code).toContain("#beta");
  });

  it("mangles chained constructor calls (new Parser(text).parse()) without treating them as escaping", () => {
    const source = [
      "class StrictParser {",
      "  constructor(text) { this.text = text; this.position = 0; }",
      "  skipWhitespace() { const { text } = this; if (text.length) this.position += 1; }",
      "  parseObject() { this.skipWhitespace(); return this.text.slice(this.position); }",
      "}",
      "export function parse(text) {",
      "  return new StrictParser(text).parseObject();",
      "}",
    ].join("\n");

    const result = manglePrivate(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["StrictParser"]);
    expect(result!.code).toContain("#position");
    expect(result!.code).toContain("#skipWhitespace()");
    // `text` is destructured via `const { text } = this`, so it stays public while other internals mangle.
    expect(result!.code).toContain("this.text");
    expect(result!.code).not.toContain("#text");
    expect(result!.code).toContain("parseObject() {");
    expect(result!.code).not.toContain("#parseObject()");
  });

  it("mangles lazily assigned instances and scopes external property exclusions to each confined class", () => {
    const source = [
      "class Controller {",
      "  constructor(cfg) { this.config = cfg; this.activeJob = null; }",
      "  runJob() { this.activeJob = this.config; return this.activeJob; }",
      "  open() { return this.runJob(); }",
      "  destroy() { this.activeJob = null; }",
      "}",
      "export function createDialog(opts) {",
      "  const other = opts.config;",
      "  let ctrl = null;",
      "  const getCtrl = () => {",
      "    ctrl ??= new Controller(other);",
      "    return ctrl;",
      "  };",
      "  return {",
      "    open: () => getCtrl().open(),",
      "    destroy: () => { ctrl?.destroy(); ctrl = null; },",
      "  };",
      "}",
    ].join("\n");

    const result = manglePrivate(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["Controller"]);
    // `opts.config` is on an unrelated object, so `this.config` on confined `Controller` still mangles.
    expect(result!.code).toContain("#config");
    expect(result!.code).toContain("#activeJob");
    expect(result!.code).toContain("#runJob()");
    expect(result!.code).toContain("open() {");
    expect(result!.code).not.toContain("#open()");
    expect(result!.code).toContain("destroy() {");
    expect(result!.code).not.toContain("#destroy()");
  });

  it("mangles unexported base classes when local subclasses do not access those members", () => {
    const source = [
      "class BaseItem {",
      "  constructor() { this.internalTimer = 0; this.sharedState = 1; }",
      "  resetTimer() { this.internalTimer = 0; }",
      "  start() { this.resetTimer(); return this.sharedState; }",
      "}",
      "class SpecialItem extends BaseItem {",
      "  readShared() { return this.sharedState; }",
      "}",
      "export function run() {",
      "  const item = new SpecialItem();",
      "  return item.start() + item.readShared();",
      "}",
    ].join("\n");

    const result = manglePrivate(source);
    expect(result).toBeDefined();
    expect(result!.names).toEqual(["BaseItem"]);
    expect(result!.code).toContain("#internalTimer");
    expect(result!.code).toContain("#resetTimer()");
    // `sharedState` is touched by `SpecialItem`, so it must remain public.
    expect(result!.code).toContain("this.sharedState");
    expect(result!.code).not.toContain("#sharedState");
  });

  describe("with members TypeScript declares private", () => {
    const declared = new Map([["Toaster", new Set(["activeToasts", "removeOldest", "name"])]]);

    it("converts them on an exported class that hands itself out, and leaves its other members alone", () => {
      const source = [
        "class Toaster {",
        "  activeToasts = [];",
        "  constructor(name) { this.name = name; register(this); }",
        "  removeOldest() { this.activeToasts.shift(); }",
        "  showToast(toast) { this.removeOldest(); this.lastShown = toast; }",
        "}",
        "export { Toaster };",
      ].join("\n");

      expect(manglePrivate(source)).toBeUndefined();
      const result = manglePrivate(source, undefined, declared);
      expect(result).toMatchObject({ names: ["Toaster"], records: 3 });
      expect(result!.code).toContain("this.#removeOldest(); this.lastShown = toast;");
      expect(result!.code).toContain("#activeToasts = [];");
      expect(result!.code).toContain("constructor(name) { this.#name = name; register(this); }");
      expect(result!.code).toContain("showToast(toast)");
    });

    it.each([
      ["class declared in the export", "export class Toaster {", "}"],
      ["class with a base", "class Toaster extends Base {", "} export { Toaster };"],
    ])("converts them on a %s", (_label, open, close) => {
      const source = `${open} removeOldest() { return this.activeToasts; } activeToasts = 1; ${close}`;
      expect(manglePrivate(source, undefined, declared)!.code).toContain(
        "#removeOldest() { return this.#activeToasts; } #activeToasts = 1;",
      );
    });

    it.each([
      ["read from another object", "sameAs(other) { return other.activeToasts; }"],
      ["taken out of an object", "sameAs({ activeToasts }) { return activeToasts; }"],
      ["reached by a string", 'count() { return this["activeToasts"]; }'],
      ["tested by name", 'count() { return "activeToasts" in this; }'],
      ["read where this is something else", "count() { return function () { return this.activeToasts; }; }"],
    ])("keeps a member %s", (_label, method) => {
      const source = `class Toaster { name = 1; removeOldest() { return this.name + this.activeToasts; } activeToasts = 1; ${method} } export { Toaster };`;
      const { code, records } = manglePrivate(source, undefined, declared)!;
      expect(records).toBe(2);
      expect(code).not.toContain("#activeToasts");
      expect(code).toContain("this.#name + this.activeToasts");
    });

    it("converts them beside a computed key, which TypeScript never lets name a private member", () => {
      const source =
        "class Toaster { name = 1; removeOldest() {} activeToasts = 1; reset(key) { this[key] = 1; } } export { Toaster };";
      expect(manglePrivate(source, undefined, declared)!.records).toBe(3);
    });

    it("keeps every member of a class that calls eval", () => {
      const source =
        'class Toaster { name = 1; removeOldest() {} activeToasts = 1; run() { return eval("this.name"); } } export { Toaster };';
      expect(manglePrivate(source, undefined, declared)).toBeUndefined();
    });
  });
});
