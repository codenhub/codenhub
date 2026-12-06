/* The layers and the variants every stylesheet of the CSS packages shares
   (docs/specs/css-packages.md, "Cascade layers" and "Variants"). */

/** Tailwind's four layers, in the order a browser must first meet them. */
export const LAYERS: readonly string[] = Object.freeze(["theme", "base", "components", "utilities"]);

/**
 * The statements that fix the layer order whichever stylesheet loads first: the four layers, then
 * the sublayers of `utilities` the two packages write into, `families` before `icons`. Every
 * stylesheet of `@codenhub/icons` states it, as does every one the generator writes for both
 * packages.
 */
export const LAYER_ORDER = `@layer ${LAYERS.join(",")};@layer utilities.families,utilities.icons;`;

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

const ORDER = Object.keys(VARIANTS);

/** Splits a candidate such as `md:flex` into its variant and its class; a plain class has none. */
export function splitVariant(candidate: string): [variant: string | undefined, name: string] {
  const colon = candidate.indexOf(":");

  if (colon === -1) {
    return [undefined, candidate];
  }

  const variant = candidate.slice(0, colon);

  if (!Object.hasOwn(VARIANTS, variant)) {
    throw new RangeError(`${candidate} has a variant that is not one of ${ORDER.join(", ")}.`);
  }

  return [variant, candidate.slice(colon + 1)];
}

/**
 * The sort key of a candidate within its layer, from its class's `rank` among `stride` ranked
 * classes: the rank itself without a variant, and under one, the variant's place in `VARIANTS`,
 * counted from one, times `stride`, plus the rank. So every class under a variant sorts after every
 * class without one, as in Tailwind.
 */
export function sortKey(candidate: string, rank: number, stride: number): number {
  const [variant] = splitVariant(candidate);

  return variant === undefined ? rank : (ORDER.indexOf(variant) + 1) * stride + rank;
}
