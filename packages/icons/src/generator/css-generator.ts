import { LAYERS, VARIANTS } from "@codenhub/style-system";
import { classSelector, format, parse, writeCandidate } from "frisket/preset";

import { carriesNotice, describeFamilyNotice } from "../catalog/attribution.js";
import { isMotionName, parseIconClass, resolveIconClassName, splitIconCandidate } from "../core/class-names.js";
import { IconRegistry as IconRegistryConstructor } from "../core/registry.js";
import type { IconRegistry } from "../core/registry.js";
import { renderSvg } from "../core/render.js";
import type { IconFamilyData, ResolvedIcon } from "../core/types.js";
import { ICON_MOTIONS, motionRestSelector } from "./motion.js";
import { svgToDataUri } from "./svg-encoder.js";

const DEFAULT_PREFIX = "ic";

/**
 * Options for generating base CSS icon rules.
 */
export interface BaseCssOptions {
  /**
   * Class prefix for base icon styles. Defaults to `"ic"`.
   */
  prefix?: string;
}

/**
 * Options for generating the CSS rule of a single icon.
 */
export interface GenerateIconCssOptions {
  /** Complete static SVG artwork for hover and reduced-motion masks, when available. */
  staticSvg?: string;
  /**
   * Class prefix for base icon styles. Defaults to `"ic"`.
   */
  prefix?: string;

  /**
   * The icon's own color, written as `--<prefix>-brand-color` for the base
   * rules to paint with when `--<prefix>-color` is not set.
   */
  color?: string;

  /**
   * Whether the artwork carries its own colors. A multicolor icon paints its
   * artwork, written as `--<prefix>-brand-paint`, when `--<prefix>-color` is not
   * set, and a one-color silhouette when it is.
   */
  multicolor?: boolean;
}

/**
 * Options for generating CSS rules for a collection of icon class names.
 */
export interface GenerateIconSetCssOptions extends BaseCssOptions {
  /**
   * Whether to include the base rules (`.ic`, the size axis). Defaults to `true`.
   */
  injectBase?: boolean;

  /**
   * Stroke width applied to icons of stroke-based families that carry no stroke
   * modifier of their own. Icons of families drawn as filled paths are
   * unaffected.
   */
  strokeWidth?: number | string;
}

/**
 * Generated icon CSS together with the families it drew from.
 */
export interface IconSetCssResult {
  /**
   * The generated stylesheet.
   */
  css: string;

  /**
   * Families the generated rules resolved icons from, so callers can emit the
   * license notices those families require.
   */
  families: IconFamilyData[];
}

/**
 * Escapes characters in a CSS class name so it can be used in a selector,
 * whatever characters a custom icon name contains.
 *
 * A stroke modifier contributes two characters that need it: `ic-heart/1.5`
 * carries a slash a selector would read as the start of a comment, and a dot it
 * would read as a second class.
 *
 * @param className - Class name to escape.
 * @returns The escaped selector fragment.
 */
export function escapeSelectorClass(className: string): string {
  // Serializes an identifier as CSSOM's `CSS.escape` does; that function is not available outside a browser.
  if (className === "-") {
    return "\\-";
  }
  let escaped = "";
  let index = 0;
  for (const char of className) {
    const code = char.codePointAt(0) ?? 0;
    const isLeadingDigit = /\d/.test(char) && (index === 0 || (index === 1 && className.startsWith("-")));
    if (code === 0) {
      escaped += "�";
    } else if (code < 0x20 || code === 0x7f || isLeadingDigit) {
      escaped += `\\${code.toString(16)} `;
    } else if (code >= 0x80 || /[\w-]/.test(char)) {
      escaped += char;
    } else {
      escaped += `\\${char}`;
    }
    index += 1;
  }
  return escaped;
}

/**
 * Renders the artwork a mask carries.
 *
 * A mask takes only the shape, so an icon's own color is left out of it and
 * travels as `--ic-brand-color` on the rule instead. A multicolor icon's
 * artwork is also the image its rule paints as a background, where `--ic-color`
 * can never be set, so it is rendered without the declarations that let an
 * inlined copy honor it.
 */
