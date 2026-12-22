import { type Node, parse } from "frisket/preset";

import { type ClassTable, CLASSES_TABLE, withVariants } from "./own";

export { CLASSES_TABLE } from "./own";
/* What the package's `frisket` preset reads: its compiled stylesheets and the
   tables its build writes. */
import { readPackageFile } from "./package";

export { findClasses } from "frisket/preset";
export { isPackageCopy } from "./classes";
export { findPackageRoot, readAestheticNames, readPackageFileSync, readShippedSizes, resolveExport } from "./package";
export { readUtilities, UTILITIES_TABLE } from "./utilities";
export type { UtilitiesTable } from "./utilities";

// The complete stylesheet: what the preset ships with no entry, and what `frisket` writes the utilities into.
export const COMPLETE = "dist/index.css";

export interface OwnClasses {
  // The class names a trim may drop.
  readonly droppable: ReadonlySet<string>;
  readonly table: ClassTable;
}

export async function readOwnClasses(): Promise<OwnClasses> {
  return ownClassesOf(await readPackageFile(CLASSES_TABLE));
}

// The classes in `text`, the contents of `dist/classes.json`.
export function ownClassesOf(text: string): OwnClasses {
  const table = JSON.parse(text) as ClassTable;

  return { droppable: new Set(table.classes), table };
}

/* A stylesheet a trim reads, relative to the package root: a complete one of
   the package's with the variants of its classes put in, or an aesthetic as
   it ships. */
export async function readSource(source: string, { table }: OwnClasses): Promise<Node[]> {
  const tree = parse(await readPackageFile(source));

  return Object.hasOwn(table.at, source) ? withVariants(tree, source, table) : tree;
}
