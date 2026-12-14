/**
 * The configuration, `css()` for a plain stylesheet, and `build()` for a
 * build run from code. What a source needs to write a package's CSS is in
 * `frisket/source`.
 *
 * @packageDocumentation
 */
export { build } from "./command.ts";
export type { BuildFile, BuildOptions, BuildResult } from "./command.ts";
export type { LanguageName, Reader, ReaderResult } from "./readers.ts";
export type { DroppedSelector, Report } from "./report.ts";
export { css, defineConfig } from "./source.ts";
export type { Config, CssOptions, Delivery, Source } from "./source.ts";
export type { Dropped, UnreferencedKind } from "./unreferenced.ts";
