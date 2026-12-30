import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/*
 * The package's promise is that a consumer ships only the validators it uses. Each scenario below is
 * a small consumer module bundled against the built `dist/` and minified, and its gzipped size must
 * stay under a budget. A budget that fails means something made every validator heavier: a shared
 * helper grew, or a module gained a side effect and stopped tree-shaking.
 *
 * Each budget is what its scenario measured plus 10%, rounded up to ten bytes, so a fix that adds a
 * few bytes passes without touching this file, and a change that makes a validator a tenth heavier
 * fails. When one fails on purpose, measure every scenario again, reset by the same rule each one whose
 * size the change altered, keep the budgets of the rest, and say in the change what grew and why.
 */
// Forward slashes, because the path is pasted into source code, where a Windows backslash is an escape.
const distEntry = fileURLToPath(new URL("../../dist/index.js", import.meta.url)).replaceAll("\\", "/");

interface Scenario {
  name: string;
  /** Exports the consumer imports and uses. */
  source: string;
  /** Ceiling for the minified, gzipped bundle, in bytes. */
  budget: number;
}

const scenarios: Scenario[] = [
  { name: "boolean", source: `import { boolean } from "DIST"; export const check = boolean();`, budget: 1700 },
  {
    name: "number",
    source: `import { number } from "DIST"; export const check = number({ int: true, min: 0 });`,
    budget: 2810,
  },
  {
    name: "string",
    source: `import { string } from "DIST"; export const check = string({ min: 2, trim: true });`,
    budget: 2490,
  },
  { name: "email", source: `import { email } from "DIST"; export const check = email();`, budget: 3120 },
  {
    name: "object of three fields",
    source: `import { email, number, object, optional, string } from "DIST";
export const check = object({ name: string({ min: 2 }), email: email(), age: optional(number({ int: true })) });`,
    budget: 5900,
  },
  {
    name: "object of three fields with messages",
    source: `import { email, englishMessages, formatIssue, number, object, optional, string } from "DIST";
export const check = object({ name: string({ min: 2 }), email: email(), age: optional(number({ int: true })) });
export const describe = (input: unknown) => { const result = check(input); return result.ok ? [] : result.error.issues.map((issue) => formatIssue(issue, englishMessages)); };`,
    budget: 8100,
  },
  {
    name: "object with checkFields",
    source: `import { checkFields, object, string } from "DIST";
export const check = object({ password: string(), confirm: string() }, checkFields(["password", "confirm"], (data) => data.password === data.confirm));`,
    budget: 5380,
  },
  { name: "uuid", source: `import { uuid } from "DIST"; export const check = uuid();`, budget: 2080 },
  { name: "url", source: `import { url } from "DIST"; export const check = url();`, budget: 6610 },
  { name: "ip", source: `import { ip } from "DIST"; export const check = ip();`, budget: 2520 },
  {
    name: "datetime",
    source: `import { datetime } from "DIST"; export const check = datetime({ offset: true });`,
    budget: 2290,
  },
  {
    name: "date",
    source: `import { date } from "DIST"; export const check = date({ min: new Date(0) });`,
    budget: 2290,
  },
  {
    name: "oneOf",
    source: `import { oneOf } from "DIST"; export const check = oneOf(["admin", "user"]);`,
    budget: 1790,
  },
  {
    name: "array",
    source: `import { array, string } from "DIST"; export const check = array(string(), { max: 5 });`,
    budget: 3320,
  },
  {
    name: "set",
    source: `import { number, set } from "DIST"; export const check = set(number());`,
    budget: 3990,
  },
  {
    name: "map",
    source: `import { map, number, string } from "DIST"; export const check = map(string(), number());`,
    budget: 4750,
  },
  {
    name: "tuple",
    source: `import { number, tuple } from "DIST"; export const check = tuple([number(), number()]);`,
    budget: 3900,
  },
  {
    name: "record",
    source: `import { number, record, string } from "DIST"; export const check = record(string(), number());`,
    budget: 4780,
  },
  {
    name: "union",
    source: `import { literal, union } from "DIST"; export const check = union([literal("a"), literal("b")]);`,
    budget: 2590,
  },
  {
    name: "tagged",
    source: `import { object, string, tagged } from "DIST";
export const check = tagged("type", { a: object({ a: string() }), b: object({ b: string() }) });`,
    budget: 4000,
  },
  { name: "json", source: `import { json } from "DIST"; export const check = json();`, budget: 2040 },
  {
    name: "coerceNumber",
    source: `import { coerceNumber } from "DIST"; export const check = coerceNumber({ int: true });`,
    budget: 3150,
  },
  {
    name: "coerceString",
    source: `import { coerceString } from "DIST"; export const check = coerceString();`,
    budget: 2790,
  },
  {
    name: "coerceBoolean",
    source: `import { coerceBoolean } from "DIST"; export const check = coerceBoolean();`,
    budget: 2070,
  },
  {
    name: "coerceBigint",
    source: `import { coerceBigint } from "DIST"; export const check = coerceBigint();`,
    budget: 2830,
  },
  { name: "coerceDate", source: `import { coerceDate } from "DIST"; export const check = coerceDate();`, budget: 3050 },
  {
    name: "standard",
    source: `import { englishMessages, number, standard } from "DIST"; export const check = standard(number(), englishMessages);`,
    budget: 5210,
  },
  {
    name: "standard with an object and no map",
    source: `import { object, standard, string } from "DIST"; export const check = standard(object({ name: string() }));`,
    budget: 5920,
  },
  {
    name: "formatIssue with your own wording",
    source: `import { formatIssue } from "DIST"; export const describe = (issue: Parameters<typeof formatIssue>[0]) => formatIssue(issue, { too_small: "Too short" });`,
    budget: 2690,
  },
  {
    name: "flatten with your own wording",
    source: `import { flatten } from "DIST"; export const group = (failure: Parameters<typeof flatten>[0]) => flatten(failure, { too_small: "Too short" });`,
    budget: 2770,
  },
  {
    name: "formatIssue with the English wording",
    source: `import { englishMessages, formatIssue } from "DIST"; export const describe = (issue: Parameters<typeof formatIssue>[0]) => formatIssue(issue, englishMessages);`,
    budget: 2670,
  },
  {
    name: "formatIssue with the Portuguese wording",
    source: `import { formatIssue, portugueseMessages } from "DIST"; export const describe = (issue: Parameters<typeof formatIssue>[0]) => formatIssue(issue, portugueseMessages);`,
    budget: 3860,
  },
  {
    name: "formatIssue with the Spanish wording",
    source: `import { formatIssue, spanishMessages } from "DIST"; export const describe = (issue: Parameters<typeof formatIssue>[0]) => formatIssue(issue, spanishMessages);`,
    budget: 3930,
  },
  {
    name: "brand and readonly",
    source: `import { brand, readonly, string } from "DIST"; export const check = readonly(brand(string(), "Name"));`,
    budget: 2770,
  },
  {
    name: "assert with the wording of two codes",
    source: `import { assert, invalidTypeMessage, string, tooSmallMessage } from "DIST"; const messages = { invalid_type: invalidTypeMessage, too_small: tooSmallMessage }; export const read = (input: unknown) => assert(string({ min: 1 }), input, { messages });`,
    budget: 3850,
  },
  {
    name: "objectLike",
    source: `import { boolean, objectLike, string } from "DIST"; export const check = objectLike({ a: string(), b: boolean() });`,
    budget: 3420,
  },
  {
    name: "toJsonSchema",
    source: `import { object, string, toJsonSchema } from "DIST"; export const schema = toJsonSchema(object({ name: string() }));`,
    budget: 7190,
  },
  {
    name: "pick",
    source: `import { object, pick, string } from "DIST"; export const check = pick(object({ name: string(), id: string() }), ["name"]);`,
    budget: 4060,
  },
  {
    name: "extend",
    source: `import { extend, object, string } from "DIST"; export const check = extend(object({ name: string() }), { id: string() });`,
    budget: 3930,
  },
  {
    name: "toJsonSchema with meta",
    source: `import { meta, object, string, toJsonSchema } from "DIST"; export const schema = toJsonSchema(object({ name: meta(string(), { description: "Name" }) }));`,
    budget: 7700,
  },
  {
    name: "audit",
    source: `import { array, audit, object, string } from "DIST"; export const findings = audit(object({ tags: array(string()) }));`,
    budget: 5620,
  },
  {
    name: "codec",
    source: `import { codec, date, datetime } from "DIST"; export const check = codec(datetime(), date(), { decode: (text) => new Date(text), encode: (value) => value.toISOString() });`,
    budget: 3400,
  },
  {
    name: "encode with an object and a codec",
    source: `import { codec, date, datetime, encode, object } from "DIST"; const at = codec(datetime(), date(), { decode: (text) => new Date(text), encode: (value) => value.toISOString() }); export const written = encode(object({ at }), { at: new Date(0) });`,
    budget: 6100,
  },
  {
    // `encode` reaches each composer through the validator it is given, so alone it carries none of them.
    name: "encode",
    source: `import { encode } from "DIST"; export { encode };`,
    budget: 2670,
  },
  {
    name: "standardJsonSchema with an object",
    source: `import { object, standardJsonSchema, string } from "DIST"; export const check = standardJsonSchema(object({ name: string() }));`,
    budget: 9590,
  },
  { name: "file", source: `import { file } from "DIST"; export const check = file({ maxSize: 1000 });`, budget: 2530 },
  {
    name: "file with contentType",
    source: `import { contentType, file } from "DIST"; export const check = file({ maxSize: 1000 }, contentType(["image/png"]));`,
    budget: 3950,
  },
  {
    name: "formData with an object",
    source: `import { file, formData, object, string } from "DIST"; export const check = formData(object({ name: string(), avatar: file() }));`,
    budget: 4720,
  },
  {
    name: "internationalEmail",
    source: `import { internationalEmail } from "DIST"; export const check = internationalEmail();`,
    budget: 4470,
  },
  {
    name: "strictObject",
    source: `import { strictObject, string } from "DIST"; export const check = strictObject({ name: string() });`,
    budget: 3810,
  },
  {
    name: "looseObject",
    source: `import { looseObject, string } from "DIST"; export const check = looseObject({ name: string() });`,
    budget: 3760,
  },
  {
    name: "objectWithRest",
    source: `import { boolean, objectWithRest, string } from "DIST"; export const check = objectWithRest({ name: string() }, boolean());`,
    budget: 4300,
  },
  {
    name: "string with a check",
    source: `import { check, string } from "DIST"; export const named = string(check((name) => name !== "admin"));`,
    budget: 3760,
  },
  {
    name: "validator",
    source: `import { fail, pass, validator } from "DIST"; export const check = validator((input) => (typeof input === "number" ? pass(input) : fail({ code: "not_a_number" })));`,
    budget: 1810,
  },
  {
    name: "everything",
    source: `export * from "DIST";`,
    budget: 37090,
  },
];

