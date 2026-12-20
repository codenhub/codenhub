// What a file's name tells frisket: whether it holds a stylesheet, and whether a path is a glob.

// The languages a stylesheet compiles from, whose compiled CSS frisket reads.
const COMPILED = "scss|sass|less|styl|stylus";
// Every ending a stylesheet has, as Vite reads one as CSS.
const STYLESHEET_ENDINGS = `css|${COMPILED}|pcss|postcss|sss`;

/** A stylesheet's file, in any language Vite reads as CSS. */
export const STYLESHEET = new RegExp(String.raw`\.(?:${STYLESHEET_ENDINGS})$`, "i");

/** A stylesheet written in Sass, Less, or Stylus, which frisket reads only compiled. */
export const PREPROCESSED = new RegExp(String.raw`\.(?:${COMPILED})$`, "i");

/** The CSS compiled from Sass, Less, or Stylus, named after its source, as `app.scss.css`. */
export const COMPILED_NAME = new RegExp(String.raw`\.(?:${COMPILED})\.css$`, "i");

/** A file an import names by its ending alone: CSS, or a stylesheet compiled from Sass, Less, or Stylus. */
export const IMPORTED_STYLESHEET = new RegExp(String.raw`\.(?:css|${COMPILED})$`, "i");

/* Vite's test for a module it processes as CSS, which matches a Vue or Svelte
   style block by its `lang.css` query too. Vite's test minds case, so this does. */
export const CSS_REQUEST = new RegExp(String.raw`\.(?:${STYLESHEET_ENDINGS})(?:$|\?)`);

/** `(` starts every extglob, as `@codenhub/file-scanner` reads them. */
export const GLOB_CHARACTERS = /[*?[\]{}(]/;
