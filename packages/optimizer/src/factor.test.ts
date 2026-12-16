import { expect, it } from "vitest";

import { factor } from "./factor.ts";

it("shares keys and prefixes without merging instances or changing property order", async () => {
  const source = `export const __record0 = "kept";
    export const records=[
      {message:"first",messageKey:"error.test.one",source:"test"},
      {message:"second",messageKey:"error.test.two",source:"test"},
      {message:"first",messageKey:"error.test.one",source:"test"}
    ];`;
  const result = factor(source)!;
  expect(result.records).toBe(3);
  expect(result.code.match(/error\.test\./gu)).toHaveLength(1);
  expect(result.code).toContain("/* @__PURE__ */ (() => ([");
  expect(result.code).not.toContain("/* @__PURE__ */ __record");
  const load = (code: string) =>
    import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const original = await load(source);
  const candidate = await load(result.code);
  expect(candidate.__record0).toBe("kept");
  expect(candidate.records).toStrictEqual(original.records);
  expect(Object.keys(candidate.records[0])).toEqual(["message", "messageKey", "source"]);
  expect(candidate.records[0]).not.toBe(candidate.records[2]);
});

it("factors records containing boolean, number, and null literals alongside strings", async () => {
  const source = `export const codes = {
    a: { message: "Connection refused.", messageKey: "error.net.refused", source: "net", isRetryable: true, code: 1, detail: null },
    b: { message: "Address not found.", messageKey: "error.net.notFound", source: "net", isRetryable: true, code: 2, detail: null },
  };`;
  const result = factor(source)!;
  expect(result.records).toBe(2);
  expect(result.code.match(/error\.net\./gu)).toHaveLength(1);
  const load = (code: string) =>
    import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  expect(await load(result.code)).toStrictEqual(await load(source));
});

it.each([
  '["a"]:"x"',
  'get a(){return "x"}',
  "...other",
  '__proto__:"x"',
  '"__proto__":"x"',
  'a:"x",a:"y"',
  "a:fn()",
  "a:value",
  'a(){return "x"}',
  "a:/re/",
  "a:1n",
  "a:-0",
])("leaves unsafe records containing %s untouched", (field) => {
  const record = "{" + field + ',b:"y",c:"z"}';
  expect(factor("const data=[" + record + "," + record + "];")).toBeUndefined();
});

it("does not wrap impure const initializers in a pure IIFE when factoring their records", () => {
  const rec = (n: string) => `{category:"validation",code:"${n}",message:"Invalid field ${n} value"}`;
  const source = [
    `export const x = freeze([${rec("a")}, ${rec("b")}, ${rec("c")}]);`,
    `export const y = { side: fn(), items: [${rec("d")}, ${rec("e")}, ${rec("f")}] };`,
  ].join("\n");
  const result = factor(source);
  expect(result).toBeDefined();
  expect(result!.code).not.toContain("@__PURE__");
});
