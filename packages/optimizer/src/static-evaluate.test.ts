import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import { expect, it } from "vitest";

import { bundleConsumer } from "./bundle.ts";
import { planVariants } from "./splits.ts";
import { evaluate } from "./static-evaluate.ts";

const load = (code: string) =>
  import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(code).toString("base64")) as Promise<
    Record<string, unknown>
  >;

const FACTORY = `const pair = (name, size) => ({ name, size, half: size / 2, label: \`\${name}-\${size}\`, list: [name, -size] });\n`;

it("inlines literal calls of local arrow data factories with fresh records in order", async () => {
  const source =
    FACTORY +
    `const frozen = (value) => Object.freeze(value);
    export const TABLE = frozen({ b: pair("SHA-256", 32), a: pair("SHA-384", -48), 1: pair("x", 0.5) });
    export const ALSO = [pair("SHA-256", 32), pair("SHA-256", 32)];
    export const make = () => pair("inner", 1);
    export { pair };`;
  const result = evaluate(source)!;
  expect(result.records).toBe(5);
  expect(result.code).toContain(`b: ({ "name": "SHA-256", "size": 32, "half": 16, "label": "SHA-256-32"`);
  expect(result.code).toContain(`"size": -48, "half": -24, "label": "SHA-384--48", "list": ["SHA-384", 48]`);
  // Calls inside a nested scope keep the factory, as do references that escape.
  expect(result.code).toContain(`export const make = () => pair("inner", 1);`);

  const [before, after] = await Promise.all([load(source), load(result.code)]);
  expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  expect(Object.keys(after.TABLE as object)).toEqual(Object.keys(before.TABLE as object));
  expect(Object.isFrozen(after.TABLE)).toBe(true);
  const [first, second] = after.ALSO as { list: unknown[] }[];
  expect(first).not.toBe(second);
  expect(first.list).not.toBe(second.list);
  expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
  expect((after.make as () => unknown)()).toStrictEqual((before.make as () => unknown)());
});