function renderMaskSvg(icon: ResolvedIcon, strokeWidth?: number | string): string {
  const shape = { ...icon };
  delete shape.color;
  delete shape.multicolor;
  return renderSvg(shape, { strokeWidth });
}

/**
 * The background a multicolor icon paints: its own artwork, fitted to the
 * element the same way the mask is, so the two line up exactly.
 */
function renderBrandPaint(prefix: string): string {
  return `var(--${prefix}-uri) center / 100% 100% no-repeat`;
}

/**
 * Generates the base rules every icon class builds on.
 *
 * An icon is an element that carries an icon class: an `<i>` (or `.${p}` on any
 * element you own) rendered as a mask, or an inlined `<svg>` sized and coloured
 * from the same custom properties. There is no `::before`, `::after`, or
 * form-control form — an icon beside a label is a real `<i>` inside the control
 * — so the base rules are just those two element forms plus the
 * `${p}-xs`–`${p}-xl` size axis and whole-element motion utilities.
 *
 * The size axis is five one-line rules that each set `--${p}-size` to a rem
 * value. Both forms above already read `var(--${p}-size, 1em)`, so a size class
 * needs no knowledge of the element it lands on and the unclassed default stays
 * `1em`. The classes are always emitted because they cost almost nothing and a
 * scanner cannot know a project is about to use one. `xs`, `sm`, `md`, `lg`, and
 * `xl` are reserved names for this reason — no family may ship an icon or take a
 * prefix by one.
 *
 * An icon paints in `--${p}-color` when one is set on it or an ancestor, else in
 * its own artwork when it is multicolor (which its icon rule sets as
 * `--${p}-brand-paint`), else in its own color when it has one (a brand mark's,
 * set as `--${p}-brand-color`), else in `currentColor`. The `background`
 * shorthand carries all four, because the artwork is an image and the rest are
 * colors.
 *
 * Motion classes `${p}-anim-spin`, `pulse`, `beat`, `bounce`, and `wiggle`
 * move the glyph; `--${p}-anim-duration` sets their speed and
 * `--${p}-anim-iterations` their repeat count, `infinite` by default.
 * `${p}-on-hover` plays glyph motion and animated artwork only while the icon,
 * its parent, or a `${p}-trigger` ancestor is hovered or has visible focus,
 * once per hover by default; at rest, artwork shows `--${p}-static-mask`.
 * Reduced-motion preferences stop glyph motion and show static artwork.
 * Class names, custom properties, and keyframes all follow the class prefix;
 * docs/internal/motion.md records the design.
 *
 * The stylesheet opens with the statements that fix the cascade layer order,
 * then the keyframes, outside any layer, then every rule in the
 * `utilities.icons` layer, so `hidden` or `size-6` from `@codenhub/styles` on
 * the same element wins over the icon's own size and display.
 *
 * @param options - Class prefix.
 * @returns The base stylesheet, including motion keyframes and utilities.
 */
export function generateBaseCss(options?: BaseCssOptions): string {
  const p = options?.prefix ?? DEFAULT_PREFIX;
  return inIconsLayer(baseRules(p), keyframes(p));
}

// The layer every icon rule is written into (docs/specs/css-packages.md, "Cascade layers").
const ICONS_LAYER = "utilities.icons";

const LAYER_ORDER = /* @__PURE__ */ LAYERS.join(",");

/**
 * Rem sizes of the size axis, `ic-xs` to `ic-xl`, which the Tailwind plugin registers too.
 * @internal
 */
export const SIZES: Readonly<Record<string, string>> = {
  xs: "0.75rem",
  sm: "0.875rem",
  md: "1rem",
  lg: "1.25rem",
  xl: "1.5rem",
};

/**
 * A stylesheet of icon rules: the statements that fix the layer order, then
 * `unlayered`, the motion keyframes, then `rules` in the icons layer. A rule
 * outside any layer beats every layered one, so without the layer an icon's
 * base rule would beat `hidden` or `size-6` from `@codenhub/styles` on the
 * same element.
 */
