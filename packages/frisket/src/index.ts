/**
 * `build()` and `defineConfig()` for a build run from code, and what a source
 * needs to write a package's CSS for `frisket`: the `Source` and `Config`
 * types, `css()` for a plain stylesheet, finding classes in text, the
 * stylesheet tree and the tree-shaker, and writing a class under a variant.
 *
 * @packageDocumentation
 */
export { findClasses } from "./classes.ts";
export { build } from "./command.ts";
export type { BuildFile, BuildOptions, BuildResult } from "./command.ts";
export type { DroppedSelector, Report } from "./report.ts";
export { css, defineConfig } from "./source.ts";
export type { Config, CssOptions, Delivery, Source } from "./source.ts";
export { canMatch, classesOf, classSelector, format, parse, purge, serialize, splitTop } from "./tree.ts";
export type { ClassSet, Node } from "./tree.ts";
export { insertByKey, writeCandidate, writeRule } from "./write.ts";
export type { KeyedRule } from "./write.ts";
