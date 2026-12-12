/**
 * What a source needs to write a package's CSS for `frisket`: the `Source`
 * type, finding classes in text, the stylesheet tree and the tree-shaker, and
 * writing a class under a variant. Experimental: it can change in a minor
 * release while the trimmer's own surface, in `frisket`, stays stable.
 *
 * @packageDocumentation
 */
export { findClasses } from "../classes.ts";
export type { Delivery, Source } from "../source.ts";
export { canMatch, classesOf, classSelector, format, parse, purge, serialize, splitTop } from "../tree.ts";
export type { ClassSet, Node } from "../tree.ts";
export { insertByKey, writeCandidate, writeRule } from "../write.ts";
export type { KeyedRule } from "../write.ts";
