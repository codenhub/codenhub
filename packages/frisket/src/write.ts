import { classSelector, isBlock, type Node, parse, serialize, splitTop } from "./trim.ts";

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
    : // One pass, so a `$b` in the selector, or a `$s` in the body, is written as text.
      template.replaceAll(/\$[sb]/g, (placeholder) => (placeholder === "$s" ? selector : body));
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
 * `.ic-lg{--ic-size:1.25rem}`, and `variants`, the CSS each variant wraps a rule in, by name: `$s`
 * is the selector and `$b` the body, as in `{ md: "@media (min-width:48rem){$s{$b}}" }`. The text
 * before the first `:` names the variant. A plain candidate's rules are returned as they are. Under a variant,
 * each selector names the candidate's class in place of the plain one and takes the variant's
 * template one selector at a time, so `i.x,.a.x` under `hover` writes `:hover` after both. A rule
 * inside a grouping at-rule, such as a reduced-motion `@media`, is written inside it.
 *
 * @throws {RangeError} On a selector that does not name the class, and on an at-rule whose body is
 * not rules, such as `@keyframes`, which no variant applies to.
 */
export function writeCandidate(candidate: string, css: string, variants: Readonly<Record<string, string>>): string {
  const colon = candidate.indexOf(":");

  if (colon === -1) {
    return css;
  }

  const variant = candidate.slice(0, colon);

  if (!Object.hasOwn(variants, variant)) {
    throw new RangeError(`${candidate} has a variant that is not one of ${Object.keys(variants).join(", ")}.`);
  }

  const from = classSelector(candidate.slice(colon + 1));

  return writeUnder(parse(css), {
    candidate,
    from,
    to: classSelector(candidate),
    template: variants[variant]!,
    named: from,
  });
}

/**
 * `css`, a class's rules written with `&` for it, as `@compose` takes them for `candidate`, such as
 * `md:hover:btn`: each rule wrapped by each of `templates`, its variants' CSS, outermost first, as
 * {@link wrapEach} does, with `&` still for the class, so the class that composes them takes its
 * place. `plain` is the class as the stylesheet writes it, already escaped, as `btn`.
 *
 * @throws {RangeError} As {@link writeCandidate} does, on a selector that does not name `&`.
 */
export function writeComposedUnder(
  candidate: string,
  css: string,
  templates: readonly string[],
  plain: string,
): string {
  return wrapEach(candidate, css, "&", templates, `.${plain}`);
}

/**
 * `css`, rules each of whose selectors names `selector`, wrapped by each of `templates` in turn,
 * the first outermost, as Tailwind CSS v4 reads `md:hover:`: each wraps every rule the one before
 * it wrote, inside the at-rules that one opened, so `md` then `hover` writes
 * `@media (width>=48rem){.x:hover{…}}`, and `hover` then `md` the same.
 *
 * @throws {RangeError} As {@link writeCandidate} does, on a selector that does not name `selector`.
 */
export function wrapEach(
  candidate: string,
  css: string,
  selector: string,
  templates: readonly string[],
  named = selector,
): string {
  return templates.reduce(
    (written, template) => writeUnder(parse(written), { candidate, from: selector, to: selector, template, named }),
    css,
  );
}

/**
 * The CSS of the class `name` from `css`, a rule's: a declaration list, as `margin-top:1rem`, is
 * the body of one rule for the class, and rules, as `&{color:red}&:hover{color:blue}`, name the
 * class `&`. Under a variant, `template` wraps each rule as {@link writeCandidate} does.
 *
 * @throws {RangeError} As {@link writeCandidate} does, on a selector that does not name `&`.
 */
export function writeClass(name: string, css: string, template?: string): string {
  if (!css.includes("{")) {
    return writeRule(classSelector(name), css, template);
  }

  const nodes = parse(css);

  // A brace in a string or a URL, as `content:'{'`, opens no rule.
  if (!nodes.some(isBlock)) {
    return writeRule(classSelector(name), css, template);
  }

  return writeUnder(nodes, { candidate: name, from: "&", to: classSelector(name), template, named: "&" });
}

interface Under {
  readonly candidate: string;
  readonly from: string;
  readonly to: string;
  // Without one, each rule is only renamed, and an at-rule kept as it is.
  readonly template: string | undefined;
  // The class a selector must name, as a message names it.
  readonly named: string;
}