// Exports whose call does work or throws on purpose, so a bundler must keep it: `assert` throws on input that fails.
const KEPT_CALLS = ["assert"];
// Exports that make no validator, check or format, and so carry no mark.
const NOT_FACTORIES = [
  "audit",
  "describe",
  "fail",
  "flatten",
  "formatIssue",
  "formatPath",
  "is",
  "pass",
  "toJsonSchema",
];
// Formats that `formatFactory` returns. A bundler cannot see what a call returned, so it keeps a call of one.
const MADE_BY_A_CALL = [
  "creditCard",
  "cuid2",
  "domain",
  "duration",
  "hex",
  "hostname",
  "isoDate",
  "jwt",
  "mac",
  "nanoid",
  "phone",
  "semver",
  "slug",
  "ulid",
];

const workspace = mkdtempSync(join(tmpdir(), "validation-size-"));

/** Bundles a scenario the way a consumer's build would and returns the gzipped size of the output. */
const measure = async ({ name, source }: Scenario): Promise<number> => {
  const slug = name.replaceAll(/\W+/g, "-");
  const entry = join(workspace, `${slug}.ts`);
  const outDir = join(workspace, `out-${slug}`);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(entry, source.replaceAll("DIST", distEntry));
  await build({
    config: false,
    entry: [entry],
    outDir,
    format: "esm",
    platform: "neutral",
    minify: true,
    dts: false,
    clean: false,
    logLevel: "silent",
  });
  const [file] = readdirSync(outDir).filter((candidate) => candidate.endsWith(".js"));
  const output = readFileSync(join(outDir, file as string));
  // A path the bundler cannot resolve is left as an import, and a bundle of one import line is tiny
  // enough to pass every budget, so make sure the package was actually inlined.
  if (/\bfrom\s*["']/.test(output.toString())) {
    throw new Error(`${name} did not bundle the package: an import was left unresolved`);
  }
  return gzipSync(output, { level: 9 }).length;
};

// Each scenario runs a real build, which is quick alone and slower under load or coverage.
describe("bundle size", { timeout: 30_000 }, () => {
  beforeAll(() => {
    if (!existsSync(distEntry)) {
      throw new Error("run `pnpm build validation` first: this test reads dist/");
    }
  });

  afterAll(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it.each(scenarios)("$name stays under $budget bytes gzipped", async (scenario) => {
    expect(await measure(scenario)).toBeLessThanOrEqual(scenario.budget);
  });

  it("bundles a single validator into far less than the whole package", async () => {
    const [everything, single] = await Promise.all([
      measure(scenarios.find((scenario) => scenario.name === "everything") as Scenario),
      measure(scenarios.find((scenario) => scenario.name === "email") as Scenario),
    ]);
    expect(single).toBeLessThan(everything / 3);
  });

  /** Bundles one module per name, each calling that export and using nothing it returns, and gives each output. */
  const bundleUnusedCalls = async (names: readonly string[]): Promise<Map<string, string>> => {
    const directory = mkdtempSync(join(workspace, "unused-"));
    const outDir = join(directory, "out");
    const entry = Object.fromEntries(names.map((name) => [name, join(directory, `${name}.js`)]));
    for (const [name, file] of Object.entries(entry)) {
      // Nothing runs, so the missing arguments never throw.
      writeFileSync(file, `import { ${name} } from "${distEntry}"; const unused = ${name}(); export const used = 1;`);
    }
    await build({
      config: false,
      entry,
      outDir,
      format: "esm",
      platform: "neutral",
      minify: true,
      dts: false,
      clean: false,
      logLevel: "silent",
    });
    return new Map(names.map((name) => [name, readFileSync(join(outDir, `${name}.js`), "utf8")]));
  };

  it("drops a validator, check or format nothing uses", async () => {
    const functions = Object.entries((await import(distEntry)) as Record<string, unknown>)
      .filter(([name, value]) => typeof value === "function" && !name.endsWith("Message"))
      .map(([name]) => name);
    const factories = functions.filter((name) => ![...KEPT_CALLS, ...NOT_FACTORIES, ...MADE_BY_A_CALL].includes(name));

    const outputs = await bundleUnusedCalls(factories);

    // A new factory without the mark is named here. Dropped, only the `used` export stays.
    expect([...outputs].flatMap(([name, output]) => (output.length > 60 ? [name] : []))).toEqual([]);
    expect(factories.length).toBeGreaterThan(70);
  });

  it("keeps a call that throws on purpose", async () => {
    const outputs = await bundleUnusedCalls(KEPT_CALLS);

    expect([...outputs].flatMap(([name, output]) => (output.length > 500 ? [name] : []))).toEqual(KEPT_CALLS);
  });
});
