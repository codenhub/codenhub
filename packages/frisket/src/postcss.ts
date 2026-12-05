/**
 * The PostCSS plugin: replaces a source's `@import` with the CSS it writes for
 * the classes the project's files use. It goes before `postcss-import`.
 *
 * @packageDocumentation
 */
export { frisket, frisket as default } from "./postcss/plugin.ts";
