/**
 * Writes `dist/classes.json`, the table the package's `frisket` source writes
 * the package's own classes from (`docs/internal/generator.md`, "The
 * package's own classes, second"):
 *
 * - `classes`: the class names a trim may drop, each axis and modifier class
 *   under each variant `frisket` holds included, such as `md:lg` and
 *   `hover:primary`. Any other class in a stylesheet is one Tailwind always
 *   emits, such as `.theme-dark`, which a script adds at run time and no
 *   template names, so a trim keeps it.
 * - `families` and `rules`: the rules of those variants, as Tailwind writes
 *   them when it compiles `/tw` with every one, at the end of the `families`
 *   layer nested in `utilities` and in the `utilities` layer itself.
 * - `at`: for each complete compiled stylesheet, where in its `utilities`
 *   layer `rules` go.
 *
 * `src/trim/own.ts` puts them into the compiled stylesheet a project imports,
 * which is then trimmed. Tailwind compiles all of it here, at this package's
 * build, so neither needs Tailwind where it runs. It reads `tw/` and the
 * compiled stylesheets, so it runs after `build-styles.mjs` and `build-tw.mjs`,
 * and the build fails when the variants are not where `own.ts` puts them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { VARIANTS } from "@codenhub/style-system";
import { compile, optimize, Polyfills } from "@tailwindcss/node";
import { classesOf, parse, serialize } from "frisket/preset";

import { withVariants } from "../src/trim/own.ts";
import { STYLES_ENTRIES } from "./lib/entries.mjs";
import { dropNeverMatching } from "./lib/never-match.mjs";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const registry = JSON.parse(readFileSync(path.join(packageRoot, "registry.json"), "utf8"));

/* `disabled` stays markup: it is a state the element is in, which the
   documentation tells consumers to write as the attribute or the class. */
const NO_VARIANT = new Set(["disabled"]);

// The stylesheets that start with the package's head: the complete ones a project imports and a trim reads.
const SOURCES = STYLES_ENTRIES.filter(({ head }) => head).map(({ output, tw }) => ({ source: output, tw: tw[0] }));

function createCompiler(tw) {
  return compile(`@import ${JSON.stringify(pathToFileURL(path.join(packageRoot, "tw", tw)).href)};`, {
    base: packageRoot,
    from: path.join(packageRoot, "classes.css"),
    polyfills: Polyfills.None,
    onDependency() {},
  });
}

/* Without the selectors no element can match, which the compiled stylesheets
   leave out and Tailwind keeps (`lib/never-match.mjs`). */
const minified = (css) => parse(dropNeverMatching(optimize(css, { minify: true }).code));
const read = (source) => parse(readFileSync(path.join(packageRoot, source), "utf8"));
const isLayer = (node, name) => node.kind === "group" && node.prelude.trim() === `@layer ${name}`;
const utilitiesOf = (tree) => tree.find((node) => isLayer(node, "utilities"))?.children ?? [];
const fail = (source, reason) => {
  throw new Error(`build-classes: ${source}: ${reason}`);
};

/* A class is one a trim may drop when it is a Tailwind candidate: naming it
   adds CSS to the build. The compiler keeps every candidate it was given, so
   each class is added to the ones before it and the output compared. Read
   this way rather than from the selectors of an empty build, which name
   component classes inside rules Tailwind always emits. */
const probe = await createCompiler("index.css");
const complete = classesOf(read("dist/index.css"));
const base = [];
let size = probe.build([]).length;

for (const name of [...complete].sort()) {
  const next = probe.build([name]).length;

  if (next !== size) {
    base.push(name);
    size = next;
  }
}

const variantClasses = [
  ...Object.keys(registry.intents),
  ...Object.keys(registry.presentation.fill),
  ...Object.keys(registry.presentation.edge),
  ...Object.values(registry.modifiers).flatMap((group) => (Array.isArray(group) ? group : Object.keys(group))),
].filter((name) => base.includes(name) && !NO_VARIANT.has(name));
const variants = Object.keys(VARIANTS).flatMap((variant) => variantClasses.map((name) => `${variant}:${name}`));

/* Each stylesheet's `/tw` entry compiled twice with Tailwind: with the
   classes it defines, and with their variants too. The two differ only in
   their `utilities` layer, by rules added at the end of its nested `families`
   layer and by one run of nodes added inside it. */
const compiled = await Promise.all(
  SOURCES.map(async ({ source, tw }) => {
    const defined = classesOf(read(source));
    const own = base.filter((name) => defined.has(name));
    const compiler = await createCompiler(tw);
    const plain = minified(compiler.build(own));
    const all = minified(
      compiler.build([...own, ...variants.filter((name) => defined.has(name.slice(name.indexOf(":") + 1)))]),
    );

    return { source, plain, all };
  }),
);

const sameNode = (a, b) => (isLayer(a, "families") && isLayer(b, "families")) || serialize([a]) === serialize([b]);

function deltaOf({ source, plain, all }) {
  const outside = (tree) => serialize(tree.filter((node) => !isLayer(node, "utilities")));

  if (outside(plain) !== outside(all)) {
    fail(source, "a variant adds CSS outside the utilities layer, which src/trim/own.ts does not write");
  }

  const before = utilitiesOf(plain);
  const after = utilitiesOf(all);
  const added = after.length - before.length;
  let at = 0;

  while (at < before.length && sameNode(before[at], after[at])) {
    at += 1;
  }
  if (!before.slice(at).every((node, index) => sameNode(node, after[at + added + index]))) {
    fail(source, "the variants are not one run of nodes in the utilities layer");
  }

  const families = [before, after].map((nodes) => nodes.find((node) => isLayer(node, "families"))?.children ?? []);

  if (!families[0].every((node, index) => serialize([node]) === serialize([families[1][index]]))) {
    fail(source, "the variants are not at the end of the families layer");
  }

  return { at, families: families[1].slice(families[0].length), rules: after.slice(at, at + added) };
}

const index = deltaOf(compiled[0]);
const table = {
  classes: [...base, ...variants].sort(),
  families: serialize(index.families),
  rules: serialize(index.rules),
  at: Object.fromEntries(compiled.map((entry) => [entry.source, deltaOf(entry).at])),
};

/* The compiled stylesheet with the variants put in is what Tailwind writes
   with them, so trimming it is trimming the stylesheet Tailwind would write.
   `/components` takes the variants of its own classes only, and so does this. */
for (const { source, all } of compiled) {
  if (serialize(utilitiesOf(withVariants(read(source), source, table))) !== serialize(utilitiesOf(all))) {
    fail(source, "with the variants put in, its utilities layer is not the one Tailwind compiles from /tw");
  }
}

writeFileSync(path.join(packageRoot, "dist/classes.json"), `${JSON.stringify(table)}\n`);