it("leaves the code unchanged when a call or factory is not static data", () => {
  const unchanged = [
    // Shadowed or nested: names may resolve to another binding.
    `const f = (a) => ({ a }); function g() { const f = () => 1; return f(1); }`,
    `const f = (a) => ({ a }); { const f = Date; f(1); }`,
    `const f = (a) => ({ a }); class C { static x = f(1); }`,
    `const f = (a) => ({ a }); for (const f of []) f(1);`,
    `const f = (a) => ({ a }); try {} catch (f) { f(1); }`,
    // A call in the temporal dead zone throws and must keep throwing.
    `export const x = f(1); const f = (a) => ({ a });`,
    // Not a constant factory with plain parameters and a single return.
    `let f = (a) => ({ a }); export const x = f(1);`,
    `function f(a) { return { a }; } f = () => ({ a: 2 }); export const x = f(1);`,
    `const f = (a) => { const b = a; return { b }; }; export const x = f(1);`,
    `const f = async (a) => ({ a }); export const x = f(1);`,
    `const f = (a = 1) => ({ a }); export const x = f(1);`,
    `const f = ({ a }) => ({ a }); export const x = f({ a: 1 });`,
    `const f = (...a) => ({ a }); export const x = f(1);`,
    `const f = (a, a2) => ({ a }); export const x = f(1);`,
    // Dynamic or non-literal input.
    `const f = (a) => ({ a }); let y = 1; export const x = f(y);`,
    `const f = (a) => ({ a }); export const x = f(y); const y = 1;`,
    `const Object = { freeze: (x) => x }; const f = (a) => Object.freeze({ a }); export const x = f(1);`,
    `const f = (a) => ({ a }); export const x = f(...[1]);`,
    `const f = (a) => ({ a }); export const x = f([1]);`,
    `const f = (a) => ({ a }); export const x = f(10n);`,
    `const f = (a) => ({ a }); export const x = f(/x/);`,
    `const f = (a) => ({ a }); export const x = f(undefined);`,
    `const f = (a) => ({ a }); export const x = f?.(1);`,
    `const f = (a) => ({ a }); export const x = f(\`1\`);`,
    // Arity differences change what the parameters hold.
    `const f = (a, b) => ({ a, b }); export const x = f(1);`,
    `const f = (a) => ({ a }); export const x = f(1, 2);`,
    // Bodies that read state, call, allocate unknown objects or could throw.
    `const f = (a) => ({ a, t: Date.now() }); export const x = f(1);`,
    `const f = (a) => ({ a, o: outer }); const outer = {}; export const x = f(1);`,
    `const f = (a) => ({ a: a.length }); export const x = f("s");`,
    `const f = (a) => ({ a: this }); export const x = f(1);`,
    `const f = (a) => ({ a: undefined }); export const x = f(1);`,
    `const f = (a) => ({ a: /x/ }); export const x = f(1);`,
    `const f = (a) => ({ a: 1n }); export const x = f(1);`,
    `const f = (a) => ({ a: a ** 2 }); export const x = f(1);`,
    `const f = (a) => ({ a: a == 1 }); export const x = f(1);`,
    `const f = (a) => ({ a: a > 0 }); export const x = f(1);`,
    `const f = (a) => ({ a: [a, , a] }); export const x = f(1);`,
    `const f = (a) => ({ a: [...a] }); export const x = f("s");`,
    `const f = (a) => ({ ...a }); export const x = f(1);`,
    `const f = (a) => ({ [a]: 1 }); export const x = f("k");`,
    `const f = (a) => ({ get a() { return a; } }); export const x = f(1);`,
    `const f = (a) => ({ a() {} }); export const x = f(1);`,
    `const f = (a) => ({ __proto__: a }); export const x = f(null);`,
    `const f = (a) => ({ "__proto__": a }); export const x = f(null);`,
    `const f = (a) => ({ a, a }); export const x = f(1);`,
    `const f = (a) => ({ 1: a, "1": a }); export const x = f(1);`,
    `const f = (a) => (a, { a }); export const x = f(1);`,
    `const f = (a) => tag\`\${a}\`; export const x = f(1);`,
    // Results without an exact, unshadowable literal spelling.
    `const f = (a) => ({ a: a / 0 }); export const x = f(1);`,
    `const f = (a) => ({ a: a * 0 }); export const x = f(-1);`,
    `const f = (a) => ({ a: a % 0 }); export const x = f(1);`,
  ];
  expect(unchanged.filter((source) => evaluate(source) !== undefined)).toEqual([]);
});

it("keeps the original behavior, including errors, for the mixed cases it partly rewrites", async () => {
  const sources = [
    `const f = (a, b) => ({ a, b, s: a + b, t: \`\${a}\${b}\` });
     export const v = [f(1, "2"), f(true, null), f(1.5, 2), f(-1, -2), f(1e21, 3), f("\\u2028", "\\uD800")];`,
    `const f = (a) => [a, a * 3]; export let v = f(2); v = f(f(1)[1]);`,
    `const f = (a) => ({ a }); export const v = [f(1), (() => f(2))()]; if (v) v.push(f(3)); else v.push(f(4));`,
  ];
  const results = sources.map((source) => evaluate(source)?.code ?? "");
  expect(results.filter((code) => !code)).toEqual([]);
  const values = async (codes: string[]) =>
    (await Promise.all(codes.map(load))).map((module) => JSON.stringify(module));
  expect(await values(results)).toEqual(await values(sources));
  const early = `const g = () => f(1); export const v = g(); const f = (a) => ({ a });`;
  expect(evaluate(early)).toBeUndefined();
  await expect(load(early)).rejects.toThrow(ReferenceError);
});

