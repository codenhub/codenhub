/**
 * The cascade layers and the variants every stylesheet of the CSS packages shares, as
 * docs/specs/css-packages.md settles in "Cascade layers" and "Variants". What a package does with
 * them, such as sorting a class under a variant, is that package's own code.
 *
 * @packageDocumentation
 */

/** Tailwind's four layers, in the order a browser must first meet them. */
export const LAYERS: readonly string[] = Object.freeze(["theme", "base", "components", "utilities"]);

/**
 * The statement that fixes the order of the four layers whichever stylesheet loads first. A source
 * that writes into a sublayer, such as `utilities.icons`, states that sublayer's place itself.
 */
export const LAYER_ORDER = `@layer ${LAYERS.join(",")};`;

/**
 * The variants a class takes, one at a time, in the order Tailwind writes one class under each, and
 * the CSS each wraps a rule in: `$s` is the selector, `$b` the body. Text before `$s` in the same
 * selector, as in `group-hover`, wraps each selector of a list on its own. Each template is Tailwind
 * 4.3.4's, minified by Lightning CSS; `@codenhub/styles` fails its build when the Tailwind it
 * compiles writes another.
 */
export const VARIANTS: Readonly<Record<string, string>> = Object.freeze({
  "group-hover": "@media (hover:hover){:is(:where(.group):hover $s){$b}}",
  "focus-within": "$s:focus-within{$b}",
  hover: "@media (hover:hover){$s:hover{$b}}",
  focus: "$s:focus{$b}",
  "focus-visible": "$s:focus-visible{$b}",
  active: "$s:active{$b}",
  disabled: "$s:disabled{$b}",
  "motion-reduce":
    "$s:where(:root:is([data-motion=reduce],[data-motion=none]),:root:is([data-motion=reduce],[data-motion=none]) *){$b}" +
    "@media (prefers-reduced-motion:reduce){$s:not(:where(:root[data-motion=full],:root[data-motion=full] *)){$b}}",
  sm: "@media (min-width:40rem){$s{$b}}",
  md: "@media (min-width:48rem){$s{$b}}",
  lg: "@media (min-width:64rem){$s{$b}}",
  xl: "@media (min-width:80rem){$s{$b}}",
  "2xl": "@media (min-width:96rem){$s{$b}}",
  dark:
    "$s:where(:root.dark,:root.dark *,.theme-dark,.theme-dark *,[data-theme=dark],[data-theme=dark] *){$b}" +
    "@media (prefers-color-scheme:dark){$s:not(:where(.theme-light,.theme-light *,[data-theme=light],[data-theme=light] *)){$b}}",
});

/**
 * The custom properties the CodenHub packages default to for type, layout, shape, motion, and
 * stacking, each name with its value, in groups. A package that declares one of these names takes
 * its value from here; what it builds on top, such as colour or an aesthetic, is its own.
 */
export const TOKENS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  font: Object.freeze({
    "--font-default": '"Segoe UI", system-ui, sans-serif',
  }),
  layout: Object.freeze({
    "--container-narrow": "48rem",
    "--container-max": "80rem",
    "--container-wide": "90rem",
    "--layout-gutter": "clamp(1rem, 4vw, 2rem)",
    "--layout-section-block": "clamp(4rem, 9vw, 7rem)",
    "--layout-gap": "1rem",
    "--layout-grid-min": "16rem",
  }),
  radius: Object.freeze({
    "--radius-small": "0.25rem",
    "--radius-control": "0.5rem",
    "--radius-surface": "0.875rem",
  }),
  motion: Object.freeze({
    "--motion-duration-fast": "120ms",
    "--motion-duration-normal": "200ms",
    "--motion-duration-slow": "400ms",
    "--motion-ease": "cubic-bezier(0.2, 0, 0, 1)",
  }),
  stacking: Object.freeze({
    "--z-popover": "40",
  }),
});