function inIconsLayer(rules: string, unlayered = ""): string {
  const before = unlayered === "" ? "" : `${unlayered}\n\n`;
  /* The four layers, then the sublayers of `utilities`, families first, so the
     order does not depend on which stylesheet or source a page meets first. */
  const statements = `@layer ${LAYER_ORDER};\n@layer utilities.families,${ICONS_LAYER};`;
  return `${statements}\n\n${before}@layer ${ICONS_LAYER} {\n${rules}\n}`;
}

function keyframes(p: string): string {
  return Object.entries(ICON_MOTIONS)
    .map(([name, motion]) => {
      const frames = Object.entries(motion.keyframes).map(([step, properties]) => {
        const declarations = Object.entries(properties)
          .map(([property, value]) => `    ${property}: ${value};`)
          .join("\n");
        return `  ${step} {\n${declarations}\n  }`;
      });
      return `@keyframes ${p}-anim-${name} {\n${frames.join("\n")}\n}`;
    })
    .join("\n\n");
}

function sizeRule(p: string, size: string): string {
  return `.${p}-${size} {\n  --${p}-size: ${SIZES[size]};\n}`;
}

function motionRule(p: string, name: string): string {
  const motion = ICON_MOTIONS[name]!;
  return `.${p}-anim-${name} {\n  animation: ${p}-anim-${name} var(--${p}-anim-duration, ${motion.duration}) ${motion.easing} var(--${p}-anim-iterations, infinite);\n}`;
}

function onHoverRules(p: string): string {
  const rest = motionRestSelector(p);
  return `.${p}-on-hover[class*="${p}-anim-"] {
  animation-iteration-count: var(--${p}-anim-iterations, 1);
}

.${p}-on-hover${rest} {
  animation: none;
}

i.${p}-on-hover${rest},
.${p}.${p}-on-hover${rest} {
  mask-image: var(--${p}-static-mask, var(--${p}-mask));
  -webkit-mask-image: var(--${p}-static-mask, var(--${p}-mask));
}`;
}

/**
 * The base rules, all of them, or with `used`, only the size, motion, and
 * hover rules of the classes in it: the element rules apply to every icon.
 */
function baseRules(p: string, used?: ReadonlySet<string>): string {
  const named = (name: string): boolean => used === undefined || used.has(`${p}-${name}`);
  const sizes = Object.keys(SIZES).filter(named);
  const motions = Object.keys(ICON_MOTIONS).filter((name) => named(`anim-${name}`));
  const optional = [
    ...sizes.map((size) => sizeRule(p, size)),
    ...motions.map((name) => motionRule(p, name)),
    ...(named("on-hover") ? [onHoverRules(p)] : []),
  ];
  const reducedMotion =
    motions.length === 0
      ? ""
      : `\n${motions.map((name) => `  .${p}-anim-${name}`).join(",\n")} {\n    animation: none !important;\n  }`;
  return `i[class^="${p}-"],
i[class*=" ${p}-"],
.${p} {
  display: inline-block;
  width: var(--${p}-size, 1em);
  height: var(--${p}-size, 1em);
  vertical-align: -0.125em;
  background: var(--${p}-color, var(--${p}-brand-paint, var(--${p}-brand-color, currentColor)));
  mask-image: var(--${p}-mask);
  -webkit-mask-image: var(--${p}-mask);
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: 100% 100%;
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: 100% 100%;
}

svg[class^="${p}-"],
svg[class*=" ${p}-"] {
  display: inline-block;
  width: var(--${p}-size, 1em);
  height: var(--${p}-size, 1em);
  vertical-align: -0.125em;
  color: var(--${p}-color, currentColor);
}

${optional.map((rule) => `${rule}\n\n`).join("")}@media (prefers-reduced-motion: reduce) {
  i[class^="${p}-"],
  i[class*=" ${p}-"],
  .${p} {
    mask-image: var(--${p}-static-mask, var(--${p}-mask)) !important;
    -webkit-mask-image: var(--${p}-static-mask, var(--${p}-mask)) !important;
  }${reducedMotion}
}`;
}

/**
 * The plain rules of a class of the base rules that takes a variant, as
 * `md:ic-lg` and `hover:ic-anim-spin` do: a size, a motion class with its own
 * reduced-motion rule, or `ic-on-hover`. The shared element rules, `.ic`, and
 * `ic-trigger`, which sets nothing, take none.
 */
