import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import postcss, { type AtRule } from "postcss";
import { expect, test } from "vitest";

/* `registry.json` is the list of what the package supports. It does not produce
   the stylesheet -- the stylesheet is hand-written -- so its job is to be
   checked against it, and against itself.

   This file is its only reader. Every field the registry carries is therefore
   either checked here or documentation, and the schema beside it is enforced by
   the first test below rather than by a validator nobody runs. */

interface FillPresentation {
  "ui-fill": string;
  "ui-fg-on-fill": string;
}

interface Bound {
  token: string;
  kind: "cap" | "floor";
  value: string;
  escape: string | null;
  reason: string;
}

interface ComponentEntry {
  class: string;
  default: { fill?: string; edge?: string; ground?: string; elevation: number };
  art?: string[];
  native: string[];
  renamedFrom?: string;
  renameReason?: string;
  composition?: "frame" | "none";
  compositionReason?: string;
  bounds?: Bound[];
  modifiers: string[];
  intents: string[];
}

interface AestheticEntry {
  class: string;
  completeShadow: boolean;
  solo: string;
  completeShadowReason?: string;
  selectorReason?: string;
  selectors?: string[];
}

interface Registry {
  presentation: {
    fill: Record<string, FillPresentation>;
    edge: Record<string, { "ui-border": string }>;
    hoverStep: string;
  };
  intents: Record<string, { aliases?: string[]; family: string; fillMax: string }>;
  modifiers: Record<string, unknown>;
  material?: Record<string, { readers: string[] }>;
  components: ComponentEntry[];
  compositionHelpers?: {
    class: string;
    extends?: string;
    intents?: string[];
    modifiers?: string[];
  }[];
  boxStates?: string[];
  helpers?: string[];
  aesthetics?: AestheticEntry[];
}

const executeFile = promisify(execFile);
const packageRoot = path.dirname(fileURLToPath(new URL("../../package.json", import.meta.url)));
const registry = JSON.parse(await readFile(path.join(packageRoot, "registry.json"), "utf8")) as Registry;
const read = async (file: string): Promise<string> => readFile(path.join(packageRoot, file), "utf8");

/* Every stylesheet the package ships, so a check covers what is there rather
   than a list someone has to remember to extend. */
async function sourceFiles(): Promise<{ file: string; source: string }[]> {
  const entries = await readdir(path.join(packageRoot, "src"), {
    recursive: true,
  });
  return Promise.all(
    entries
      .filter((entry) => entry.endsWith(".css"))
      .map((entry) => entry.split(path.sep).join("/"))
      .map(async (file) => ({
        file,
        source: await read(path.posix.join("src", file)),
      })),
  );
}

function shippedClassNames(): string[] {
  const modifiers = Object.entries(registry.modifiers).flatMap(([group, value]) =>
    group === "elevation"
      ? Object.entries(value as Record<string, { aliases?: string[] }>).flatMap(([key, entry]) => [
          key,
          ...(entry.aliases ?? []),
        ])
      : (value as string[]),
  );
  return [
    ...Object.keys(registry.presentation.fill),
    ...Object.keys(registry.presentation.edge),
    ...Object.keys(registry.intents),
    ...Object.values(registry.intents).flatMap((intent) => intent.aliases ?? []),
    ...modifiers,
    ...registry.components.map((component) => component.class),
    ...(registry.helpers ?? []),
    ...(registry.aesthetics ?? []).map((aesthetic) => aesthetic.class),
    ...(registry.aesthetics ?? []).map((aesthetic) => aesthetic.solo),
  ];
}

/* Every aesthetic paired with its registry entry, so a check can hold the two
   against each other. */
async function aestheticSources(): Promise<{ aesthetic: AestheticEntry; name: string; source: string }[]> {
  return Promise.all(
    (registry.aesthetics ?? []).map(async (aesthetic) => ({
      aesthetic,
      name: aesthetic.class,
      source: await read(`src/aesthetics/${aesthetic.class}.css`),
    })),
  );
}

/* Comments name components constantly and legitimately -- they explain what a
   token reaches. Only selectors are the violation. */