/** Model JWT's algorithm table: four local factories called with literal arguments, then frozen deeply. */
async function jwt() {
  const root = await mkdtemp(join(tmpdir(), "evaluate-"));
  await writeFile(join(root, "package.json"), JSON.stringify({ type: "module", sideEffects: false }));
  const source = fileURLToPath(new URL("../../jwt/src", import.meta.url));
  const build = await rolldown({ input: join(source, "keys/algorithms.ts") });
  try {
    await build.write({
      dir: join(root, "dist"),
      format: "esm",
      preserveModules: true,
      preserveModulesRoot: source,
      entryFileNames: "[name].js",
    });
  } finally {
    await build.close();
  }
  return {
    root,
    file: join(root, "dist/keys/algorithms.js"),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

it("evaluates JWT's algorithm factories without changing the table or the built file", async () => {
  const { root, file, cleanup } = await jwt();
  try {
    const original = await readFile(file, "utf8");
    const variants = await planVariants(file, root);
    const candidate = variants.find((variant) => variant.kind === "evaluate");
    expect(candidate?.records).toBe(12);
    expect(candidate?.names).toEqual([]);
    const consumers = await Promise.all(
      [undefined, ["ALGORITHM_PARAMS"], ["isAsymmetricAlgorithm"]].map(async (names) => {
        const [before, after] = await Promise.all([
          bundleConsumer(file, [], names),
          bundleConsumer(file, [], names, [candidate!.plugin]),
        ]);
        const [left, right] = await Promise.all([load(before.code), load(after.code)]);
        return { before: before.code, after: after.code, left, right };
      }),
    );
    for (const { left, right } of consumers) {
      expect(Object.keys(right)).toEqual(Object.keys(left));
      expect(JSON.stringify(right)).toBe(JSON.stringify(left));
    }
    const [, { before, after, right }] = consumers;
    const table = right.ALGORITHM_PARAMS as Record<string, { importParams: object }>;
    expect(Object.isFrozen(table.ES256.importParams)).toBe(true);
    expect(table.ES256).not.toBe(table.ES384);
    expect(table.ES256.importParams).not.toBe(table.ES384.importParams);
    expect(table.EdDSA).toBe(table.Ed25519);
    expect(before).toContain("=>({");
    expect(after).not.toContain("=>({");
    // With Rolldown 1.4.0 the factories share repeated keys, so inlining 12 calls grows every
    // consumer by 696 bytes (2,233 to 2,929 for the whole entry) and the search keeps the original.
    expect(consumers.map((consumer) => consumer.after.length - consumer.before.length)).toEqual([696, 696, 696]);
    expect(await readFile(file, "utf8")).toBe(original);
  } finally {
    await cleanup();
  }
});

it("lets the bundler drop records a consumer never imports", async () => {
  const root = await mkdtemp(join(tmpdir(), "evaluate-"));
  try {
    await writeFile(join(root, "package.json"), JSON.stringify({ type: "module", sideEffects: false }));
    const file = join(root, "limits.js");
    await writeFile(
      file,
      `const limit = (name, bytes) => ({ name, bytes, kilobytes: bytes / 1024, label: \`\${name} (\${bytes / 1024} KiB)\` });
      export const SMALL = limit("small", 2048);
      export const LARGE = limit("large", 65536);`,
    );
    const candidate = (await planVariants(file, root)).find((variant) => variant.kind === "evaluate");
    expect(candidate?.records).toBe(2);
    const [before, after] = await Promise.all([
      bundleConsumer(file, [], ["SMALL"]),
      bundleConsumer(file, [], ["SMALL"], [candidate!.plugin]),
    ]);
    // The minifier cannot prove an unused call free of effects, but it can drop a literal.
    expect(before.code).toContain("65536");
    expect(after.code).not.toContain("65536");
    expect(after.code.length).toBeLessThan(before.code.length);
    expect(JSON.stringify((await load(after.code)).SMALL)).toBe(JSON.stringify((await load(before.code)).SMALL));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("evaluates function declarations, block returns, Object.freeze, const primitives, and conditionals", async () => {
  const source = [
    'const PREFIX = "error.http.";',
    'const CODE = "timeout";',
    "function feedback(code, retryable) {",
    '  return Object.freeze({ code, key: PREFIX + code, level: retryable ? "warn" : "error", same: code === CODE });',
    "}",
    "const wrap = (x) => { return { value: x ?? 0 }; };",
    "export const A = feedback(CODE, true);",
    'export const B = feedback("denied", false);',
    "export const C = wrap(null);",
  ].join("\n");

  const result = evaluate(source);
  expect(result).toBeDefined();
  expect(result!.records).toBe(3);
  expect(result!.code).toContain("/* @__PURE__ */ Object.freeze(");
  const [before, after] = await Promise.all([load(source), load(result!.code)]);
  expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  expect(Object.isFrozen(after.A)).toBe(true);
  expect(Object.isFrozen(after.B)).toBe(true);
});