function variantSource(p: string, className: string): string | undefined {
  const name = className.slice(p.length + 1);
  if (!className.startsWith(`${p}-`)) {
    return undefined;
  }
  if (Object.hasOwn(SIZES, name)) {
    return sizeRule(p, name);
  }
  if (name === "on-hover") {
    return onHoverRules(p);
  }
  const motion = /^anim-(.+)$/.exec(name)?.[1];
  if (motion !== undefined && Object.hasOwn(ICON_MOTIONS, motion)) {
    return `${motionRule(p, motion)}\n@media (prefers-reduced-motion: reduce) {\n.${p}-anim-${motion} {\n  animation: none !important;\n}\n}`;
  }
  return undefined;
}

/**
 * Generates the custom property rule that carries one icon's artwork.
 *
 * @param selectors - Selector or selectors the rule applies to.
 * @param svg - Complete SVG markup for the icon.
 * @param options - Class prefix, paint metadata, and optional static artwork
 * for hover and reduced-motion masks.
 * @returns The generated rule.
 */
export function generateIconCss(selectors: string | string[], svg: string, options?: GenerateIconCssOptions): string {
  const selectorList = Array.isArray(selectors) ? selectors.join(",\n") : selectors;
  const prefix = options?.prefix ?? DEFAULT_PREFIX;
  const color = options?.color === undefined ? "" : `\n  --${prefix}-brand-color: ${options.color};`;
  const paint = options?.multicolor ? `\n  --${prefix}-brand-paint: ${renderBrandPaint(prefix)};` : "";
  const staticMask =
    options?.staticSvg === undefined ? "" : `\n  --${prefix}-static-mask: url("${svgToDataUri(options.staticSvg)}");`;
  return `${selectorList} {
  --${prefix}-uri: url("${svgToDataUri(svg)}");
  --${prefix}-mask: var(--${prefix}-uri);${staticMask}${color}${paint}
}`;
}

// What an icon's rule carries beside its artwork: static artwork, its own color, and multicolor paint.
function paintOf(
  icon: ResolvedIcon,
  strokeWidth?: number | string,
): { staticSvg?: string; color?: string; multicolor?: true } {
  return {
    ...(icon.staticBody === undefined
      ? {}
      : { staticSvg: renderMaskSvg({ ...icon, body: icon.staticBody }, strokeWidth) }),
    ...(icon.color === undefined ? {} : { color: icon.color }),
    ...(icon.multicolor ? { multicolor: true as const } : {}),
  };
}

/**
 * Generates the stylesheet for a set of scanned icon classes.
 *
 * Icons sharing identical animated and static artwork are grouped into one rule, so a class and its
 * aliases cost a selector rather than a second copy of the artwork. Classes
 * that resolve to no icon are skipped silently, because a scanner reports every
 * prefixed class it sees, including ones that are not icons.
 *
 * A class carrying a stroke modifier, as in `ic-heart/1.5`, renders at that
 * width. One class is one rule: the width is part of the artwork the rule
 * carries, so only the widths the markup actually asked for are generated.
 * Icons with static artwork include `--<prefix>-static-mask` at the same stroke
 * width and for the same selectors; the base rules select it for reduced motion.
 *
 * A class under a variant, as `md:ic-lg`, `hover:ic-anim-spin`, or
 * `dark:ic-lucide-moon`, gets its rules under that variant, after every plain
 * rule. The variants are `@codenhub/styles`'s fourteen. A class under stacked
 * variants, as `md:hover:ic-lg`, takes up to eight, none twice, nested with
 * the leftmost outermost. It sorts by whichever of its variants comes last in
 * that list, not as written: after every class under that variant alone and
 * before the classes under the next one, as frisket writes a stack.
 *
 * The stylesheet opens with the statements that fix the cascade layer order,
 * keeps the motion keyframes outside any layer, and writes every rule into
 * the `utilities.icons` layer, so a utility such as `hidden` on the same
 * element wins over an icon rule. It is empty when there is nothing to write.
 *
 * @param classes - Scanned class names, stroke modifiers and variants included.
 * @param registry - Registry holding the loaded families.
 * @param options - Class prefix, base rule injection, and default stroke width.
 * @returns The stylesheet and the families it drew from.
 */
