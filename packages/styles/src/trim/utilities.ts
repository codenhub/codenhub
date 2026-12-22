/* The Tailwind utilities the package's preset writes for a project that does
   not run Tailwind (docs/internal/generator.md), read from
   `dist/utilities.json`, which `scripts/build-utilities.mjs` reads from
   Tailwind when the package is built. `frisket` writes, sorts, and places
   them; the table says where. */
import { readPackageFile } from "./package";

export const UTILITIES_TABLE = "dist/utilities.json";

export interface UtilitiesTable {
  tailwind: string;
  // How many classes are ranked: a class under a variant sorts after every one without.
  stride: number;
  utilities: Record<string, [rank: number, body: string]>;
  // For each complete stylesheet, the sort key of each node of its utilities layer, `null` where a utility's place does not matter.
  rules: Record<string, (number | null)[]>;
  // For each complete stylesheet, the theme values the utilities read that it does not declare.
  theme: Record<string, Record<string, string>>;
}

export async function readUtilities(): Promise<UtilitiesTable> {
  return JSON.parse(await readPackageFile(UTILITIES_TABLE)) as UtilitiesTable;
}
