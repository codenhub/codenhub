import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { canNeverMatch, dropNeverMatching } from "./tailwind";

/* A utility's body carries rules for the classes that compose it, such as the
   neutral reset `:where(&:not(.btn,.primary,…))`, which on the class itself
   requires `.btn` and excludes it. The compiled stylesheets leave such
   selectors out (`scripts/lib/never-match.mjs`); `adapter.test.ts` holds that
   nothing else changes, and `compose.test.ts` that the composing classes keep
   them. */

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));

describe("canNeverMatch", () => {
  it.each([
    ".btn:not(.btn,.primary)",
    ":where(.btn:not(.btn,.primary,.secondary))",
    ".card .title:not(.title)",
    ".a:not( .a )::before",
    ":is(.a:not(.a),.b:not(.b))",
    "[open]:not([open])",
    "a:not(a)",
    ".md\\:btn:not(.md\\:btn)",
  ])("finds %s dead", (selector) => {
    expect(canNeverMatch(selector)).toBe(true);
  });

  it.each([
    // A class that composes `btn` is not `.btn`.
    ":where(.btn-save:not(.btn,.primary))",
    ":where(.btn:not(.icon))",
    ".md\\:btn:not(.btn)",
    // The exclusion of a descendant, or of the class only inside another selector, is left alone.
    ".a:not(.a .b)",
    ".a:not(:is(.a))",
    ".a .b:not(.a)",
    ":is(.a:not(.a),.b)",
    ":where()",
    // One escaped class, `x:not(.x)`.
    ".x\\:not\\(\\.x\\)",
    "[data-state='a)']:not(.b)",
  ])("keeps %s", (selector) => {
    expect(canNeverMatch(selector)).toBe(false);
  });
});

describe("dropNeverMatching", () => {
  it("drops a dead selector from a list and keeps the others", () => {
    expect(dropNeverMatching(".a:not(.a),.b{color:red}")).toBe(".b{color:red}");
  });

  it("drops a rule whose every selector is dead, with the at-rules it empties", () => {
    expect(dropNeverMatching("@layer x{@media (hover:hover){:where(.a:not(.a)){color:red}}}.b{color:blue}")).toBe(
      ".b{color:blue}",
    );
    expect(dropNeverMatching("@layer x{:where(.a:not(.a)){color:red}.c{color:red}}")).toBe("@layer x{.c{color:red}}");
  });

  it("returns a stylesheet with nothing dead as it was", () => {
    const css = "@keyframes k{0%{opacity:0}to{opacity:1}}.a:not(.b){color:red}";

    expect(dropNeverMatching(css)).toBe(css);
  });
});

describe("the compiled stylesheets", async () => {
  const files = (await readdir(path.join(packageRoot, "dist"), { recursive: true }))
    .map((file) => `dist/${file.replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".css"));

  it.each(files)("%s holds no selector that can never match", async (file) => {
    const css = await readFile(path.join(packageRoot, file), "utf8");

    expect(dropNeverMatching(css)).toBe(css);
  });

  it("keep the resets a class carries for itself", async () => {
    const css = await readFile(path.join(packageRoot, "dist/index.css"), "utf8");

    expect(css).not.toContain(":where(.btn:not(.btn,");
    expect(css).not.toContain(":where(.card:not(.surface,.card,");
    expect(css).toContain(":where(.btn:not(.icon))");
  });

  it("leave the resets in the table @compose reads", async () => {
    const table = JSON.parse(await readFile(path.join(packageRoot, "dist/compose.json"), "utf8")) as Record<
      string,
      string
    >;

    expect(table.btn).toContain(":where(&:not(.btn,.primary,");
    expect(table.card).toContain(":where(&:not(.surface,.card,");
  });
});