export function generateIconSetCss(
  classes: Iterable<string>,
  registry: IconRegistry,
  options?: GenerateIconSetCssOptions,
): IconSetCssResult {
  return iconSetCss(classes, registry, options, false);
}

/**
 * {@link generateIconSetCss}, with only the size, motion, and hover base rules
 * of the classes given, as the `frisket` source writes them. The element rules
 * and every motion keyframe stay, since a project's own stylesheet may name a
 * keyframe.
 * @internal
 */
export function generateUsedIconSetCss(
  classes: Iterable<string>,
  registry: IconRegistry,
  options?: GenerateIconSetCssOptions,
): IconSetCssResult {
  return iconSetCss(classes, registry, options, true);
}

const VARIANT_ORDER = /* @__PURE__ */ Object.keys(VARIANTS);

/**
 * Where a class under `variants` sorts, as frisket sorts a rule-written
 * preset's, after Tailwind CSS v4: by its last variant in `VARIANTS`, then by
 * its other variants as the bits of a number, so a class under one variant
 * comes first, and a stack after every class under its last variant alone and
 * before the next variant's.
 */
function variantKey(variants: readonly string[]): [highest: number, lower: number] {
  const indices = variants.map((variant) => VARIANT_ORDER.indexOf(variant));
  const highest = Math.max(...indices);
  return [highest, indices.reduce((bits, index) => (index === highest ? bits : bits + 2 ** index), 0)];
}

/**
 * The CSS of `candidate`, as `md:hover:ic-xl`, from `source`, the rules of
 * its class written plain, under each of `variants`, the leftmost outermost,
 * as frisket nests a stack: each variant wraps every rule the one before it
 * wrote, inside the at-rules that one opened.
 *
 * frisket's `writeCandidate` takes one variant, and renames the class after
 * it, as `.ic-xl` to `.hover\:ic-xl` for `hover:ic-xl`. Each step below
 * wraps with the next variant from the outside in, under the name of a variant
 * from the inside out, so the class grows to the whole candidate as the
 * wrappers go on: `md:hover:ic-xl` wraps `.ic-xl` in `md`'s CSS as
 * `hover:ic-xl`, then that in `hover`'s as `md:hover:ic-xl`.
 */
function writeUnderVariants(candidate: string, variants: readonly string[], source: string): string {
  const className = candidate.slice(variants.join(":").length + 1);
  return variants.reduce((css, variant, step) => {
    const name = variants.at(-1 - step)!;
    return writeCandidate(`${variants.slice(-1 - step).join(":")}:${className}`, css, {
      [name]: VARIANTS[variant]!,
    });
  }, source);
}

