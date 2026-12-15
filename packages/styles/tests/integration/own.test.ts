import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { classesOf, type Node, parse, serialize } from "frisket/source";
import { describe, expect, it } from "vitest";

import { COMPLETE, readOwnClasses, readSource } from "../../src/trim/index";
import { withVariants } from "../../src/trim/own";
import { dropNeverMatching, pinned, POLYFILLS_NONE } from "./tailwind";

/* The `frisket` source trims a compiled stylesheet with the variants of
   its classes put in from `dist/classes.json`
   (docs/internal/generator.md, "The package's own classes, second"). Until
   0.12.0 the trim read `dist/purge/index.css`, which was `dist/index.css`
   outside its utilities layer and, inside it, the layer Tailwind compiles from
   `/tw` with every class a trim may drop. These tests hold each stylesheet to
   the same, so for the same classes the trim writes the bytes it wrote. Both
   are what the release the package is built with writes, so the tests compile
   with that release, not with the consumer's (`./tailwind.ts`), and drop
   from Tailwind's output the selectors no element can match, as the build
   drops them from the compiled stylesheets. */

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
const own = await readOwnClasses();
const read = (file: string) => readFile(path.join(packageRoot, file), "utf8");
const isUtilities = (node: Node) => node.kind === "group" && node.prelude.trim() === "@layer utilities";
const utilitiesOf = (tree: readonly Node[]) => serialize(tree.filter(isUtilities));
const outsideUtilities = (tree: readonly Node[]) => serialize(tree.filter((node) => !isUtilities(node)));

async function compileTw(entry: string, candidates: string[]): Promise<Node[]> {
  const source = `@import ${JSON.stringify(pathToFileURL(path.join(packageRoot, "tw", entry)).href)};`;
  const compiler = await pinned.compile(source, {
    base: packageRoot,
    from: path.join(packageRoot, "own.css"),
    polyfills: POLYFILLS_NONE,
    onDependency() {},
  });

  return parse(dropNeverMatching(pinned.optimize(compiler.build(candidates), { minify: true }).code));
}

describe.each([
  ["dist/index.css", "index.css"],
  ["dist/components.css", "components/index.css"],
  ["dist/native.css", "native.css"],
])("%s with its variants", (source, entry) => {
  it("is the compiled stylesheet outside its utilities layer", async () => {
    expect(outsideUtilities(await readSource(source, own))).toBe(outsideUtilities(parse(await read(source))));
  });

  it(`has the utilities layer Tailwind compiles from tw/${entry} with every class it may drop`, async () => {
    const defined = classesOf(parse(await read(source)));
    const candidates = own.table.classes.filter((name) => defined.has(name.slice(name.indexOf(":") + 1)));

    expect(utilitiesOf(await readSource(source, own))).toBe(utilitiesOf(await compileTw(entry, candidates)));
  });
});

describe("withVariants", () => {
  it("leaves out the variants of a class the stylesheet does not define", async () => {
    // `/components` leaves out the layout modifiers, `between` among them.
    expect(classesOf(await readSource(COMPLETE, own)).has("md:between")).toBe(true);
    expect(classesOf(await readSource("dist/components.css", own)).has("md:between")).toBe(false);
    expect(classesOf(await readSource("dist/components.css", own)).has("md:primary")).toBe(true);
  });

  it("fails on a stylesheet it has no place for", async () => {
    expect(() => withVariants(parse(".btn{color:red}"), "dist/theme.css", own.table)).toThrow(
      "dist/classes.json has no variants for dist/theme.css; reinstall @codenhub/styles.",
    );
  });

  it("leaves the tree it is given as it was", async () => {
    const tree = parse(await read(COMPLETE));
    const before = serialize(tree);

    withVariants(tree, COMPLETE, own.table);

    expect(serialize(tree)).toBe(before);
  });
});
