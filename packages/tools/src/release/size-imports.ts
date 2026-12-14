import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { isImportList, listMeasuredEntrypoints } from "./size-report.ts";

export type SizeImports = Map<string, Map<string, string[]>>;
const FILE = "size-imports.json";

function entries(value: unknown): [string, unknown][] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${FILE} must map JavaScript entry points to named import lists.`);
  }
  return Object.entries(value);
}

/** Load the package's shared measurements without executing any benchmark code. */
export async function readSizeImports(
  directory: string,
  manifest: Readonly<Record<string, unknown>>,
): Promise<SizeImports> {
  let contents: string;
  try {
    contents = await readFile(join(directory, FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new Map();
    }
    throw new Error(`Cannot read ${FILE}.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw new Error(`${FILE} is not valid JSON.`);
  }
  const paths = new Set(listMeasuredEntrypoints(manifest).map((entry) => entry.subpath));
  const imports: SizeImports = new Map();
  for (const [path, groups] of entries(parsed)) {
    if (!paths.has(path)) {
      throw new Error(`${FILE} references an unknown JavaScript entry point "${path}".`);
    }
    const lists = new Map<string, string[]>();
    const seen = new Set<string>();
    for (const [name, names] of entries(groups)) {
      if (!name || !isImportList(names)) {
        throw new Error(`${FILE} needs a named list of at least two distinct exports for "${path}".`);
      }
      const key = JSON.stringify(names);
      if (seen.has(key)) {
        throw new Error(`${FILE} repeats an import combination for "${path}".`);
      }
      seen.add(key);
      lists.set(name, names);
    }
    imports.set(path, lists);
  }
  return imports;
}