const withoutComments = (source: string): string => source.replaceAll(/\/\*[\s\S]*?\*\//g, "");

/* The schema documents the registry's shape, and a schema nothing runs is a
   comment with punctuation. This walks the two together rather than pulling in a
   validator: the registry uses one small corner of JSON Schema -- type, required,
   properties, additionalProperties, items, pattern, enum, minimum, maximum,
   dependentRequired -- and covering exactly that corner costs less than the
   dependency would. Anything the schema grows beyond it fails loudly below. */
const SUPPORTED_KEYWORDS = new Set([
  "$id",
  "$schema",
  "additionalProperties",
  "const",
  "dependentRequired",
  "description",
  "enum",
  "else",
  "if",
  "items",
  "maximum",
  "minimum",
  "pattern",
  "properties",
  "required",
  "title",
  "then",
  "type",
  "uniqueItems",
]);

interface Schema {
  additionalProperties?: boolean | Schema;
  const?: unknown;
  dependentRequired?: Record<string, string[]>;
  enum?: unknown[];
  else?: Schema;
  if?: Schema;
  items?: Schema;
  maximum?: number;
  minimum?: number;
  pattern?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  then?: Schema;
  type?: string | string[];
  uniqueItems?: boolean;
  [keyword: string]: unknown;
}

function validate(value: unknown, schema: Schema, path: string, problems: string[]): void {
  for (const keyword of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(keyword)) {
      problems.push(`${path}: schema uses unsupported keyword "${keyword}"`);
    }
  }

  const types = schema.type === undefined ? [] : [schema.type].flat();
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const matches = actual === "number" && Number.isInteger(value) ? [actual, "integer"] : [actual];

  if (types.length > 0 && !types.some((type: string) => matches.includes(type))) {
    problems.push(`${path}: expected ${types.join(" or ")}, got ${actual}`);
    return;
  }

  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    problems.push(`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join(", ")}`);
  }

  if (schema.const !== undefined && value !== schema.const) {
    problems.push(`${path}: expected ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }

  if (schema.if !== undefined) {
    const conditionProblems: string[] = [];

    validate(value, schema.if, path, conditionProblems);
    validate(value, conditionProblems.length === 0 ? (schema.then ?? {}) : (schema.else ?? {}), path, problems);
  }

  if (typeof value === "string" && schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
    problems.push(`${path}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      problems.push(`${path}: ${value} is below ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      problems.push(`${path}: ${value} is above ${schema.maximum}`);
    }
  }

  if (Array.isArray(value) && schema.uniqueItems === true) {
    /* Comparison by serialization, which is enough for the arrays the registry
       holds: they are strings and flat objects with stable key order. */
    const seen = new Set(value.map((entry) => JSON.stringify(entry)));

    if (seen.size !== value.length) {
      problems.push(`${path}: contains duplicate entries`);
    }
  }

  if (Array.isArray(value) && schema.items !== undefined) {
    const items = schema.items;

    value.forEach((entry, index) => validate(entry, items, `${path}[${index}]`, problems));
    return;
  }

  if (actual !== "object") {
    return;
  }

  const entries = value as Record<string, unknown>;

  for (const key of schema.required ?? []) {
    if (!(key in entries)) {
      problems.push(`${path}: missing required "${key}"`);
    }
  }

  for (const [key, dependents] of Object.entries(schema.dependentRequired ?? {})) {
    if (key in entries) {
      for (const dependent of dependents as string[]) {
        if (!(dependent in entries)) {
          problems.push(`${path}: "${key}" requires "${dependent}"`);
        }
      }
    }
  }

  for (const [key, entry] of Object.entries(entries)) {
    const property = schema.properties?.[key];

    if (property !== undefined) {
      validate(entry, property, `${path}.${key}`, problems);
    } else if (schema.additionalProperties === false) {
      problems.push(`${path}: unexpected property "${key}"`);
    } else if (typeof schema.additionalProperties === "object") {
      validate(entry, schema.additionalProperties, `${path}.${key}`, problems);
    }
  }
}

test("the registry matches the schema beside it", async () => {
  const schema = JSON.parse(await read("registry.schema.json")) as Schema;
  const problems: string[] = [];

  validate(registry, schema, "registry", problems);

  expect(problems).toEqual([]);
});

test("component defaults require fill and edge unless composition is none", async () => {
  const schema = JSON.parse(await read("registry.schema.json")) as Schema;
  const componentSchema = schema.properties?.components?.items;
  const normal = structuredClone(registry.components.find((component) => component.class === "btn")!);
  const unboxed = structuredClone(registry.components.find((component) => component.composition === "none")!);
  const normalProblems: string[] = [];
  const unboxedProblems: string[] = [];

  delete normal.default.fill;
  delete normal.default.edge;
  validate(normal, componentSchema!, "btn", normalProblems);
  validate(unboxed, componentSchema!, "quote", unboxedProblems);

  expect(normalProblems).toEqual(['btn.default: missing required "fill"', 'btn.default: missing required "edge"']);
  expect(unboxedProblems).toEqual([]);
});

test("no class name is claimed twice", () => {
  const seen = new Map<string, number>();
  for (const name of shippedClassNames()) {
    seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  expect([...seen].filter(([, count]) => count > 1).map(([name]) => name)).toEqual([]);
});

/* `.table` shipped for months as a silent replacement for Tailwind's
   `display: table`, and nobody noticed, because a collision looks like a
   component that works right up until a consumer needs the utility it ate. */
test("no class name collides with a Tailwind static utility", async () => {
  const names = [...new Set(shippedClassNames())];
  const tailwindCliPath = fileURLToPath(
    new URL("./dist/index.mjs", import.meta.resolve("@tailwindcss/cli/package.json")),
  );
  const utilitiesUrl = new URL("./utilities.css", import.meta.resolve("tailwindcss/package.json")).href;
  const themeUrl = new URL("./theme.css", import.meta.resolve("tailwindcss/package.json")).href;
  const temporaryRoot = await mkdtemp(path.join(tmpdir(), "codenhub-styles-registry-"));
  const inputPath = path.join(temporaryRoot, "input.css");
  const outputPath = path.join(temporaryRoot, "output.css");

  try {
    await writeFile(
      inputPath,
      `@import "${utilitiesUrl}";\n@import "${themeUrl}";\n@source inline("${names.join(" ")}");\n`,
    );
    await executeFile(process.execPath, [tailwindCliPath, "-i", inputPath, "-o", outputPath], { cwd: packageRoot });
    const emitted = new Set(
      [...(await readFile(outputPath, "utf8")).matchAll(/^\.([a-z0-9-]+)\s*\{/gm)].map((match) => match[1]),
    );
    expect(names.filter((name) => emitted.has(name))).toEqual([]);
  } finally {
    await rm(temporaryRoot, { force: true, recursive: true });
  }
}, 30_000);

/* A default naming a presentation that does not exist renders as nothing at
   all, because the missing percentage makes the whole `color-mix()` invalid. */
test("every component's default names a presentation that exists", () => {
  const problems: string[] = [];
  for (const { class: name, default: resting } of registry.components) {
    if (resting.fill !== undefined && registry.presentation.fill[resting.fill] === undefined) {
      problems.push(`${name}: unknown fill "${resting.fill}"`);
    }
    if (resting.edge !== undefined && registry.presentation.edge[resting.edge] === undefined) {
      problems.push(`${name}: unknown edge "${resting.edge}"`);
    }
    if ((resting.fill === undefined) !== (resting.edge === undefined)) {
      problems.push(`${name}: declares one half of a presentation pair`);
    }
  }
  expect(problems).toEqual([]);
});

/* The two intent resets are the only selector lists in the package maintained by
   hand, so they are the two worth checking. A component missing from one reads
   an undefined `--intent-*`, which makes every `color-mix()` referencing it
   invalid at computed-value time and silently drops the declaration -- so the
   component renders as nothing rather than as an error. */
const whereSelectors = (source: string): Set<string> => {
  /* The first `:where(` that opens a selector, at the start of its line: one
     inside a selector, such as a `data-contrast` guard, is not the reset. */
  const open = source.search(/^\s*:where\(/m);
  const start = source.indexOf(":where(", open) + ":where(".length;

  return new Set(
    source
      .slice(start, source.indexOf(")", start))
      .split(",")
      .map((selector) => selector.trim()),
  );
};

test("every component is in an intent reset", async () => {
  /* Both lists are read as selector lists, and the native one has to be: asking
     whether the file text contains the element name passes on any file long
     enough to contain it anywhere. `pre` is inside `prefers-reduced-transparency`
     and `select` is inside `selector`, so most of these elements could have been
     missing from the reset with this test still green. */
  const reset = whereSelectors(await read("src/intent.css"));
  const native = whereSelectors(await read("src/native.css"));
  const problems: string[] = [];

  for (const { class: name } of registry.components) {
    if (!reset.has(`.${name}`)) {
      problems.push(`.${name} is missing from the intent reset in intent.css`);
    }
  }
  for (const selector of registry.components.flatMap((component) => component.native)) {
    const element = selector.split(/[.:[]/)[0];
    if (!native.has(element)) {
      problems.push(`${element} is missing from the native intent reset in native.css`);
    }
  }
  expect(problems).toEqual([]);
});

/* A component's `native` list says which bare elements `/native` maps onto it,
   so it has to be the selectors `native.css` composes the component into. The
   `ipt` entry once claimed every `<input>` but the toggles and buttons, range,
   colour, file, image, and hidden included, where `native.css` names only the
   typed text fields. Compared as sets, with a `:where()` the rule wraps a
   refinement in left out, since it adds no element; a component listing no
   native element is not held to it. */
test("every component's native list is what native.css composes into it", async () => {
  const composed = new Map<string, Set<string>>();

  postcss.parse(await read("src/native.css")).walkAtRules("compose", (rule) => {
    const name = rule.params.split(/\s+/)[0]!;
    const selectors = (rule.parent as { selectors?: string[] }).selectors ?? [];
    const set = composed.get(name) ?? new Set<string>();

    for (const selector of selectors) {
      set.add(selector.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, "").replace(/\s+/g, ""));
    }
    composed.set(name, set);
  });

  const mismatches = registry.components
    .filter((component) => component.native.length > 0)
    .map((component) => ({
      class: component.class,
      registry: [...component.native].map((selector) => selector.replace(/\s+/g, "")).sort(),
      native: [...(composed.get(component.class) ?? [])].sort(),
    }))
    .filter((entry) => JSON.stringify(entry.registry) !== JSON.stringify(entry.native));

  expect(mismatches).toEqual([]);
});

/* Every utility in `src/` -- a rule directly in `@layer utilities` whose
   selector is one class, as `scripts/lib/compile.mjs` reads it -- with its rule
   as written, from the selector to the closing brace. */
async function utilityRules(): Promise<{ name: string; text: string }[]> {
  return (await sourceFiles()).flatMap(({ source }) => utilityRulesIn(source));
}

function utilityRulesIn(source: string): { name: string; text: string }[] {
  const rules: { name: string; text: string }[] = [];

  postcss.parse(source).walkRules((rule) => {
    const parent = rule.parent;

    if (
      parent?.type === "atrule" &&
      (parent as AtRule).name === "layer" &&
      (parent as AtRule).params === "utilities" &&
      /^\.[A-Za-z0-9_-]+$/.test(rule.selector)
    ) {
      rules.push({ name: rule.selector.slice(1), text: rule.toString() });
    }
  });
  return rules;
}

/* One file's utilities, keyed by name, each from its opening brace, as
   `shippedUtilities` keys every file's. */
function utilitiesIn(source: string): Map<string, string> {
  return new Map(utilityRulesIn(source).map(({ name, text }) => [name, text.slice(text.indexOf("{"))]));
}

/* Every utility's block, keyed by name, so a check can ask what one component
   declares instead of whether a string appears somewhere in five concatenated
   files. */
async function shippedUtilities(): Promise<Map<string, string>> {
  return new Map((await utilityRules()).map(({ name, text }) => [name, text.slice(text.indexOf("{"))]));
}

/* The declarations directly in a utility's `@layer families` block, where an
   intent sets its slots, one per line, or `null` when it has none. Nested
   rules, such as the `prefers-contrast` override, are left out. */
function familiesBlock(block: string | undefined): string | null {
  if (block === undefined) {
    return null;
  }

  const families = (postcss.parse(`x${block}`).first as postcss.Rule).nodes.find(
    (node): node is AtRule => node.type === "atrule" && node.name === "layer" && node.params === "families",
  );

  return families?.nodes?.filter((node) => node.type === "decl").join("\n") ?? null;
}

/* A utility's own declarations, with every nested selector and at-rule dropped.
   The two guards below ask what a component declares at rest, and `&:hover`,
   `&.p-sm` and `&.interactive` all sit inside the same block, so a component
   setting its fill only on hover would otherwise read as having declared it.
   `shippedUtilities` slices from the opening brace, so the walk starts past it. */
function rootDeclarations(block: string): string {
  let root = "";
  let depth = 0;

  for (let index = 1; index < block.length; index += 1) {
    const char = block[index];

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      if (depth === 0) {
        break;
      }
      depth -= 1;
    } else if (depth === 0) {
      root += char;
    }
  }
  return root;
}

/* Shared composition rather than components: they are `@utility` so `@apply` can
   reach them, which also makes them class names a consumer could type. The
   registry lists them under `compositionHelpers` rather than `components`, since
   each is a part components are built from; add or audit one there. Two of them
   -- `text-control` and `surface` -- are documented as the low-level boxes a
   consumer builds on when the package ships no component for what they are
   making; the other three are internal. Both documented ones are in the intent
   reset, which is what a typeable class needs to paint at all. */
const composition = new Set((registry.compositionHelpers ?? []).map((helper) => helper.class));

/* The class families that are utilities, so `@apply` and Tailwind's variants
   reach them: every intent, both halves of presentation, elevation, size, the
   corner patterns, and every modifier a component reads. `disabled` is not
   one: it is a state beside `:disabled` and `[aria-disabled]`, matched as a
   selector, and `sketch-rounded` belongs to its aesthetic's stylesheet. */
const families = new Set([
  ...Object.keys(registry.intents),
  ...Object.keys(registry.presentation.fill),
  ...Object.keys(registry.presentation.edge),
  ...Object.keys(registry.modifiers.elevation as Record<string, unknown>),
  ...(registry.modifiers.size as string[]),
  ...(registry.modifiers.padding as string[]),
  ...(registry.modifiers.layout as string[]),
  ...(registry.modifiers.rule as string[]),
  ...(registry.modifiers.density as string[]),
  ...(registry.modifiers.state as string[]).filter((name) => name !== "disabled"),
  "icon",
  "pill",
  "cut-diagonal",
  "cut-diagonal-reverse",
]);

/* The registry is the list of what the package supports, so a utility it does
   not name is either drift or an accidental part of the public surface. `.table`
   shipped for months this way. */
test("every shipped utility is in the registry", async () => {
  const known = new Set([
    ...registry.components.map((component) => component.class),
    ...(registry.helpers ?? []),
    ...composition,
    ...families,
  ]);
  expect([...(await shippedUtilities()).keys()].filter((name) => !known.has(name))).toEqual([]);
});

/* A published default is a promise about what a component looks like with no
   presentation class on it, so it has to be the number the component actually
   declares -- in its own block, not somewhere in the package.

   `composition: "none"` exempts only components that publish neither axis.
   `.quote` paints its own left bar, but still publishes a fill and edge, so its
   custom renderer must declare those defaults. */
test("every component declares its published default", async () => {
  const utilities = await shippedUtilities();
  const problems: string[] = [];

  for (const component of registry.components) {
    const { fill, edge, ground, elevation } = component.default;
    if (component.composition === "none" && fill === undefined && edge === undefined) {
      continue;
    }
    const fillPresentation = fill === undefined ? undefined : registry.presentation.fill[fill];
    const edgePresentation = edge === undefined ? undefined : registry.presentation.edge[edge];
    if (fillPresentation === undefined || edgePresentation === undefined) {
      problems.push(`${component.class} has a missing or invalid published fill or edge`);
      continue;
    }
    const block = utilities.get(component.class);
    if (block === undefined) {
      problems.push(`${component.class} ships no utility`);
      continue;
    }
    /* All four, every time. A missing `--_d-fg-on-fill` silently inherits a
       colour and a missing `--_d-border` silently drops the border, because an
       undefined `var()` inside `color-mix()` invalidates the declaration rather
       than reporting anything. */
    for (const declaration of [
      `--_d-fill: ${fillPresentation["ui-fill"]};`,
      `--_d-fg-on-fill: ${fillPresentation["ui-fg-on-fill"]};`,
      `--_d-border: ${edgePresentation["ui-border"]};`,
      `--_d-elevation: ${elevation};`,
      /* The ground is the fifth, where a component has one. It is what a
         component at 0% fill sits on, so leaving it out is the difference
         between a tinted plate and a transparent one. */
      ...(ground === undefined ? [] : [`--_d-ground: var(${ground});`]),
    ]) {
      if (!block.includes(declaration)) {
        problems.push(`${component.class} should declare ${declaration}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

/* The same contract as above, for the shared utilities rather than the
   components. They are `@utility`, so they are class names a consumer can type,
   and `box` reads `--_d-fill`, `--_d-fg-on-fill` and `--_d-border` with no
   fallback -- that absence is what forces a component to state its whole resting
   geometry in one place. A utility that composes `box` and leaves one out paints
   nothing where that slot was read, because an undefined `var()` inside a
   `color-mix()` invalidates the declaration instead of reporting anything.
   `surface` shipped that way: bare `surface` had no fill and no border. */
test("every composition utility that takes box states its resting geometry", async () => {
  const utilities = await shippedUtilities();
  const problems: string[] = [];

  for (const name of composition) {
    const block = utilities.get(name);

    if (name === "box" || block === undefined) {
      continue;
    }
    const root = rootDeclarations(block);
    const applied = [...root.matchAll(/@compose ([^;]*);/g)].flatMap(([, list]) => list.trim().split(/\s+/));

    if (!applied.includes("box")) {
      continue;
    }
    for (const slot of ["--_d-fill", "--_d-fg-on-fill", "--_d-border"]) {
      if (!root.includes(`${slot}:`)) {
        problems.push(`${name} should declare ${slot}`);
      }
    }
  }
  expect(problems).toEqual([]);
});

/* `@apply` inlines the utility's declarations where it is written, so anything
   the utility declares itself wins over the same slot written above it. A
   component's own resting geometry therefore has to come after the composition
   it applies: `surface` is bare and edged, and a solid tooltip stating its fill
   first would paint as a bare one with nothing to show for it. */
test("a component states its resting geometry after the composition it applies", async () => {
  const utilities = await shippedUtilities();
  const slots = ["--_d-fill", "--_d-fg-on-fill", "--_d-border"];
  const declaring = [...composition].filter((name) => {
    const block = utilities.get(name);

    return block !== undefined && slots.some((slot) => rootDeclarations(block).includes(slot + ":"));
  });
  const problems: string[] = [];

  for (const [name, block] of utilities) {
    const root = rootDeclarations(block);

    for (const applied of declaring) {
      if (name === applied) {
        continue;
      }
      const at = [...root.matchAll(/@compose ([^;]*);/g)].find(([, list]) =>
        list.trim().split(/\s+/).includes(applied),
      )?.index;

      if (at === undefined) {
        continue;
      }
      for (const slot of slots) {
        const own = root.indexOf(slot + ":");

        if (own !== -1 && own < at) {
          problems.push(`${name} declares ${slot} above its @compose ${applied}`);
        }
      }
    }
  }
  expect(problems).toEqual([]);
});

/* The two guards above are only as good as the walk that feeds them, and it is
   a hand-rolled brace counter over text. One block carries all three cases: a
   slot at the root, a slot nested inside a selector, and a slot at the root
   after that nesting closes -- which is where an off-by-one in the depth count
   shows up. A silent bug here weakens both guards without failing anything. */
test("the root walk keeps a component's own declarations and drops its nested ones", () => {
  const root = rootDeclarations(`{
  @compose box;
  --_d-fill: 100%;
  &:hover {
    --_d-fg-on-fill: 100%;
  }
  --_d-border: 100%;
}`);

  expect(root).toContain("@compose box;");
  expect(root).toContain("--_d-fill:");
  expect(root, "declared only on hover").not.toContain("--_d-fg-on-fill:");
  expect(root, "after the nesting closes").toContain("--_d-border:");
});

/* Check 8. Most bounds clamp a presentation axis input, and `axes.spec.ts`
   holds those against the computed value. Two clamp a piece of material geometry
   instead: `--ui-shadow-spread`, because a 16px chip cannot spend a thick
   aesthetic's full inset ring, and `--ui-border-width` on a checked `.radio`,
   because a doubled thick line closes the circle over its own dot. Those are
   bounds like any other -- recorded, reasoned, and here held against the
   `min()` seam in the component's own block in both directions: a seam with no
   bound is an unpublished clamp, a bound with no seam is a promise nothing
   keeps, and a bound whose `kind` or `value` disagrees with the seam is a
   record that has drifted from the code. See
   model-composition.md#the-bounds-that-survive-and-the-test-for-keeping-one. */
test("every geometry-cap bound matches its min() seam, and every seam a bound", async () => {
  const utilities = await shippedUtilities();
  /* The declaration each geometry token is clamped through. */
  const property: Record<string, string> = {
    "--ui-shadow-spread": "--_ss",
    "--ui-border-width": "border-width",
  };
  /* The `min(...)` value assigned to `<name>` in `block`, parens balanced, or
     null when the block does not clamp that property with a `min()`. */
  const minSeam = (block: string, name: string): string | null => {
    const opener = `${name}: min(`;
    const at = block.indexOf(opener);

    if (at === -1) {
      return null;
    }

    const start = at + `${name}: `.length;
    let depth = 0;
    let index = start + "min".length;

    do {
      depth += block[index] === "(" ? 1 : block[index] === ")" ? -1 : 0;
      index += 1;
    } while (depth > 0 && index < block.length);

    return block.slice(start, index);
  };
  const problems: string[] = [];

  for (const component of registry.components) {
    const block = utilities.get(component.class);
    const geometryBounds = (component.bounds ?? []).filter((bound) => bound.token in property);
    const bounded = new Set(geometryBounds.map((bound) => bound.token));

    for (const bound of geometryBounds) {
      const seam = block === undefined ? null : minSeam(block, property[bound.token]);

      if (seam === null) {
        problems.push(`${component.class} bounds ${bound.token} but its utility has no min() seam for it`);
        continue;
      }
      if (bound.kind !== "cap") {
        problems.push(`${component.class}'s ${bound.token} bound is a ${bound.kind}, but a min() seam is a cap`);
      }
      if (!seam.includes(bound.value)) {
        problems.push(
          `${component.class}'s ${bound.token} bound value "${bound.value}" is absent from its seam ${seam}`,
        );
      }
    }

    for (const [token, name] of Object.entries(property)) {
      if (block !== undefined && minSeam(block, name) !== null && !bounded.has(token)) {
        problems.push(`${component.class} caps ${name} with min() but the registry records no ${token} bound`);
      }
    }
  }

  expect(problems).toEqual([]);
});

/* R7. Elevation multiplies every shadow length, and `calc(0 * 1)` is a number
   where a length is required: the whole `box-shadow` becomes invalid at
   computed-value time, which for a non-inherited property means `none`. One
   unitless zero removes every shadow the aesthetic reaches. */
test("every shadow length carries a unit", async () => {
  const files = await sourceFiles();
  const problems: string[] = [];

  for (const { file, source } of files) {
    for (const match of source.matchAll(/(--ui-[a-z-]*shadow-(?:x|y|blur|spread))\s*:\s*([^;]+);/g)) {
      if (/^-?\d+(?:\.\d+)?$/.test(match[2].trim())) {
        problems.push(`src/${file}: ${match[1]} is unitless (${match[2].trim()})`);
      }
    }
  }
  expect(problems).toEqual([]);
});

test("the published hover step is the one the theme declares", async () => {
  expect(await read("src/theme.css")).toContain(`--hover-step: ${registry.presentation.hoverStep};`);
});

/* R1. An aesthetic sets material, not amount and not hue. A presentation token
   here would pin every component to one fill regardless of the class on it; an
   intent slot would repaint components the aesthetic never meant to reach,
   because unlike material, hue is not supposed to cascade. `--ui-ink` is the one
   intent-adjacent token an aesthetic owns, which is how it restates the neutral
   line without naming anything. */
test("no aesthetic sets a presentation token or an intent slot", async () => {
  const forbidden = new Set(["--ui-border", "--ui-elevation", "--ui-fg-on-fill", "--ui-fill"]);
  const problems = (await aestheticSources()).flatMap(({ name, source }) =>
    [...withoutComments(source).matchAll(/(--[a-z-]+)\s*:/g)]
      .map((match) => match[1])
      .filter(
        (property) => forbidden.has(property) || property.startsWith("--intent-") || property.startsWith("--color-"),
      )
      .map((property) => `${name} sets ${property}`),
  );

  expect([...new Set(problems)]).toEqual([]);
});

/* R8. An aesthetic declares only what it owns the namespace of, and a knob it
   publishes to consumers is read rather than declared.

   The reason is the cascade, not tidiness. A custom property declared on an
   element beats an inherited one whatever the specificity, so an aesthetic that
   writes `--tile-radius: 0.75rem` on `.chunky-tile` has already outranked every
   ancestor -- including `:root`, which is where an application normally themes
   something. Every knob that first shipped in that shape was unreachable from
   the one place it would be set from: measured, an ancestor setting
   `--glass-radius-surface` left a glass card at its stock 16px, and the tile
   corner behaved the same. Reading the knob with its default as the
   `var()` fallback leaves it undeclared here, so an ancestor's value inherits in
   and a value on the element itself still wins over that.

   So the three namespaces an aesthetic may declare are `--ui-*`, the shared
   material tokens it exists to set; `--_*`, its own privates, which is where a
   knob's resolved value lands; and `--elevation-color`, the depth colour the
   material table records as an aesthetic's to name. Anything else is a knob
   wearing a public name, and this fails rather than shipping it dead. */
test("an aesthetic declares only material, privates, and the depth colour", async () => {
  const problems = (await aestheticSources()).flatMap(({ name, source }) =>
    [...withoutComments(source).matchAll(/(--[a-z_][\w-]*)\s*:/g)]
      .map((match) => match[1])
      .filter(
        (property) => !property.startsWith("--ui-") && !property.startsWith("--_") && property !== "--elevation-color",
      )
      .map((property) => `${name} declares ${property}; publish it as a knob read with a fallback instead`),
  );

  expect([...new Set(problems)]).toEqual([]);
});

/* R3. An aesthetic reaches a component through tokens, so it never has to know
   the component exists -- which is what lets a new aesthetic work on a component
   written after it, and a component get every aesthetic for free. Before this
   rule the three shipped aesthetics named 4, 17 and 19 components, each list
   written twice, once for the ancestor case and once for the self-applied one.

   Not a ban. A treatment that genuinely cannot be a token -- an extra painted
   layer, a text transform -- is a selector list the aesthetic owns. This is a
   receipt: the registry records which components an aesthetic names and why, the
   same way it records a rename, so the cost stays countable instead of
   accumulating one reasonable exception at a time. */
test("an aesthetic names a component only with a recorded reason", async () => {
  const components = registry.components.map((component) => component.class);
  const problems: string[] = [];

  for (const { aesthetic, name, source } of await aestheticSources()) {
    const recorded = new Set(aesthetic.selectors ?? []);
    const selectors = withoutComments(source);
    const named = components.filter((component) => selectors.includes(`.${component}`));

    if (recorded.size > 0 && aesthetic.selectorReason === undefined) {
      problems.push(`${name}: selectors without selectorReason`);
    }
    problems.push(
      ...named
        .filter((component) => !recorded.has(component))
        .map((component) => `${name} names .${component}, and the registry does not record it`),
      ...[...recorded]
        .filter((component) => !named.includes(component))
        .map((component) => `${name} records .${component}, which it no longer names`),
    );
  }
  expect(problems).toEqual([]);
});

/* An aesthetic that writes onto components -- sketch's rotation, liquid glass's
   layers, neobrutalism's alert slab -- has to skip a region of another aesthetic nested inside it, or
   overrule that aesthetic's material. Every list of aesthetics it names is that
   exclusion, and a list missing one is how a new aesthetic would silently take
   another's treatment. */
test("an aesthetic writing onto components excludes every other aesthetic", async () => {
  const names = (registry.aesthetics ?? []).map((aesthetic) => aesthetic.class);
  const excluding = ["sketch", "glass", "neobrutalism"];
  const sources = await Promise.all(
    excluding.map(async (name) => [name, withoutComments(await read(`src/aesthetics/${name}.css`))] as const),
  );
  const problems: string[] = [];

  for (const [name, source] of sources) {
    const others = names.filter((other) => other !== name).toSorted();
    const lists = [...source.matchAll(/:is\(([^()]*)\)/g)]
      .map(([, list]) => list!.split(",").map((selector) => selector.trim().replace(/^\./, "")))
      .filter((listed) => listed.some((listedName) => others.includes(listedName)));

    if (!names.includes(name) || lists.length === 0) {
      problems.push(`${name} names no exclusion list`);
    }
    for (const listed of lists) {
      if (listed.toSorted().join() !== others.join()) {
        problems.push(`${name} excludes ${listed.toSorted().join(", ")}, not ${others.join(", ")}`);
      }
    }
  }

  expect(problems).toEqual([]);
});

/* A solo class is the aesthetic painted onto one element the package does not
   style, so its material has to work with nothing else in scope. A material
   `--ui-*` token and `--elevation-color` belong to whichever aesthetic an
   ancestor carries -- a solo glass pane inside a `.pixel` region would take
   pixel's zero radius, and inside `.chunky-tile` it would cast a black shadow.
   Reading one would make the look depend on the aesthetic around it, which is
   the one cascade the class exists to ignore.

   Presentation, intent, and elevation are not material, and a solo class
   composes with them the way a component does: `--ui-fill`, `--ui-border`,
   `--ui-fg-on-fill`, `--ui-elevation`, and the intent slots are the inputs it
   may read. See docs/internal/model-adding-an-aesthetic.md#solo-classes. */
const SOLO_INPUTS = new Set(["--ui-fill", "--ui-border", "--ui-fg-on-fill", "--ui-elevation"]);

test("every aesthetic ships its solo class, and the solo class reads no material token", async () => {
  const problems: string[] = [];

  for (const { aesthetic, name, source } of await aestheticSources()) {
    const rules = [...withoutComments(source).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) =>
      selector!.includes(`.${aesthetic.solo}`),
    );

    if (aesthetic.solo !== `${name}-solo`) {
      problems.push(`${name} names its solo class ${aesthetic.solo}, not ${name}-solo`);
    }
    if (rules.length === 0) {
      problems.push(`${name} declares no .${aesthetic.solo} rule`);
    }
    for (const [, selector, body] of rules) {
      for (const [token] of body!.matchAll(/var\(--(?:ui-[a-z-]+|elevation-color)/g)) {
        if (!SOLO_INPUTS.has(token.slice(4))) {
          problems.push(`${selector!.trim()} reads ${token.slice(4)}`);
        }
      }
    }
  }

  expect(problems).toEqual([]);
});

/* Every solo class composes fill, ink, and edge from the same inputs, and each
   aesthetic file is a standalone entrypoint, so each carries its own copy of
   that block -- the cost `.quote` and `.progress` pay for not composing `box`.
   Copies drift; this holds them to one text. The ink an aesthetic names for its
   neutral line is the one line that differs, and each must name one. */
test("every solo class carries the same composition", async () => {
  const blocks = (await aestheticSources()).map(({ aesthetic, name, source }) => {
    const rule = withoutComments(source).match(new RegExp(`\\n\\.${aesthetic.solo} \\{([^{}]*)\\}`))?.[1] ?? "";
    const declarations = [...rule.matchAll(/(--_solo-[a-z-]+):\s*([^;]+);/g)].map(
      ([, property, value]) => [property!, value!.replaceAll(/\s+/g, " ").replaceAll("( ", "(").trim()] as const,
    );

    return { name, declarations: new Map(declarations) };
  });
  const shared = [
    "--_solo-intent-color",
    "--_solo-intent-contrast",
    "--_solo-intent-strong",
    "--_solo-intent-border",
    "--_solo-intent-fill-max",
    "--_solo-color",
    "--_solo-contrast",
    "--_solo-strong",
    "--_solo-capped",
    "--_solo-fill",
    "--_solo-on-fill",
    "--_solo-fg",
  ];
  const [first, ...rest] = blocks;
  const problems: string[] = [];

  for (const property of shared) {
    if (!first!.declarations.has(property)) {
      problems.push(`${first!.name} declares no ${property}`);
    }
    for (const block of rest) {
      if (block.declarations.get(property) !== first!.declarations.get(property)) {
        problems.push(`${block.name} and ${first!.name} disagree on ${property}`);
      }
    }
  }
  for (const block of blocks) {
    if (!block.declarations.get("--_solo-ink")?.startsWith("var(--_solo-intent-border,")) {
      problems.push(`${block.name} does not read the element's intent ahead of its own ink`);
    }
  }

  expect(problems).toEqual([]);
});

test("the package publishes an entrypoint for every aesthetic in the registry", async () => {
  const manifest = JSON.parse(await read("package.json")) as {
    exports: Record<string, unknown>;
  };
  for (const aesthetic of registry.aesthetics ?? []) {
    expect(manifest.exports, `./aesthetics/${aesthetic.class}`).toHaveProperty(`./aesthetics/${aesthetic.class}`);
  }
});

/* Shadow parts resolve individually, so an omitted part can come from another
   aesthetic in scope or fall through to component- or foundation-owned geometry,
   producing mixed material. Declaring the whole geometry is the contract, and
   there is no exemption from it: `--ui-surface-shadow` replaces the shadow of
   surfaces only, so the parts still paint every button, chip and control. */
test("every aesthetic declares a whole shadow geometry", async () => {
  const parts = ["--ui-shadow-x", "--ui-shadow-y", "--ui-shadow-blur", "--ui-shadow-spread"];
  const sources = await Promise.all(
    (registry.aesthetics ?? []).map(async (aesthetic) => ({
      name: aesthetic.class,
      source: await read(`src/aesthetics/${aesthetic.class}.css`),
    })),
  );
  const problems = sources
    .map(({ name, source }) => ({
      missing: parts.filter((part) => !source.includes(`${part}:`)),
      name,
    }))
    .filter(({ missing }) => missing.length > 0)
    .map(({ missing, name }) => `${name} declares no ${missing.join(", ")}`);

  expect(problems).toEqual([]);
});

/* The label weight and tracking are declared by chunky tile and cleared with
   `initial` by every other aesthetic, so an aesthetic nested inside chunky tile
   keeps the button's and the badge's own label rather than inheriting chunky
   tile's heavier one. See docs/internal/model-cascade.md#cascade-layers. */
test("every aesthetic declares or clears the label weight and tracking", async () => {
  const problems: string[] = [];

  for (const { name, source } of await aestheticSources()) {
    const clean = withoutComments(source);
    const ruleMatch = clean.match(new RegExp(String.raw`\.${name}(?![A-Za-z0-9_-])[^{]*\{([^{}]*)\}`));

    if (!ruleMatch) {
      problems.push(`${name} has no .${name} rule`);
      continue;
    }

    const body = ruleMatch[1]!;
    const expected =
      name === "chunky-tile"
        ? { "--ui-label-weight": "800", "--ui-label-tracking": "0.04em" }
        : { "--ui-label-weight": "initial", "--ui-label-tracking": "initial" };

    for (const [slot, value] of Object.entries(expected)) {
      const declaration = new RegExp(String.raw`(?:^|\s)${slot}\s*:\s*${value}\s*;`);

      if (!declaration.test(body)) {
        problems.push(`${name} should declare ${slot}: ${value}`);
      }
    }
  }

  expect(problems).toEqual([]);
});

/* `--ui-control-ink` is named by every aesthetic: glass and chunky tile name a
   line of their own, and the ink aesthetics name the theme's control border,
   because their ink is the primary colour in both themes. Naming it rather
   than clearing it is also what keeps a region nested inside glass or chunky
   tile from inheriting theirs. See docs/internal/model-presentation.md#presentation. */
test("every aesthetic names or clears the control ink", async () => {
  const named = new Set(["glass", "chunky-tile", "neobrutalism", "pixel", "cyber", "sketch"]);
  const problems: string[] = [];

  for (const { name, source } of await aestheticSources()) {
    const clean = withoutComments(source);
    const body = clean.match(new RegExp(String.raw`\.${name}(?![A-Za-z0-9_-])[^{]*\{([^{}]*)\}`))?.[1];
    const value = body?.match(/(?:^|\s)--ui-control-ink\s*:\s*([^;]+);/)?.[1]?.trim();

    if (value === undefined) {
      problems.push(`${name} declares no --ui-control-ink`);
    } else if (named.has(name) === (value === "initial")) {
      problems.push(`${name} should ${named.has(name) ? "name" : "clear"} --ui-control-ink, found ${value}`);
    }
  }

  expect(problems).toEqual([]);
});

/* `--ui-rule-ink` is the control ink's counterpart for the lines a table draws
   on its plate: named by glass, whose neutral line is a highlight that vanishes
   there, and cleared by every other aesthetic so a table nested inside glass
   draws its own. */
test("every aesthetic names or clears the rule ink", async () => {
  const named = new Set(["glass"]);
  const problems: string[] = [];

  for (const { name, source } of await aestheticSources()) {
    const clean = withoutComments(source);
    const body = clean.match(new RegExp(String.raw`\.${name}(?![A-Za-z0-9_-])[^{]*\{([^{}]*)\}`))?.[1];
    const value = body?.match(/(?:^|\s)--ui-rule-ink\s*:\s*([^;]+);/)?.[1]?.trim();

    if (value === undefined) {
      problems.push(`${name} declares no --ui-rule-ink`);
    } else if (named.has(name) === (value === "initial")) {
      problems.push(`${name} should ${named.has(name) ? "name" : "clear"} --ui-rule-ink, found ${value}`);
    }
  }

  expect(problems).toEqual([]);
});

/* The rule of every utility in the package, without comments, keyed by name,
   so a nested modifier stays inside its component. */
async function utilityBodies(): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();

  for (const { name, text } of await utilityRules()) {
    bodies.set(name, (bodies.get(name) ?? "") + withoutComments(text));
  }

  return bodies;
}

/* `surface` and `text-control` carry their neutral reset for an element the
   package does not name, as `:where(&:not(<exclusions>))`. The exclusions are
   the package's own classes that apply the utility -- they keep the reset in
   `intent.css`, in `components` -- and the six intent classes. Both halves are
   a hand-kept list: a new component applying the utility and missing here
   takes the reset in `utilities`, where it beats a consumer's own intent class
   declared in `components`; a listed class that no longer applies it is a
   stale name. So the list is held to the stylesheet's own answer: every
   utility whose body applies this one, directly or through another, the
   utility's own class, and every intent but `.neutral`, which takes the reset
   on purpose. See docs/internal/model-registry.md#what-apply-carries. */
test("the carried neutral resets exclude exactly the package classes that apply them", async () => {
  const bodies = await utilityBodies();
  const applied = (body: string): string[] =>
    [...body.matchAll(/@compose ([^;]*);/g)].flatMap(([, list]) => list!.trim().split(/\s+/));
  const intents = Object.keys(registry.intents).filter((name) => name !== "neutral");
  const problems: string[] = [];

  /* `@compose` outside any utility names a selector this test cannot list, so
     it is reported rather than missed. */
  const appliedAnywhere = (await sourceFiles()).flatMap(({ source }) => applied(withoutComments(source)));
  const appliedInUtilities = [...bodies.values()].flatMap(applied);

  for (const helper of ["surface", "text-control"]) {
    const count = (names: string[]) => names.filter((name) => name === helper).length;

    if (count(appliedAnywhere) !== count(appliedInUtilities)) {
      problems.push(`@compose ${helper} is used outside a utility, which this check cannot list`);
    }

    const appliers = new Set<string>([helper]);
    let grew = true;

    while (grew) {
      grew = false;
      for (const [name, body] of bodies) {
        if (!appliers.has(name) && applied(body).some((target) => appliers.has(target))) {
          appliers.add(name);
          grew = true;
        }
      }
    }

    const list = bodies.get(helper)?.match(/:where\(\s*&:not\(([^)]*)\)\s*\)/)?.[1];

    if (list === undefined) {
      problems.push(`could not find the carried neutral reset in utility ${helper}`);
      continue;
    }
    const excluded = new Set(list.split(",").map((selector) => selector.trim()));
    const expected = new Set([...[...appliers].map((name) => `.${name}`), ...intents.map((name) => `.${name}`)]);

    for (const selector of expected) {
      if (!excluded.has(selector)) {
        problems.push(`${helper}'s carried reset should exclude ${selector}`);
      }
    }
    for (const selector of excluded) {
      if (!expected.has(selector)) {
        problems.push(
          `${helper}'s carried reset excludes ${selector}, which neither applies ${helper} nor is an intent`,
        );
      }
    }
  }

  expect(problems).toEqual([]);
});

/* A material token's readers are recorded so a change to who reads it is a
   change to the registry, and the record is only worth keeping if it is the
   stylesheet's own answer. */
test("every material token's readers are the utilities that read it", async () => {
  const bodies = await utilityBodies();
  const problems: string[] = [];

  for (const [token, { readers }] of Object.entries(registry.material ?? {})) {
    const reads = new RegExp(String.raw`var\(\s*${token}\s*[,)]`);
    const actual = [...bodies].filter(([, body]) => reads.test(body)).map(([name]) => name);

    if (actual.toSorted().join() !== readers.toSorted().join()) {
      problems.push(`${token} is read by ${actual.toSorted().join(", ")}, the registry says ${readers.join(", ")}`);
    }
  }

  expect(problems).toEqual([]);
});

/* Material inherits, so an aesthetic that leaves a token alone hands a region
   nested inside it whatever the aesthetic outside set. Every aesthetic names or
   clears each one, the way it already does the shadow geometry.

   The set is the registry's material map and every token any aesthetic
   declares. The map alone left `--ui-focus-inset` and `--elevation-color`
   unguarded, and both leaked: a region nested inside `.pixel` drew pixel's
   inset focus ring, and a glass card inside `.chunky-tile` cast an opaque black
   shadow. A token one aesthetic sets is one another can inherit. */
test("every aesthetic names or clears every material token", async () => {
  const problems: string[] = [];
  const sources = await aestheticSources();
  const declared = (body: string): string[] =>
    [...body.matchAll(/(?:^|\s)(--(?:ui-[a-z-]+|elevation-color))\s*:/g)].map((match) => match[1]!);
  const bodies = sources.map(
    ({ name, source }) =>
      [
        name,
        withoutComments(source).match(new RegExp(String.raw`\.${name}(?![A-Za-z0-9_-])[^{]*\{([^{}]*)\}`))?.[1] ?? "",
      ] as const,
  );
  const tokens = new Set([...Object.keys(registry.material ?? {}), ...bodies.flatMap(([, body]) => declared(body))]);

  for (const [name, body] of bodies) {
    for (const token of tokens) {
      if (!new RegExp(String.raw`(?:^|\s)${token}\s*:`).test(body)) {
        problems.push(`${name} neither names nor clears ${token}`);
      }
    }
  }

  expect(problems).toEqual([]);
});

/* `family` is the only record that `.secondary` maps onto the accent palette
   rather than a `--color-secondary-*` family that does not exist, and the
   browser suite hard-codes the same mapping. Held against the stylesheet so the
   registry cannot drift from the slots an intent actually declares.

   `fillMax` is checked the same way, and it is what makes this test a mechanism
   rather than a record. Six intents declare `100%`, which is also what `box`
   falls back to, so omitting the slot looks harmless while reading -- and is
   not: the reset writes neutral's cap onto every component root, so an intent
   that leaves the slot alone inherits a limit it never asked for and quietly
   loses most of its fill. The symptom is a slightly pale button, which is
   exactly the kind of thing that ships. */
test("every intent maps onto the color family and fill cap the registry names", async () => {
  const utilities = utilitiesIn(await read("src/intent.css"));
  const problems: string[] = [];

  for (const [name, { family, fillMax }] of Object.entries(registry.intents)) {
    const block = familiesBlock(utilities.get(name));

    if (block === null) {
      problems.push(`.${name} has no utility with an @layer families block`);
      continue;
    }
    if (!block.includes(`--intent-color: var(--color-${family})`)) {
      problems.push(`.${name} should map --intent-color onto --color-${family}`);
    }
    if (!block.includes(`--intent-fill-max: ${fillMax}`)) {
      problems.push(`.${name} should declare --intent-fill-max: ${fillMax}`);
    }
  }

  expect(problems).toEqual([]);
});

test("documents the neutral intent fill cap in every generated reference", async () => {
  const expected = registry.intents.neutral.fillMax;
  const sources = {
    "docs/usage/theming.md": await read("docs/usage/theming.md"),
    "llms-full.txt": await read("llms-full.txt"),
  };

  expect(expected).toBe("20%");
  for (const [file, source] of Object.entries(sources)) {
    const match = source.match(/Neutral stops at `([0-9]+%)`/);

    expect(match, `${file} should document the neutral fill cap`).not.toBeNull();
    expect(match?.[1], `${file} neutral fill cap`).toBe(expected);
  }
});

/* The two `:where()` resets and the `:root` floor each stand in for a missing
   intent class, so all three owe every slot an intent class writes. A slot
   missing from one of them is an undefined `var()` inside whichever
   `color-mix()` reads it, and that declaration collapses to its initial value
   without reporting anything. The floor is in `intent.css` beside `.neutral`;
   the resets are the two hand-maintained selector lists, one per file.

   The floor leaves out `--intent-border`, and must: neutral's line reads
   `--ui-ink`, which no aesthetic sets on `:root`, so a floor value is always
   the theme's grey and beats the aesthetic's ink. Its readers fall back on the
   element instead. */
const ROOT_FLOOR_OMITS = new Set(["--intent-border"]);

test("both intent resets and the root floor declare every slot the neutral intent declares", async () => {
  const intent = await read("src/intent.css");
  const native = await read("src/native.css");
  const problems: string[] = [];
  const neutralBlock = familiesBlock(utilitiesIn(intent).get("neutral"));

  if (neutralBlock === null) {
    problems.push("intent.css: could not extract .neutral intent block");
  }

  const slots = [...(neutralBlock ?? "").matchAll(/--intent-[a-z-]+(?=:)/g)].map((match) => match[0]);

  expect(slots.length).toBeGreaterThan(0);

  const rootMatch = intent.match(/(?:^|\n)\s*:root\s*\{([^{}]*--intent-color[^{}]*)}/);
  const declarations: Record<string, string | null> = {
    "the :root floor in intent.css": rootMatch?.[1] ?? null,
    "the intent reset in intent.css":
      intent.match(/:where\((?:[^()]|\([^()]*\))*\)\s*\{([^{}]*--intent-color[^{}]*)}/)?.[1] ?? null,
    "the intent reset in native.css":
      native.match(/:where\((?:[^()]|\([^()]*\))*\)\s*\{([^{}]*--intent-color[^{}]*)}/)?.[1] ?? null,
  };

  for (const [label, block] of Object.entries(declarations)) {
    if (block === null) {
      problems.push(`could not extract ${label}`);
      continue;
    }
    const isFloor = label === "the :root floor in intent.css";

    for (const slot of slots) {
      const omitted = isFloor && ROOT_FLOOR_OMITS.has(slot);

      if (!omitted && !block.includes(`${slot}:`)) {
        problems.push(`${label} is missing ${slot}`);
      }
      if (omitted && block.includes(`${slot}:`)) {
        problems.push(`${label} declares ${slot}, which resolves without the aesthetic in scope`);
      }
    }
  }

  expect(problems).toEqual([]);
});

/* An aesthetic that gives a shadow whole rather than as parts opts out of the
   elevation multiplier, because there is nothing left for the number to reach.
   `.flat` silently doing nothing is the kind of hole that has to be published
   rather than discovered, so the flag is held against the stylesheet and the
   schema requires a reason beside it. */
test("every aesthetic's complete-shadow flag matches its stylesheet", async () => {
  const problems = (await aestheticSources())
    .map(({ aesthetic, name, source }) => ({
      complete: [...withoutComments(source).matchAll(/--ui-(?:surface-)?shadow:\s*([^;]+);/g)].some(
        ([, value]) => value.trim() !== "initial",
      ),
      declared: aesthetic.completeShadow,
      name,
    }))
    .filter(({ complete, declared }) => complete !== declared)
    .map(
      ({ complete, name }) =>
        `${name} ${complete ? "gives a shadow whole but declares completeShadow: false" : "declares completeShadow: true but gives its shadow as parts"}`,
    );

  expect(problems).toEqual([]);
});

/* A component's `modifiers` and `intents` name classes the registry defines
   once, package-wide; the browser suite measures which of them apply. A name
   here that the registry does not define would be a class nothing ships, and a
   state in `boxStates` is left off every list because it applies to all. */
test("every listed modifier and intent is one the registry defines", () => {
  /* An alias is a class the registry ships as surely as the name it stands
     for, so a component may list either. */
  const withAliases = (group: Record<string, unknown>) =>
    Object.entries(group).flatMap(([name, entry]) => [name, ...((entry as { aliases?: string[] }).aliases ?? [])]);
  const modifiers = new Set(
    Object.values(registry.modifiers).flatMap((group) =>
      Array.isArray(group) ? (group as string[]) : withAliases(group as Record<string, unknown>),
    ),
  );
  const intents = new Set(withAliases(registry.intents as Record<string, unknown>));
  const states = new Set(registry.boxStates ?? []);
  const entries = [
    ...registry.components,
    ...(registry.compositionHelpers ?? []).filter((helper) => helper.extends === undefined),
  ];
  const problems = entries.flatMap((entry) => [
    ...(entry.modifiers ?? [])
      .filter((name) => !modifiers.has(name) || states.has(name))
      .map((name) => `${entry.class}: modifier ${name}`),
    ...(entry.intents ?? []).filter((name) => !intents.has(name)).map((name) => `${entry.class}: intent ${name}`),
  ]);

  expect([...states].filter((name) => !modifiers.has(name))).toEqual([]);
  expect(problems).toEqual([]);
});

test("every composition helper that extends another names a listed one", () => {
  const listed = new Set(
    (registry.compositionHelpers ?? []).filter((h) => h.extends === undefined).map((h) => h.class),
  );

  expect(
    (registry.compositionHelpers ?? [])
      .filter((helper) => helper.extends !== undefined && !listed.has(helper.extends))
      .map((helper) => helper.class),
  ).toEqual([]);
});
