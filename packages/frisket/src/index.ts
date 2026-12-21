/**
 * The configuration, `css()` for a plain stylesheet, `build()` for a build run
 * from code, and the `Preset` a package gives. What a preset needs besides is in
 * `frisket/preset`.
 *
 * @packageDocumentation
 */
export { build } from "./command.ts";
export type { BuildFile, BuildOptions, BuildResult } from "./command.ts";
export type { LanguageName, Reader, ReaderResult } from "./readers.ts";
export type { DroppedSelector, Report } from "./report.ts";
export { css, defineConfig } from "./source.ts";
export type { Candidate, DynamicRule, Preset, PresetStylesheet, Rule, StaticRule, Value } from "./core/preset.ts";
export type { Config, CssOptions, Delivery, Stylesheet } from "./source.ts";
export type { Dropped, UnreferencedKind } from "./unreferenced.ts";
