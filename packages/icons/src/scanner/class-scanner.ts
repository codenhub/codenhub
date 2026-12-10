import { VARIANTS } from "@codenhub/style-system";

/**
 * Options for scanning content for icon class names.
 */
export interface ScanIconClassesOptions {
  /**
   * The prefix used for icon class names. Defaults to `"ic"`.
   */
  prefix?: string;
}

const regexCache = new Map<string, RegExp>();

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The longest first, so `focus-visible:` is not read as `focus` followed by text.
const VARIANT_PATTERN = Object.keys(VARIANTS)
  .toSorted((first, second) => second.length - first.length)
  .map(escapeRegExp)
  .join("|");

function getPatternForPrefix(prefix: string): RegExp {
  let pattern = regexCache.get(prefix);
  if (!pattern) {
    // The stroke modifier is part of the class, not a class beside it, so it is
    // matched here rather than left for a second pass: `ic-heart/1.5` is one
    // token addressing one icon at one width. A variant is part of it too, as
    // in `md:ic-lg`, when nothing a class holds comes before it: in
    // `peer-hover:ic-x` or `md:hover:ic-x`, which take no variant, the class
    // is read without one, as before variants were read.
    pattern = new RegExp(
      `(?:(?<![\\w:-])(?:${VARIANT_PATTERN}):)?\\b${escapeRegExp(prefix)}-[a-zA-Z0-9_-]+(?:/[0-9]+(?:\\.[0-9]+)?)?`,
      "g",
    );
    regexCache.set(prefix, pattern);
  }
  return pattern;
}

/**
 * Scans a file or code content string and extracts all class names matching the icon prefix format (e.g. `ic-*`),
 * each with the variant written in front of it, such as `md:ic-lg`, when it has one.
 *
 * Internal: the Vite plugin uses it to find the icon classes inline SVG leaves
 * unrendered, and `frisket` reads files for the other routes.
 *
 * @param content - Source code or markup string to scan.
 * @param options - Options specifying the icon class prefix.
 * @returns Set containing unique extracted icon class names.
 */
export function scanIconClasses(content: string, options?: ScanIconClassesOptions): Set<string> {
  const prefix = options?.prefix ?? "ic";
  const pattern = getPatternForPrefix(prefix);
  const matches = content.match(pattern);

  if (!matches) {
    return new Set<string>();
  }

  return new Set<string>(matches);
}
