import { readFile } from "node:fs/promises";
import path from "node:path";

import { classesOf, type Node, parse, purge, serialize } from "@codenhub/css-generator";
import { describe, expect, it } from "vitest";

import { COMPLETE, readOwnClasses, readSource } from "../../src/trim/index";

const packageRoot = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFile(path.resolve(packageRoot, file), "utf8");
const own = await readOwnClasses();
// The complete stylesheets a trim reads, with the variants of their classes put in.
const SOURCES = ["dist/index.css", "dist/components.css", "dist/native.css"];

describe("the stylesheets the command reads", () => {
  it.each([
    ...SOURCES,
    "dist/aesthetics/neobrutalism.css",
    "dist/aesthetics/glass.css",
    "dist/aesthetics/pixel.css",
    "dist/aesthetics/chunky-tile.css",
    "dist/aesthetics/cyber.css",
    "dist/aesthetics/sketch.css",
  ])("%s parses and writes back to the same bytes", async (file) => {
    const css = await read(file);

    expect(serialize(parse(css))).toBe(css);
  });

  it("writes the variants of dist/classes.json back to the same bytes", () => {
    expect(serialize(parse(own.table.families))).toBe(own.table.families);
    expect(serialize(parse(own.table.rules))).toBe(own.table.rules);
  });

  it.each(SOURCES)("%s with its variants parses no at-rule as a style rule", async (file) => {
    const nodes = (tree: readonly Node[]): Node[] =>
      tree.flatMap((node) => (node.kind === "group" ? nodes(node.children) : [node]));
    const misread = nodes(await readSource(file, own)).filter(
      (node) => node.kind === "block" && node.isRule && node.prelude.includes("@"),
    );

    expect(misread.map((node) => (node.kind === "block" ? node.prelude.slice(-40) : ""))).toEqual([]);
  });

  it.each(SOURCES)("%s with its variants, purged to its own classes, is itself", async (file) => {
    const compiled = await read(file);

    expect(serialize(purge(await readSource(file, own), classesOf(parse(compiled))))).toBe(compiled);
  });

  it("every class the command may drop is in the source, and every other class is one a page gets at run time", async () => {
    const { droppable } = own;
    const inSource = classesOf(await readSource(COMPLETE, own));

    expect([...droppable].filter((name) => !inSource.has(name))).toEqual([]);
    expect([...inSource].filter((name) => !droppable.has(name)).sort()).toEqual([
      "dark",
      "disabled",
      "theme-dark",
      "theme-light",
    ]);
  });

  it("offers each variant on the axis classes", async () => {
    const droppable = own.table.classes;

    for (const variant of ["sm", "md", "lg", "xl", "2xl", "hover", "focus", "focus-visible", "active", "dark"]) {
      expect(droppable).toEqual(expect.arrayContaining([`${variant}:primary`, `${variant}:soft`, `${variant}:lg`]));
    }
  });
});
