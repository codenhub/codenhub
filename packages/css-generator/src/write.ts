import { classSelector, type Node, parse, splitTop } from "./tree.ts";
import { splitVariant, VARIANTS } from "./variants.ts";

/** A rule to write into a layer, and the sort key that places it among the layer's own rules. */
export interface KeyedRule {
  readonly key: number;
  readonly css: string;
}

/**
 * The CSS of one rule: `selector{body}`, or, under a variant, the variant's template with `$s`
 * replaced by the selector and `$b` by the body, as in `@media (width>=48rem){$s{$b}}`.
 */
export function writeRule(selector: string, body: string, template?: string): string {
  return template === undefined
    ? `${selector}{${body}}`
    : template.replaceAll("$s", () => selector).replaceAll("$b", () => body);
}

/**
 * Returns `children` with each rule of `written`, in the order of their keys, before the first
 * child whose key is larger, and the rest after the last child. `keys` holds one key per child, or
 * `null` for a child whose place relative to a written rule does not matter, which a written rule
 * never stops at. `children` itself is left as it was.
 */
export function insertByKey(
  children: readonly Node[],
  keys: readonly (number | null)[],
  written: readonly KeyedRule[],
): Node[] {
  if (keys.length !== children.length) {
    throw new RangeError(`${keys.length} sort keys for ${children.length} rules.`);
  }

  const sorted = written.toSorted((a, b) => a.key - b.key);
  const merged: Node[] = [];
  let next = 0;

  children.forEach((child, index) => {
    const key = keys[index];

    for (; key !== null && key !== undefined && next < sorted.length && sorted[next]!.key < key; next += 1) {
      merged.push(...parse(sorted[next]!.css));
    }
    merged.push(child);
  });

  for (; next < sorted.length; next += 1) {
    merged.push(...parse(sorted[next]!.css));
  }

  return merged;
}

/**
 * The CSS of `candidate`, such as `md:ic-lg`, from `css`, the rules of its class written plain, as
 * `.ic-lg{--ic-size:1.25rem}`. A plain candidate's rules are returned as they are. Under a variant,
 * each selector names the candidate's class in place of the plain one and takes the variant's
 * template one selector at a time, so `i.x,.a.x` under `hover` writes `:hover` after both. A rule
 * inside a grouping at-rule, such as a reduced-motion `@media`, is written inside it.
 *
 * @throws {RangeError} On a selector that does not name the class, and on an at-rule whose body is
 * not rules, such as `@keyframes`, which no variant applies to.
 */
export function writeCandidate(candidate: string, css: string): string {
  const [variant, name] = splitVariant(candidate);

  if (variant === undefined) {
    return css;
  }

  return writeUnder(parse(css), {
    candidate,
    from: classSelector(name),
    to: classSelector(candidate),
    template: VARIANTS[variant]!,
  });
}

interface Under {
  readonly candidate: string;
  readonly from: string;
  readonly to: string;
  readonly template: string;
}

const BLANK = /^\s*(?:\/\*[^]*?\*\/\s*)*$/;
// A character that continues a class name: past the class, the name is a longer one's.
const IDENT_CHAR = /[\w\-\\\u{80}-\u{10ffff}]/u;

function writeUnder(nodes: readonly Node[], under: Under): string {
  return nodes
    .map((node) => {
      if (node.kind === "statement") {
        if (BLANK.test(node.text)) {
          return "";
        }

        throw new RangeError(`${under.candidate} cannot be written from the statement ${node.text.trim()}.`);
      }
      if (node.kind === "group") {
        return `${node.prelude.trim()}{${writeUnder(node.children, under)}}`;
      }
      if (!node.isRule) {
        throw new RangeError(`${under.candidate} cannot be written from ${node.prelude.trim()}, which holds no rules.`);
      }

      const selectors = splitTop(node.prelude, ",").map((selector) => renameClass(selector.trim(), under));

      // One pass, so a `$s` or `$b` in a selector or the body is written as text.
      return under.template.replace(/\$s([^{]*)|\$b/g, (_match, suffix: string | undefined) =>
        suffix === undefined ? node.body : selectors.map((selector) => `${selector}${suffix}`).join(","),
      );
    })
    .join("");
}

// The selector with each occurrence of the plain class that is a whole class, not the start of a longer one, renamed.
function renameClass(selector: string, { candidate, from, to }: Under): string {
  let renamed = "";
  let index = 0;

  for (let at = selector.indexOf(from); at !== -1; at = selector.indexOf(from, at + 1)) {
    const next = selector[at + from.length];

    // After a backslash, the dot is an escaped one inside a longer name, as in `.px-1\.5`.
    if (selector[at - 1] !== "\\" && (next === undefined || !IDENT_CHAR.test(next))) {
      renamed += selector.slice(index, at) + to;
      index = at + from.length;
    }
  }

  if (index === 0) {
    throw new RangeError(`${candidate} cannot be written from the selector ${selector}, which does not name ${from}.`);
  }

  return renamed + selector.slice(index);
}