function iconSetCss(
  classes: Iterable<string>,
  registry: IconRegistry,
  options: GenerateIconSetCssOptions | undefined,
  trimBase: boolean,
): IconSetCssResult {
  const prefix = options?.prefix ?? DEFAULT_PREFIX;
  const injectBase = options?.injectBase ?? true;
  const prefixDash = `${prefix}-`;

  // Keyed by artwork and paint together: two brand marks can share a shape.
  const rules = new Map<
    string,
    { svg: string; staticSvg?: string; color?: string; multicolor?: true; selectors: string[] }
  >();
  const usedPrefixes = new Set<string>();

  function addRule(icon: ResolvedIcon, selector: string, strokeWidth?: number | string): void {
    const svg = renderMaskSvg(icon, strokeWidth);
    const paint = paintOf(icon, strokeWidth);
    const key = `${icon.color ?? ""}\n${icon.multicolor ?? ""}\n${svg}\n${paint.staticSvg ?? ""}`;
    const rule = rules.get(key);
    if (rule) {
      rule.selectors.push(selector);
      return;
    }
    rules.set(key, { svg, ...paint, selectors: [selector] });
  }

  // Each candidate under variants, with the plain rules of its class to write under them.
  const underVariants: { candidate: string; variants: readonly string[]; source: string }[] = [];
  // The classes found with no variant, whose base rules a trimmed set keeps.
  const plain = new Set<string>();

  for (const candidate of classes) {
    const [variants, className] = splitIconCandidate(candidate);
    if (!className.startsWith(prefixDash)) {
      continue;
    }
    if (variants.length === 0) {
      plain.add(className);
    }
    const own = variants.length === 0 ? undefined : variantSource(prefix, className);
    if (own !== undefined) {
      underVariants.push({ candidate, variants, source: own });
      continue;
    }
    const parsed = parseIconClass(className.slice(prefixDash.length));
    const icon = resolveIconClassName(registry, parsed.name);
    if (!icon) {
      continue;
    }
    usedPrefixes.add(icon.prefix);

    const strokeWidth = parsed.strokeWidth ?? options?.strokeWidth;
    if (variants.length === 0) {
      addRule(icon, `.${escapeSelectorClass(className)}`, strokeWidth);
    } else {
      // Written with the generator's own escaping, which is how it finds the class to rename.
      const source = generateIconCss(classSelector(className), renderMaskSvg(icon, strokeWidth), {
        prefix,
        ...paintOf(icon, strokeWidth),
      });
      underVariants.push({ candidate, variants, source });
    }
  }

  const chunks = injectBase ? [baseRules(prefix, trimBase ? plain : undefined)] : [];
  for (const { svg, selectors, ...paint } of rules.values()) {
    chunks.push(generateIconCss(selectors, svg, { prefix, ...paint }));
  }
  // After every plain rule, in the order of the variants, as frisket writes them.
  const sorted = underVariants
    .map((under) => ({ ...under, key: variantKey(under.variants) }))
    .toSorted(
      (first, second) =>
        first.key[0] - second.key[0] || first.key[1] - second.key[1] || first.candidate.localeCompare(second.candidate),
    );
  for (const { candidate, variants, source } of sorted) {
    chunks.push(format(parse(writeUnderVariants(candidate, variants, source))).trimEnd());
  }

  return {
    css: chunks.length === 0 ? "" : inIconsLayer(chunks.join("\n\n"), injectBase ? keyframes(prefix) : ""),
    families: [...usedPrefixes]
      .toSorted((first, second) => first.localeCompare(second))
      .flatMap((usedPrefix) => registry.getFamily(usedPrefix) ?? []),
  };
}

/**
 * Resolves an icon name or raw SVG into a CSS `url()` carrying its artwork.
 *
 * @param iconNameOrSvg - Icon name, class-style name, or complete SVG markup.
 * @param registry - Registry used when a name has to be resolved.
 * @param options - Stroke width for stroke-based families.
 * @returns The `url()` value, or `undefined` when the name resolves to no icon.
 */
export function getIconMaskUrl(
  iconNameOrSvg: string,
  registry?: IconRegistry,
  options?: { strokeWidth?: number | string },
): string | undefined {
  if (iconNameOrSvg.startsWith("<svg")) {
    return `url("${svgToDataUri(iconNameOrSvg)}")`;
  }
  if (!registry) {
    return undefined;
  }

  const icon = resolveIconClassName(registry, iconNameOrSvg);
  if (!icon) {
    return undefined;
  }

  return `url("${svgToDataUri(renderMaskSvg(icon, options?.strokeWidth))}")`;
}

/**
 * Resolves an icon into the custom properties an inline `style` attribute or a
 * CSS-in-JS object needs to render it, its own color or multicolor artwork
 * included when it has one.
 * Includes static artwork as `--<prefix>-static-mask` when the icon provides it,
 * so the base stylesheet can select it for hover and reduced motion.
 *
 * @param iconNameOrSvg - Icon name, class-style name, or complete SVG markup.
 * @param registry - Registry used when a name has to be resolved.
 * @param options - Class prefix and stroke width.
 * @returns The custom properties, or `undefined` when the name resolves to no icon.
 */
