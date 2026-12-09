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
 * The check is the one `frisket` makes when it trims
 * (docs/specs/css-trim.md, "A selector that can never match"), kept narrow:
 * a compound that requires a simple selector, as `.btn`, `#id`, `[open]`, or
 * `a`, and has that same simple selector as an argument of its own `:not()`;
 * and an `:is()` or `:where()` whose every argument is such a selector. A
 * rule whose every selector is dropped goes, and so does an at-rule left
 * empty by it. Anything it does not recognize is kept. It is not `frisket`'s
 * `canMatch`, which this package builds with: the frisket release in the
 * catalog, 0.4.0, predates that check and keeps these selectors.
 */
import postcss from "postcss";

const SCOPES = new Set(["is", "where"]);

/** Whether no element can match `selector`, one complex selector. */
export function canNeverMatch(selector) {
  return compounds(selector).some(isDeadCompound);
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

/* The compounds of a complex selector, each as its simple selectors: `.a:not(.b) > .c`
   is `[".a", ":not(.b)"]` and `[".c"]`. */
function compounds(selector) {
  const result = [];
  let current = [];

  for (let i = 0; i < selector.length;) {
    const char = selector[i];

    if (/[\s>+~]/.test(char)) {
      if (current.length > 0) {
        result.push(current);
        current = [];
      }
      i += 1;
      continue;
    }

    const end = simpleEnd(selector, i);
    current.push(selector.slice(i, end));
    i = end;
  }

  if (current.length > 0) {
    result.push(current);
  }

  return result;
}

// Where the simple selector starting at `start` ends.
function simpleEnd(selector, start) {
  let i = start;

  if (selector[i] === "[") {
    return closing(selector, i, "[", "]") + 1;
  }

  if (selector[i] === ":") {
    i += selector[i + 1] === ":" ? 2 : 1;
    i = identEnd(selector, i);

    return selector[i] === "(" ? closing(selector, i, "(", ")") + 1 : i;
  }

  if (selector[i] === "." || selector[i] === "#") {
    i += 1;
  }

  const end = identEnd(selector, i);

  // `*`, `&`, or a character this reader does not know: one character, never a match for anything.
  return end > start + (selector[start] === "." || selector[start] === "#" ? 1 : 0) ? end : start + 1;
}

function identEnd(selector, start) {
  let i = start;

  while (i < selector.length) {
    if (selector[i] === "\\") {
      const hex = /^[0-9a-fA-F]{1,6}\s?/.exec(selector.slice(i + 1));
      i += 1 + (hex ? hex[0].length : 1);
    } else if (/[\w\-\u0080-\u{10ffff}|]/u.test(selector[i])) {
      i += 1;
    } else {
      break;
    }
  }

  return i;
}

// The index of the bracket that closes the one at `open`, skipping strings and escapes.
function closing(selector, open, opener, closer) {
  let depth = 0;

  for (let i = open; i < selector.length; i++) {
    const char = selector[i];

    if (char === "\\") {
      i += 1;
    } else if (char === '"' || char === "'") {
      i = selector.indexOf(char, i + 1);

      if (i === -1) {
        break;
      }
    } else if (char === opener) {
      depth += 1;
    } else if (char === closer) {
      depth -= 1;

      if (depth === 0) {
        return i;
      }
    }
  }

  // Unbalanced: the rest is one simple selector, which matches nothing it is compared with.
  return selector.length - 1;
}

function isDeadCompound(simples) {
  const required = new Set();
  const excluded = [];

  for (const simple of simples) {
    const pseudo = /^:([\w-]+)\((.*)\)$/s.exec(simple);

    if (!pseudo) {
      if (!simple.startsWith(":") && simple !== "*" && simple !== "&") {
        required.add(simple);
      }
      continue;
    }

    const [, name, inside] = pseudo;
    const argumentsOf = () => postcss.list.comma(inside).map((argument) => argument.trim());

    if (name === "not") {
      excluded.push(...argumentsOf());
    } else if (SCOPES.has(name) && inside.trim() !== "" && argumentsOf().every(canNeverMatch)) {
      return true;
    }
  }

  return excluded.some((argument) => required.has(argument));
}
