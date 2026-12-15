import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { measureCode } from "./analysis.ts";
import { bundleApplication } from "./application.ts";
import { compileCalls, planSchemaCompilation } from "./schema-experiment.ts";
import { planSpecialization } from "./specialize.ts";

// oxlint-disable-next-line typescript/no-explicit-any -- validators come from an untyped bundle loaded at runtime.
type Loaded = any;

const validation = (path: string) => fileURLToPath(new URL("../../validation/" + path, import.meta.url));
const header = 'import { boolean, email, nullable, number, object, optional, string } from "@codenhub/validation";\n';

describe("compileCalls", () => {
  const compiled = (source: string) => compileCalls(header + source)?.calls.length ?? 0;

  it("compiles literal shapes of zero-argument leaves, wrappers and nested objects", () => {
    expect(compiled("export const a = object({ name: string(), age: optional(number()) });")).toBe(1);
    expect(compiled('const a = object({ "two words": nullable(optional(boolean())), mail: email() });')).toBe(1);
    expect(compiled("const a = object({ inner: object({ ok: boolean() }) }), b = object({});")).toBe(3);
    expect(compiled("export default object({ name: string() });")).toBe(1);
    expect(compiled("const a = [object({ name: string() })], b = { c: object({ name: string() }) };")).toBe(2);
  });

  it("shares one factory between calls with the same ordered keys", () => {
    const result = compileCalls(
      header + "const a = object({ x: string() }), b = object({ x: number() }), c = object({ y: string() });",
    )!;
    expect(result.code.match(/import \{ compiled as/gu)).toHaveLength(2);
    expect(result.code).toContain('"optimizer-schema:%5B%22x%22%5D"');
    expect(result.code).not.toContain("\\");
  });

  it("resolves aliases and leaves namespaces and unrelated functions alone", () => {
    const alias = 'import { object as shape, string as text } from "@codenhub/validation";\n';
    expect(compileCalls(alias + "const a = shape({ name: text() });")?.calls).toEqual(["object"]);
    const namespace = 'import * as v from "@codenhub/validation";\n';
    expect(compileCalls(namespace + "const a = v.object({ name: v.string() });")).toBeUndefined();
    const local = 'import { string } from "@codenhub/validation";\nconst object = (x) => x;\n';
    expect(compileCalls(local + "const a = object({ name: string() });")).toBeUndefined();
  });

  it.each([
    ["options", "object({ name: string() }, { message: 'no' })"],
    ["checks on a field", "object({ name: string({ min: 1 }) })"],
    ["a default", "object({ age: optional(number(), 1) })"],
    ["a variable field", "object({ name: field })"],
    ["a shorthand field", "object({ string })"],
    ["a computed key", "object({ ['name']: string() })"],
    ["a numeric key", "object({ 1: string() })"],
    ["an integer-like string key", "object({ '0': string() })"],
    ["a __proto__ key", "object({ __proto__: string() })"],
    ["a quoted __proto__ key", "object({ '__proto__': string() })"],
    ["a duplicate key", "object({ name: string(), name: number() })"],
    ["a spread", "object({ ...base })"],
    ["a method", "object({ name() {} })"],
    ["a getter", "object({ get name() { return string(); } })"],
    ["a variable shape", "object(base)"],
    ["an optional call", "object?.({ name: string() })"],
    ["an unlisted factory", "object({ list: array(string()) })"],
    ["a nested scope", "(() => object({ name: string() }))()"],
    ["an escaped identifier", "object({ n\\u0061me: string() })"],
  ])("skips a shape with %s", (_, call) => {
    expect(compiled(`const field = string(), base = {}, array = (x) => x;\nexport const a = ${call};`)).toBe(0);
  });

  it("compiles an inner object even when the outer one is outside the subset", () => {
    expect(compiled("const a = object({ name: string({ min: 1 }), inner: object({ ok: boolean() }) });")).toBe(1);
  });

  it("leaves a module it cannot parse unchanged", () => {
    expect(compileCalls(header + "return object({ name: string() });")).toBeUndefined();
  });
});

describe("planSchemaCompilation", () => {
  let root: string;
  let library: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "schema-test-"));
    // From the package's own folder, this matches the published dist/index.js byte for byte.
    const build = await rolldown({ input: validation("src/index.ts"), cwd: validation("") });
    library = (await build.generate({ format: "esm" }).finally(() => build.close())).output[0].code;
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  async function plan(name: string, code: string) {
    const file = join(root, name + ".js");
    await writeFile(file, code);
    return planSchemaCompilation(file);
  }

  it("accepts the library as it is published", async () => {
    expect(await plan("library", library)).toBeDefined();
  });

  it.each([
    ["a changed objectOf", "function objectOf(", "function objectOf ("],
    ["a changed object", "return objectOf(shape, rest);", "return objectOf(shape, rest, void 0);"],
    ["a changed failure hook", "const build = builders.get(each);", "const build = builders.get(each) ;"],
    ["a missing helper", "function refuseObject(", "function refuseObject2("],
    ["import.meta", "function objectOf(", "import.meta;\nfunction objectOf("],
    ["a taken private name", "function objectOf(", "const __schema_x = 1;\nfunction objectOf("],
  ])("refuses a library with %s", async (name, from, to) => {
    expect(library).toContain(from);
    expect(await plan(name.replaceAll(" ", "-"), library.replace(from, to))).toBeUndefined();
  });
});

