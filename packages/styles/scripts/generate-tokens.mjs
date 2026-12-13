/**
 * Writes the tokens this package takes from `@codenhub/style-system` into its
 * own sources, between `/* generated: <region> start *\/` and its `end`
 * marker, so the published CSS carries the values and nothing of the package
 * that holds them. Each region lists the `TOKENS` groups it holds, in order,
 * with a blank line between groups, and every group has exactly one region.
 *
 * Run by `scripts/generate.mjs` before the palette, which reads the compiled
 * theme. `--dry-run` reports drift without writing and exits non-zero.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TOKENS } from "@codenhub/style-system";
import { applyGenerated } from "@codenhub/tools/generators";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

const REGIONS = {
  "src/tokens.css": { font: ["font"] },
  "src/theme.css": { layout: ["layout", "radius"], motion: ["motion", "stacking"] },
};

const placed = Object.values(REGIONS).flatMap((regions) => Object.values(regions).flat());
const unplaced = Object.keys(TOKENS).filter((group) => !placed.includes(group));

if (unplaced.length > 0 || new Set(placed).size !== placed.length) {
  throw new Error(`generate-tokens: every TOKENS group needs exactly one region; unplaced: ${unplaced.join(", ")}`);
}

/** Replaces the lines between a region's markers, indented as its start marker. */
function replaceRegion(source, file, name, groups) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line.trim() === `/* generated: ${name} start */`);
  const end = lines.findIndex((line) => line.trim() === `/* generated: ${name} end */`);

  if (start === -1 || end < start) {
    throw new Error(`generate-tokens: ${file} has no "${name}" region markers.`);
  }

  const indent = lines[start].slice(0, lines[start].indexOf("/*"));
  const body = groups.flatMap((group, index) => [
    ...(index === 0 ? [] : [""]),
    ...Object.entries(TOKENS[group]).map(([token, value]) => `${indent}${token}: ${value};`),
  ]);

  return [...lines.slice(0, start + 1), ...body, ...lines.slice(end)].join("\n");
}

const files = await Promise.all(
  Object.entries(REGIONS).map(async ([file, regions]) => {
    let contents = await readFile(path.join(packageRoot, file), "utf8");

    for (const [name, groups] of Object.entries(regions)) {
      contents = replaceRegion(contents, file, name, groups);
    }

    return { contents, path: file };
  }),
);

const isDryRun = process.argv.includes("--dry-run");
const outcomes = await applyGenerated(files, { dryRun: isDryRun, root: packageRoot });

for (const { file, hasDrift } of outcomes) {
  if (isDryRun) {
    console.log(`${file.path} ${hasDrift ? "is out of date" : "is up to date"}.`);
  } else {
    console.log(`${file.path} ${hasDrift ? "written" : "is already up to date"}.`);
  }
}

if (isDryRun && outcomes.some(({ hasDrift }) => hasDrift)) {
  process.exitCode = 1;
}