export function getIconCssProps(
  iconNameOrSvg: string,
  registry?: IconRegistry,
  options?: { prefix?: string; strokeWidth?: number | string },
): Record<string, string> | undefined {
  const maskUrl = getIconMaskUrl(iconNameOrSvg, registry, options);
  if (!maskUrl) {
    return undefined;
  }

  const prefix = options?.prefix ?? DEFAULT_PREFIX;
  const icon =
    registry && !iconNameOrSvg.startsWith("<svg") ? resolveIconClassName(registry, iconNameOrSvg) : undefined;
  return {
    [`--${prefix}-mask`]: `var(--${prefix}-uri)`,
    [`--${prefix}-uri`]: maskUrl,
    ...(icon?.staticBody === undefined
      ? {}
      : {
          [`--${prefix}-static-mask`]: `url("${svgToDataUri(renderMaskSvg({ ...icon, body: icon.staticBody }, options?.strokeWidth))}")`,
        }),
    ...(icon?.color === undefined ? {} : { [`--${prefix}-brand-color`]: icon.color }),
    ...(icon?.multicolor ? { [`--${prefix}-brand-paint`]: renderBrandPaint(prefix) } : {}),
  };
}

/**
 * Options for generating the complete stylesheet of one icon family.
 */
export interface GenerateFamilyCssOptions extends BaseCssOptions {
  /**
   * Whether each rule also answers to the unqualified name, so that
   * `ic-lucide-heart` and `ic-heart` share one rule. Defaults to `true`.
   *
   * This is what gives a plugin-free stylesheet a default family: the bare name
   * costs a selector rather than a second copy of the artwork, and the last
   * family a project imports wins it by plain cascade.
   */
  bareNames?: boolean;

  /**
   * Whether to open the stylesheet with the family's license notice as a
   * preserved comment. Defaults to `true`.
   */
  attribution?: boolean;
}

/**
 * Generates the complete stylesheet for one icon family.
 *
 * Every icon is written out, because this is the plugin-free path: nothing is
 * scanning the consumer's markup, so nothing can narrow the family down. A
 * project chooses its cost one family at a time, by choosing which families it
 * imports.
 * Icons with static artwork include `--<prefix>-static-mask` for the same
 * selectors; the base rules select it for hover and reduced motion.
 *
 * Every rule is written into the `utilities.icons` cascade layer, after the
 * statements that fix the layer order, as the base rules are.
 *
 * Stroke width cannot be varied here. It is baked into the artwork each rule
 * carries, and a stylesheet with no build step behind it has no way to know
 * which widths a project wants, so `ic-heart/1.5` needs one of the plugins.
 *
 * @param family - Family to write out.
 * @param options - Class prefix, bare name selectors, and the license notice.
 * @returns The family stylesheet.
 */
export function generateFamilyCss(family: IconFamilyData, options?: GenerateFamilyCssOptions): string {
  const prefix = options?.prefix ?? DEFAULT_PREFIX;
  const bareNames = options?.bareNames ?? true;
  const withAttribution = options?.attribution ?? true;

  const registry = new IconRegistryConstructor();
  registry.registerFamily(family);

  const rules: string[] = [];
  for (const name of [...Object.keys(family.icons), ...Object.keys(family.aliases ?? {})]) {
    const icon = registry.resolve(`${family.prefix}:${name}`);
    if (!icon) {
      continue;
    }
    const selectors = [`.${escapeSelectorClass(`${prefix}-${family.prefix}-${name}`)}`];
    // A bare `ic-on-hover` or `ic-anim-spin` is a motion utility, never an icon.
    if (bareNames && !isMotionName(name)) {
      selectors.push(`.${escapeSelectorClass(`${prefix}-${name}`)}`);
    }
    rules.push(
      generateIconCss(selectors, renderMaskSvg(icon), {
        prefix,
        ...(icon.staticBody === undefined ? {} : { staticSvg: renderMaskSvg({ ...icon, body: icon.staticBody }) }),
        ...(icon.color === undefined ? {} : { color: icon.color }),
        ...(icon.multicolor ? { multicolor: true } : {}),
      }),
    );
  }

  const banner =
    withAttribution && carriesNotice(family)
      ? `/*!\n * Icon artwork in this stylesheet:\n * ${describeFamilyNotice(family)}\n */\n`
      : "";

  return `${banner}${inIconsLayer(rules.join("\n\n"))}\n`;
}
