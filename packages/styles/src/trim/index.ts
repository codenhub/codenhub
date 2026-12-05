import { type ClassSet, type Node, parse } from "frisket";

import type { Utilities } from "./generate";
import { type ClassTable, CLASSES_TABLE, withVariants } from "./own";

export { CLASSES_TABLE } from "./own";
/* What `chs build` and the Vite plugin share, so for the same classes both
   write the same bytes. */
import { readPackageFile } from "./package";

export { findClasses, format, parse, purge, serialize } from "frisket";
export type { ClassSet, Node } from "frisket";
export { HEAD_BYTES, isPackageCopy, WRITTEN_HEAD } from "./classes";
export {
  findPackageRoot,
  readAestheticNames,
  readManifest,
  readPackageFile,
  readPackageFileSync,
  readShippedSizes,
  resolveExport,
} from "./package";
export { generate, readUtilities, UTILITIES_TABLE, utilitiesOf } from "./generate";
export type { Utilities } from "./generate";
export { createTemporary, replaceFile, systemReason } from "./write";

// The package's `engines` floor, checked at run time because an older Node.js installs the package without complaint.
export const MIN_NODE_MAJOR = 24;
// The complete stylesheet: what `chs build` trims and writes the utilities into.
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

/* The words worth keeping from a project's files: the classes the purge may
   drop, and the utilities the generator writes. */
export function knownClasses(droppable: ReadonlySet<string>, utilities: Utilities): Set<string> {
  return new Set([...droppable, ...utilities.names]);
}

// A class the purge may not drop is one no template has to name, such as `.theme-dark`, so it always counts as used.
export function usedClasses(found: ReadonlySet<string>, droppable: ReadonlySet<string>): ClassSet {
  return { has: (name: string) => found.has(name) || !droppable.has(name) };
}
