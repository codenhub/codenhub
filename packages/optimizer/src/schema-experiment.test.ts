import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { rolldown } from "rolldown";
import { expect, it } from "vitest";

import { measureCode } from "./analysis.ts";
import { bundleApplication } from "./application.ts";
import { compileSignup } from "./schema-experiment.ts";
import { planSpecialization } from "./specialize.ts";

const validation = (path: string) => fileURLToPath(new URL("../../validation/" + path, import.meta.url));

it.each(["signup", "multiple"])("compares a fixed synchronous schema with both baselines (%s)", async (fixture) => {
  const root = await mkdtemp(join(tmpdir(), "schema-test-"));
  try {
    const build = await rolldown({ input: validation("src/index.ts") });
    const library = await build.generate({ format: "esm" }).finally(() => build.close());
    const code = library.output[0].code;
    const source = await readFile(validation("optimize/" + fixture + ".mjs"), "utf8");
    const app = join(root, "fixture.mjs");
    await writeFile(app, source);
    const compiled = compileSignup(source, code)!;
    expect(compiled).toBeDefined();
    expect(compileSignup(source.replace("string()", "string({ min: 1 })"), code)).toBeUndefined();
    expect(compileSignup(source + "\nobject({});", code)).toBeUndefined();
    expect(compileSignup(source, code.replace("function objectOf(", "function objectOf ("))).toBeUndefined();

    async function bundle(name: string, text: string, specialize: boolean) {
      const file = join(root, name + ".js");
      await writeFile(file, text);
      const project = { name: "@codenhub/validation", entries: { ".": { root, file } } };
      const plugins = specialize ? [(await planSpecialization(file))!.plugin] : [];
      const [chunk] = await bundleApplication(app, project, plugins);
      return chunk.code;
    }
    const original = await bundle("original", code, false);
    const leaves = await bundle("leaves", code, true);
    const candidate = await bundle("compiled", compiled, true);
    expect(measureCode(candidate).minified).toBeLessThan(measureCode(leaves).minified);
    const load = (text: string) =>
      import(/* @vite-ignore */ "data:text/javascript;base64," + Buffer.from(text).toString("base64"));
    const before = await load(original);
    const after = await load(candidate);
    expect(Object.keys(after)).toEqual(Object.keys(before));
    const schemas = Object.keys(after);
    expect(new Set(schemas.map((key) => after[key]["~description"].shape.name)).size).toBe(schemas.length);
    const name = schemas[0];
    const baseline = before[name];
    const proposed = after[name];
    const shape = proposed["~description"].shape;
    expect(Object.isFrozen(shape)).toBe(true);
    expect(Object.keys(shape)).toEqual(["name", "age", "email"]);
    expect(Object.keys(proposed["~words"])).toEqual(Object.keys(baseline["~words"]));
    const valid = { name: "example", email: "example@EXAMPLE.COM" };
    const hidden = Object.defineProperty({ ...valid }, "age", { value: 1 });
    for (const input of [
      undefined,
      null,
      false,
      [],
      {},
      new Date(0),
      Object.assign(Object.create(null), valid),
      hidden,
      valid,
      { ...valid, age: undefined },
      { ...valid, age: -0, extra: true },
      { ...valid, age: Infinity },
      { name: 1, age: "x", email: "invalid" },
      { ...valid, email: "invalid" },
    ]) {
      expect(proposed(input)).toStrictEqual(baseline(input));
      expect(proposed["~standard"].validate(input)).toStrictEqual(baseline["~standard"].validate(input));
    }
    const changing = () => {
      const input = { ...valid, age: 1 };
      return Object.defineProperty(input, "name", {
        get() {
          input.age = 2;
          return valid.name;
        },
      });
    };
    expect(proposed(changing())).toStrictEqual(baseline(changing()));
    const throwing = Object.defineProperty({}, "age", {
      get() {
        throw new Error("read");
      },
    });
    expect(() => proposed(throwing)).toThrow("read");
    expect(proposed(valid)).toStrictEqual(baseline(valid));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
