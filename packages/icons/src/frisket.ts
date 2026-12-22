/**
 * The `frisket` preset of `@codenhub/icons`: the rules of the icon classes a
 * project names, for `frisket/vite`, `frisket/postcss`, and `frisket build`.
 *
 * @packageDocumentation
 */
import { VARIANTS } from "@codenhub/style-system";
import type { Preset } from "frisket";

import { renderAttributionBanner, renderSuppressedAttributionWarning } from "./catalog/attribution.js";
import { IconRegistry } from "./core/registry.js";
import type { IconFamilyData } from "./core/types.js";
import { generateUsedIconSetCss } from "./generator/css-generator.js";

/** Options for {@link icons}. */
export interface IconsOptions {
  /**
   * Icon families to make resolvable, such as the default export of
   * `@codenhub/icons/data/lucide`. No family is included by default.
   */
  families?: readonly IconFamilyData[];
  /** Family prefix that unprefixed icon names resolve against. */
  defaultPrefix?: string;
  /** Prefix for icon class names, as in `"ic"` for `.ic-close`. Defaults to `"ic"`. */
  prefix?: string;
  /** Stroke width applied to icons of stroke-based families. */
  strokeWidth?: number | string;
  /** Whether to write the base icon rules (`.ic`). Defaults to `true`. */
  injectBase?: boolean;
  /**
   * How license notices reach the output. `"auto"` prepends a preserved CSS
   * comment; `"off"` writes none and warns when a used family still requires
   * one. Defaults to `"auto"`.
   */
  attribution?: "auto" | "off";
}

const PACKAGE = "@codenhub/icons";

// An icon's name, as `heart` in `ic-heart`, and a stroke width, as `1.5` in `ic-heart/1.5`.
const NAME = /^[a-zA-Z0-9_-]+$/;
const STROKE_WIDTH = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * The preset of `@codenhub/icons`. It claims every word shaped like an icon
 * class, as `ic-heart`, `md:ic-lg`, `md:hover:ic-lg`, or `ic-heart/1.5`,
 * under the variants frisket reads, and writes the base
 * rules and the rules of the classes found into a stylesheet of its own
 * beside the `@codenhub/icons` import. Of the size, motion, and hover classes
 * of the base rules, it writes only those found.
 */
export function icons(options: IconsOptions = {}): Preset {
  const prefix = options.prefix ?? "ic";
  const injectBase = options.injectBase ?? true;
  const attribution = options.attribution ?? "auto";
  const registry = new IconRegistry({ defaultPrefix: options.defaultPrefix });

  for (const family of options.families ?? []) {
    registry.registerFamily(family);
  }

  // frisket reads a leading `-` as a negative class, so a prefix such as `-ic` is its root `ic`, signed.
  const isSigned = prefix.startsWith("-");

  return {
    name: PACKAGE,
    delivery: { module: "virtual:icons.css", after: PACKAGE },
    variants: VARIANTS,
    /* The rule only claims a class, with `""`: `css` writes the icons found,
       under their variants, stacked ones as frisket nests them. */
    rules: [
      {
        root: isSigned ? prefix.slice(1) : prefix,
        negative: isSigned,
        modifier: true,
        write: (value, { modifier, negative }) =>
          negative === isSigned &&
          value?.kind === "named" &&
          NAME.test(value.text) &&
          (modifier === undefined || (modifier.kind === "named" && STROKE_WIDTH.test(modifier.text)))
            ? ""
            : undefined,
      },
    ],
    css(found) {
      if (found.size === 0 && !injectBase) {
        return "";
      }

      const { css, families } = generateUsedIconSetCss(found, registry, {
        injectBase,
        prefix,
        strokeWidth: options.strokeWidth,
      });

      if (!css) {
        return "";
      }
      if (attribution === "off") {
        const warning = renderSuppressedAttributionWarning(families);

        if (warning) {
          console.warn(`[${PACKAGE}] ${warning}`);
        }

        return css;
      }

      const banner = renderAttributionBanner(families);

      return banner === undefined ? css : `${banner}\n${css}`;
    },
  };
}

export default icons;
