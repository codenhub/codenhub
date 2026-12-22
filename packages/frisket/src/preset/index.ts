/**
 * What a preset needs besides its rules, for the stylesheets it ships and the
 * CSS it writes on its own: finding classes in text, the stylesheet tree and
 * the tree-shaker, and writing a class under a variant. The `Preset` type is
 * the root's. Experimental, and still so after 1.0: it can change in any minor
 * release.
 *
 * @packageDocumentation
 */
export { findClasses } from "../classes.ts";
export { canMatch, classesOf, classSelector, format, parse, purge, serialize, splitTop } from "../trim.ts";
export type { ClassSet, Node } from "../trim.ts";
export { writeCandidate } from "../write.ts";
