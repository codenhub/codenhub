/* The elements and attributes components, template code, and HTML set from a string render. A project's
   file that renders `<Link>` shows no `<a>`, and one that prints
   `{{ form.as_p }}` no `<input>`, since the markup is a package's or another
   file's, so a project with such files keeps the element and attribute rules
   of its own stylesheets, which are written for what is rendered, and a
   package's stylesheet or source that loses such a rule says so in a notice
   (packages/frisket/docs/internal/design.md#what-a-selector-needs). */

import { HTML_ATTRIBUTES } from "../readers.ts";
import { type ClassSet, type Found, missingFinder, type OnDrop } from "../trim.ts";
import type { Paths } from "./paths.ts";
import { packageOf } from "./place.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";

/** A rule a source lost only for the elements and attributes it needs, which a component may render. */
export interface LostRule {
  /** The selector, with its parents written in, as the report lists it. */
  readonly selector: string;
  /** The elements and attributes it needs that no file shows, as `keep` takes them: `a`, `[aria-current]`. */
  readonly names: readonly string[];
}

// The components a message names, and the selectors and `keep` names it lists, before it counts the rest.
const COMPONENTS_NAMED = 3;
const SELECTORS_NAMED = 3;
const NAMES_LISTED = 8;

/** The components the project renders, as a message names them: `<Image>, <Link>, {{ }}`. */
export function renderedOf(components: readonly string[]): string {
  // Template code and an attribute are marked as they are written, as `{{ }}` and `v-html`, and a component by its name, as `Link` or HEEx's `.input`.
  const shown = components
    .slice(0, COMPONENTS_NAMED)
    .map((component) =>
      /^[A-Za-z.]/.test(component) && !HTML_ATTRIBUTES.has(component) ? `<${component}>` : component,
    );
  const more = components.length - COMPONENTS_NAMED;

  return more > 0 ? `${shown.join(", ")}, and ${more} more` : shown.join(", ");
}

const EVERY: ClassSet = { has: () => true };

/** Whether `source` is the project's own stylesheet: a `css(file)` stylesheet outside every package. */
export function isOwnStylesheet(source: Source, paths: Paths): boolean {
  const sheet = stylesheetOf(source);

  return sheet !== undefined && packageOf(sheet.file, paths) === undefined;
}

/** `found` with every element and attribute in it, as a project's own stylesheet is judged when it renders components. */
export function withRendered(found: Found): Found {
  return { ...found, elements: EVERY, attributes: EVERY };
}

/**
 * An `OnDrop` for the pass that judges a package's elements, ids, and attributes by `found`, which
 * tells `onDrop` each selector as before and adds to `lost` each one it dropped that
 * {@link withRendered} would keep: one whose elements or attributes alone no file shows.
 */
export function noticingLost(found: Found, lost: LostRule[], onDrop: OnDrop | undefined): OnDrop {
  const missingRendered = missingFinder(EVERY, withRendered(found));

  return (selector, missing, resolved) => {
    onDrop?.(selector, missing, resolved);
    // A selector that can never match lacks no name, and no component brings it back.
    if (missing.length > 0 && missingRendered(resolved).length === 0) {
      lost.push({ selector: resolved.text.trim(), names: missing.filter((name) => !name.startsWith("#")) });
    }
  };
}

/** Each rule in `lists` once, in the order first given, for a source written for several imports. */
export function mergeLost(lists: readonly (readonly LostRule[])[]): LostRule[] {
  const merged = new Map<string, LostRule>();

  for (const rule of lists.flat()) {
    if (!merged.has(rule.selector)) {
      merged.set(rule.selector, rule);
    }
  }

  return [...merged.values()];
}

/**
 * The notice for `name`, a package's stylesheet or source, that lost `lost` in a project whose
 * files render `components`, with the `keep` entries that bring the rules back.
 */
export function lostNotice(name: string, lost: readonly LostRule[], components: readonly string[]): string {
  const selectors = lost.slice(0, SELECTORS_NAMED).map(({ selector }) => selector);
  const names = [...new Set(lost.flatMap((rule) => rule.names))];
  const rules = lost.length === 1 ? "1 rule that needs" : `${lost.length} rules that need`;
  const said =
    `${name} lost ${rules} elements or attributes no file shows, as ${selectors.join(", ")}, ` +
    `though the project renders markup frisket does not read, as ${renderedOf(components)}. `;
  const entries = (listed: readonly string[]) => listed.map((each) => JSON.stringify(each)).join(", ");

  if (names.length <= NAMES_LISTED) {
    return `${said}If they render ${names.length === 1 ? "it" : "any of them"}, add ${names.length === 1 ? "it" : "those"} to keep, as ${entries(names)}.`;
  }

  return `${said}If they render some of the ${names.length} names the rules need, add those to keep, as ${entries(names.slice(0, SELECTORS_NAMED))}.`;
}

/** How a notice names `source`: a stylesheet by its file from `cwd`, a package's source by its name. */
export function noticeName(source: Source, cwd: string, paths: Paths): string {
  const file = stylesheetOf(source)?.file;

  return file === undefined ? source.name : paths.relative(cwd, file).replaceAll("\\", "/") || file;
}