describe("compiled schemas", () => {
  let root: string;
  let file: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "schema-test-"));
    const build = await rolldown({ input: validation("src/index.ts") });
    const library = await build.generate({ format: "esm" }).finally(() => build.close());
    file = join(root, "library.js");
    await writeFile(file, library.output[0].code);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  async function bundle(source: string, kinds: ("leaves" | "schemas")[]) {
    const app = join(root, "app" + Math.random().toString(36).slice(2) + ".mjs");
    await writeFile(app, source);
    const project = { name: "@codenhub/validation", entries: { ".": { root, file } } };
    const plans = [];
    for (const kind of kinds) {
      // oxlint-disable-next-line no-await-in-loop -- the order of the plugins is what is tested.
      plans.push((await (kind === "leaves" ? planSpecialization(file) : planSchemaCompilation(file)))!);
    }
    const [chunk] = await bundleApplication(
      app,
      project,
      plans.map((each) => each.plugin),
    );
    return { code: chunk.code, calls: plans.map((each) => each.calls) };
  }
  const load = (text: string): Promise<Record<string, Loaded>> =>
    import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(text).toString("base64"));

  const valid = { name: "example", email: "example@EXAMPLE.COM" };
  function inputs(): unknown[] {
    const changing = { ...valid, age: 1 };
    Object.defineProperty(changing, "name", {
      enumerable: true,
      get() {
        changing.age = 2;
        return valid.name;
      },
    });
    return [
      undefined,
      null,
      false,
      "text",
      [],
      {},
      new Date(0),
      Object.assign(Object.create(null), valid),
      Object.defineProperty({ ...valid }, "age", { value: 1 }),
      Object.create({ name: "inherited" }),
      JSON.parse('{"__proto__": 1, "name": "x"}'),
      valid,
      changing,
      { ...valid, age: undefined },
      { ...valid, age: -0, extra: true },
      { ...valid, age: Infinity },
      { ...valid, age: null },
      { name: 1, age: "x", email: "invalid" },
      { ...valid, email: "invalid" },
      {
        "display name": "Ada",
        contact: { mail: "ada@example.com", verified: true },
        note: null,
        tags: 3,
      },
      { "display name": 1, contact: { mail: "no", verified: "yes" }, note: 2, tags: "x" },
      { "display name": "Ada", contact: [], extra: 1 },
      { "display name": "Ada", contact: { mail: "ada@example.com", verified: false }, note: undefined },
    ];
  }

  // Compare what a reader of the schema sees: the description, recursively, and the issue wording keys.
  function describe_(validator: Loaded): unknown {
    const description = validator["~description"];
    expect(Object.isFrozen(description)).toBe(true);
    return {
      keys: Object.keys(description),
      kind: description.kind,
      options: description.options && [description.options, Object.isFrozen(description.options)],
      checks: description.checks && [description.checks, Object.isFrozen(description.checks)],
      shape:
        description.shape &&
        Object.fromEntries(Object.entries(description.shape).map(([key, child]) => [key, describe_(child)])),
      frozen: description.shape && Object.isFrozen(description.shape),
      inner: description.inner && describe_(description.inner),
      words: Object.keys(validator["~words"]),
    };
  }

  function same(original: Loaded, proposed: Loaded) {
    for (const [name, validator] of Object.entries(original)) {
      if (typeof validator === "function" && !("~description" in validator)) {
        same({ [name]: (validator as () => unknown)() }, { [name]: proposed[name]() });
        continue;
      }
      expect(describe_(proposed[name])).toStrictEqual(describe_(original[name]));
      for (const input of inputs()) {
        expect(proposed[name](input)).toStrictEqual(original[name](input));
        expect(proposed[name]["~standard"].validate(input)).toStrictEqual(original[name]["~standard"].validate(input));
      }
      const [first] = Object.keys(original[name]["~description"].shape);
      if (first !== undefined) {
        const throwing = Object.defineProperty({}, first, {
          get() {
            throw new Error("read");
          },
        });
        expect(() => original[name](throwing)).toThrow("read");
        expect(() => proposed[name](throwing)).toThrow("read");
      }
    }
  }

  async function compare(before: string, after: string) {
    const original = await load(before);
    const proposed = await load(after);
    expect(Object.keys(proposed)).toEqual(Object.keys(original));
    same(original, proposed);
    return proposed;
  }

  it.each(["signup", "multiple"])("keeps behavior of the %s fixture", async (fixture) => {
    const source = await readFile(validation("optimize/" + fixture + ".mjs"), "utf8");
    const original = await bundle(source, []);
    const leaves = await bundle(source, ["leaves"]);
    const schemas = await bundle(source, ["schemas"]);
    const both = await bundle(source, ["schemas", "leaves"]);
    const reversed = await bundle(source, ["leaves", "schemas"]);
    const count = fixture === "signup" ? 1 : 10;
    expect(schemas.calls[0]).toHaveLength(count);
    expect(both.calls[0]).toHaveLength(count);
    expect(reversed.calls[1]).toHaveLength(count);
    expect(reversed.code).toBe(both.code);
    expect(schemas.code).not.toMatch(/function objectOf\b/u);
    const size = (code: string) => measureCode(code).minified;
    // Compiled objects keep objectOf for encode to rebuild them, so compiling costs bytes.
    expect(size(schemas.code)).toBeGreaterThan(size(original.code));
    expect(size(both.code)).toBeGreaterThan(size(leaves.code));
    await compare(original.code, schemas.code);
    const proposed = await compare(original.code, both.code);
    const names = Object.keys(proposed);
    // Each call still makes its own validator and description.
    expect(new Set(names.map((name) => proposed[name]["~description"].shape.name)).size).toBe(names.length);
  });

  it("keeps behavior for nested, quoted, wrapped and empty shapes beside uncompiled ones", async () => {
    const source = `${header}
export const profile = object({
  "display name": string(),
  age: optional(number()),
  contact: object({ mail: email(), verified: boolean() }),
  note: nullable(optional(string())),
  tags: optional(nullable(number())),
});
export const signup = object({ name: string(), age: optional(number()), email: email() });
export const empty = object({});
export const kept = object({ name: string({ min: 2 }), contact: object({ mail: email() }) });
export const later = () => object({ name: string() });
`;
    const original = await bundle(source, []);
    const schemas = await bundle(source, ["schemas"]);
    expect(schemas.calls[0]).toHaveLength(5);
    await compare(original.code, schemas.code);
  });

  it("refuses a field that may wait instead of treating its result as a value", async () => {
    const specifier = "optimizer-schema:" + encodeURIComponent('["name"]');
    const source = `${header}import { compiled } from "${specifier}";\nexport const name = string();\nexport { compiled };`;
    const { name, compiled } = await load((await bundle(source, ["schemas"])).code);
    const symbol = Object.getOwnPropertySymbols(name).find((key) => typeof name[key] === "function")!;
    const waiting = Object.assign(() => {}, { [symbol]: Object.assign((input: unknown) => input, { w: {} }) });
    expect(compiled({ name })["~description"].kind).toBe("object");
    expect(() => compiled({ name: waiting })).toThrow("cannot wait");
  });
});