// A character that continues a class name: past the class, the name is a longer one's.
const IDENT_CHAR = /[\w\-\\\u{80}-\u{10ffff}]/u;

function writeUnder(nodes: readonly Node[], under: Under): string {
  return nodes
    .map((node) => {
      if (!isBlock(node)) {
        if (isBlank(node.text)) {
          return "";
        }

        throw new RangeError(`${under.candidate} cannot be written from the statement ${node.text.trim()}.`);
      }
      if (node.kind === "group") {
        return `${node.prelude.trim()}{${writeUnder(node.children, under)}}`;
      }
      if (node.kind === "at-rule") {
        if (under.template === undefined) {
          return serialize([node]).trim();
        }
        throw new RangeError(`${under.candidate} cannot be written from ${node.prelude.trim()}, which holds no rules.`);
      }

      const selectors = splitTop(node.prelude, ",").map((selector) => renameClass(selector.trim(), under));

      if (under.template === undefined) {
        return `${selectors.join(",")}{${serialize(node.children)}}`;
      }

      // One pass, so a `$s` or `$b` in a selector or the body is written as text. Text around `$s`
      // wraps each selector, so `:is(.group:hover $s)` never joins a list inside one `:is()`.
      return under.template.replace(
        /([^{}]*)\$s([^{]*)|\$b/g,
        (_match, prefix: string | undefined, suffix: string | undefined) =>
          suffix === undefined
            ? serialize(node.children)
            : selectors.map((selector) => `${prefix}${withSuffix(selector, suffix)}`).join(","),
      );
    })
    .join("");
}

/* Whitespace and comments only. A loop rather than a regex over repeated
   comments, which backtracks exponentially on `/*` and many `*/ /*`. */
function isBlank(text: string): boolean {
  let rest = text.trim();

  while (rest.startsWith("/*")) {
    const end = rest.indexOf("*/", 2);

    if (end === -1) {
      return false;
    }
    rest = rest.slice(end + 2).trimStart();
  }

  return rest === "";
}

/* Each top-level position in a selector, outside brackets, parentheses,
   strings, and escapes, as `visit(at)`; `visit` returns how many characters it
   consumed, or 0 to read the character as usual. */
function scanSelector(selector: string, visit: (at: number, depth: number) => number): void {
  let depth = 0;
  let quote: string | undefined;

  for (let at = 0; at < selector.length; at += 1) {
    const char = selector[at];

    if (char === "\\") {
      // An escape takes the next character, so `\.` is no dot and `\\.` is one.
      at += 1;
    } else if (quote !== undefined) {
      quote = char === quote ? undefined : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else {
      const consumed = visit(at, depth);

      if (consumed > 0) {
        at += consumed - 1;
      } else if (char === "(" || char === "[") {
        depth += 1;
      } else if (char === ")" || char === "]") {
        depth -= 1;
      }
    }
  }
}

// A pseudo-class after the selector, written before its pseudo-element, which a pseudo-class after it could never match.
function withSuffix(selector: string, suffix: string): string {
  let pseudoElement = -1;

  scanSelector(selector, (at, depth) => {
    if (pseudoElement === -1 && depth === 0 && selector.startsWith("::", at)) {
      pseudoElement = at;
    }
    return 0;
  });

  return pseudoElement === -1
    ? `${selector}${suffix}`
    : `${selector.slice(0, pseudoElement)}${suffix}${selector.slice(pseudoElement)}`;
}

// The selector with each occurrence of the plain class that is a whole class, not the start of a longer one, renamed.
function renameClass(selector: string, { candidate, from, to, named }: Under): string {
  let renamed = "";
  let index = 0;

  // Outside a string, as in `[data-label=".x"]`, and not after a backslash, as in `.px-1\.5`.
  scanSelector(selector, (at) => {
    if (!selector.startsWith(from, at)) {
      return 0;
    }

    const next = selector[at + from.length];

    if (next === undefined || !IDENT_CHAR.test(next)) {
      renamed += selector.slice(index, at) + to;
      index = at + from.length;
    }
    return from.length;
  });

  if (index === 0) {
    throw new RangeError(`${candidate} cannot be written from the selector ${selector}, which does not name ${named}.`);
  }

  return renamed + selector.slice(index);
}
