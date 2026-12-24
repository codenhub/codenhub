import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { splitWords } from "@codenhub/file-scanner";
import { describe, expect, it } from "vitest";

import { styles } from "../../src/frisket";
import { findClasses, readOwnClasses } from "../../src/trim/index";

const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
const { droppable } = await readOwnClasses();
const preset = styles();
const utilities = new Set(preset.rules!.flatMap((rule) => ("name" in rule ? [rule.name] : [])));
// The scanner asks whether a word names a component or a utility, possibly under a variant.
const known = {
  has(word: string) {
    if (droppable.has(word)) {
      return true;
    }
    const parts = word.split(":");
    const name = parts.pop()!;
    return utilities.has(name) && parts.every((variant) => Object.hasOwn(preset.variants!, variant));
  },
};
const found = (content: string) => new Set(findClasses(content, known));

// The scan before 0.12.0, whose words held no dot or slash.
function* findBefore(content: string): Generator<string, void, undefined> {
  for (const word of splitWords(content, String.raw`\w:-`)) {
    if (known.has(word)) {
      yield word;
    } else if (word.includes(":")) {
      yield* word.split(":").filter((part) => known.has(part));
    }
  }
}

describe("findClasses", () => {
  it.each([
    ["a class attribute", `<div class="px-1.5 gap-0.5">`, ["px-1.5", "gap-0.5"]],
    ["a variant", `<div class="md:mt-2.5 hover:p-3.5">`, ["md:mt-2.5", "hover:p-3.5"]],
    ["a class directive", `<div class:px-1.5={isTight}>`, ["px-1.5"]],
    ["a comment that ends a sentence with one", "// keeps px-1.5. and w-1/2/", ["px-1.5", "w-1/2"]],
    ["a fraction", `<div class="w-1/2 md:max-w-3/4 inset-x-1/3">`, ["w-1/2", "md:max-w-3/4", "inset-x-1/3"]],
  ])("finds a utility with a dot or a slash in %s", (_where, content, names) => {
    expect([...found(content)].sort()).toEqual([...names].sort());
  });

  it("finds a half step or a fraction and not the whole step it starts with", () => {
    expect(found(`<div class="px-1.5">`).has("px-1")).toBe(false);
    expect(found(`<div class="w-1/2">`).has("w-1")).toBe(false);
  });

  it.each([
    ["a CSS module's property", "styles.btn", "btn"],
    ["the end of a sentence", "Give it btn.", "btn"],
    ["a path", "components/btn/primary", "primary"],
    ["a decimal it does not write", "mt-4.5", "mt-4"],
  ])("finds a class next to a dot or a slash in %s, as before 0.12.0", (_where, content, name) => {
    expect(found(content).has(name)).toBe(true);
  });

  /* The package's classes hold no dot or slash, so widening the words changes
     none of them that a file names: only a utility with a dot is new, and a
     whole step written before its half, `px-1` in `px-1.5`, is no longer read. */
  it("finds the package's classes in its own docs as before 0.12.0", async () => {
    const files = (await readdir(path.join(packageRoot, "docs"), { recursive: true })).filter((name) =>
      name.endsWith(".md"),
    );
    const contents = await Promise.all(files.map((name) => readFile(path.join(packageRoot, "docs", name), "utf8")));

    for (const content of contents) {
      expect([...found(content)].filter((name) => droppable.has(name)).sort()).toEqual(
        [...new Set(findBefore(content))].filter((name) => droppable.has(name)).sort(),
      );
    }
  });
});
