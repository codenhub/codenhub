/**
 * The comment a complete compiled stylesheet starts with, after Tailwind's
 * banner: `dist/index.css`, `components.css`, and `native.css`, and so every
 * stylesheet the package's `frisket` source writes from them. It names the
 * package and its licence, and the source reads it, as `WRITTEN_HEAD` in
 * `src/trim/classes.ts`, to skip a copy of one of these files in the content a
 * project's build reads; `frisket build` reads it to replace an output
 * `chs build` wrote. Each of them names every class it holds. From 0.9.0 to
 * 0.11.0 it went on to carry the Lucide and Feather licences of the checkbox
 * marks, which the package now draws itself; an output written then starts
 * with the same words. The theme, the palette, and the aesthetics hold some of
 * the classes and carry no head; the source tells a copy of one by its bytes.
 */

export const HEAD = "/*! @codenhub/styles | Apache-2.0 */";

/** Returns `code` with the head after its leading banner comment. */
export function withHead(code) {
  // Tailwind's own banner stays first; the head goes on the line after it.
  const end = code.startsWith("/*!") ? code.indexOf("*/") + 2 : 0;

  return end ? `${code.slice(0, end)}\n${HEAD}${code.slice(end)}` : `${HEAD}\n${code}`;
}
