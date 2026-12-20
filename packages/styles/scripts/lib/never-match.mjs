/**
 * Drops the selectors no element can match from a compiled stylesheet.
 *
 * A utility's body carries rules written for the element it is composed into,
 * such as the neutral reset `:where(&:not(.btn, .primary, …))` that `@apply
 * btn` and `@compose btn` copy under a consumer's `.btn-save`
 * (docs/internal/model-registry.md#what-apply-carries). On the class itself
 * `&` is `.btn`, so the rule requires a class and excludes it, and no element
 * matches it: `:where(.btn:not(.btn,.primary,…))`. The source keeps those
 * rules for the classes that compose them; the stylesheet a page loads
 * carries no rule that cannot apply.
 *
 * Whether a selector can match is `frisket`'s `canMatch`, the check it makes
 * when it trims (packages/frisket/docs/internal/design.md, "What a selector needs"),
 * asked with every class present, so only a selector that excludes what it
 * requires fails. A rule whose every selector is dropped goes, and so does an
 * at-rule left empty by it.
 */
import { canMatch } from "frisket/source";
import postcss from "postcss";

const EVERY_CLASS = { has: () => true };

/** Whether no element can match `selector`, one complex selector. */
export function canNeverMatch(selector) {
  return !canMatch(selector, EVERY_CLASS);
}

/** `css` without the selectors no element can match; `css` itself when it holds none. */
export function dropNeverMatching(css) {
  const root = postcss.parse(css);
  let isChanged = false;

  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes")) {
      return;
    }

    const selectors = rule.selectors;
    const kept = selectors.filter((selector) => !canNeverMatch(selector));

    if (kept.length === selectors.length) {
      return;
    }

    isChanged = true;

    if (kept.length > 0) {
      rule.selector = kept.join(",");
      return;
    }

    let parent = rule.parent;
    rule.remove();

    while (parent?.type === "atrule" && parent.nodes?.length === 0) {
      const next = parent.parent;
      parent.remove();
      parent = next;
    }
  });

  return isChanged ? root.toString() : css;
}
