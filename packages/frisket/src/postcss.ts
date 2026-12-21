/**
 * The PostCSS plugin: replaces the `@import` of a stylesheet or a package's
 * preset with the CSS written for the classes the project's files use. It goes before `postcss-import`.
 *
 * @packageDocumentation
 */
export { frisket, frisket as default } from "./postcss/plugin.ts";
// What `require("frisket/postcss")` returns, as postcss-load-config and Next.js's webpack build call it.
export { frisket as "module.exports" } from "./postcss/plugin.ts";
