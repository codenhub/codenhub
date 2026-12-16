/* `@compose` in a project's stylesheet: a rule whose selector is one class
   takes the rules of the classes it names, which the sources give through
   `compose`, with that class for `&` (docs/specs/css-compose.md). */
import { askAsync } from "./claims.ts";
import type { Source } from "./core/stylesheet.ts";
import type { Edits } from "./positions.ts";
import {
  classSelector,
  IDENT,
  nestClass,
  nestScope,
  type Node,
  parse,
  serialize,
  splitTop,
  unescapeIdent,
} from "./tree.ts";
import { conflictError, variantTable } from "./variants.ts";
import { writeCandidate, writeComposedUnder } from "./write.ts";

const DIRECTIVE = /@compose(?![\w-])/g;
// One class and nothing else, its name escaped or not, as `.btn-save` or `.btn\:save`.
const ONE_CLASS = new RegExp(`^\\.(${IDENT.source.slice(1)})$`, "u");
// A name up to its first `:` not escaped, which ends a variant: `md:` in `md:btn`, none in `md\:p-4`.
const VARIANT = /^(?:\\[\s\S]|[^\\:])*:/u;

interface ComposeOptions {
  /** Named in messages, as the project wrote it. */
  file: string;
  sources: readonly Source[];
  edits?: Edits;
  /** The rules `source` gives, with their relative paths rewritten to read from the stylesheet expanded. */
  rebase?: (css: string, source: Source) => string;
  /** Whether to write `candidate`, a composed class under one of the sources' variants, as `md:btn-save`. */
  under?: (candidate: string) => boolean;
  /**
   * Given, a form `under` takes whose rules `writeCandidate` refuses is passed to it, with the
   * message naming the file and line, and left out, rather than failing the stylesheet.
   */
  refuse?: (candidate: string, message: string) => void;
  /**
   * The stylesheet as written, before a tool compiled it: its classes compose, as `css(file)` gives
   * them, where no source composes them.
   */
  asWritten?: string;
}

/** A stylesheet expanded: its rules, then the composed classes written under a variant, and the classes it composes. */
export interface Expanded {
  css: string;
  forms: string;
  composed: string[];
}

interface Composed {
  selector: string;
  names: string[];
  // The rule's declarations other than `@compose`, kept in the project's rule.
  rest: string;
  // Where its first `@compose` is, for messages.
  at: number;
}

/** Whether `css` holds `@compose` outside its comments and strings. */
export function hasCompose(css: string): boolean {
  return new RegExp(DIRECTIVE.source).test(blankInert(css));
}

/** Each class a `@compose` in `css` names, outside its comments and strings, in order. */
export function composedNames(css: string): string[] {
  const inert = blankInert(css);

  return [...inert.matchAll(DIRECTIVE)].flatMap(({ index }) => {
    const start = index + "@compose".length;
    const end = /[;{}]|$/.exec(inert.slice(start))!.index;

    return css
      .slice(start, start + end)
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  });
}

/**
 * `css` with each `@compose` replaced by the rules of the classes it names, then each composed
 * class `under` takes, under its variant. A stylesheet without one comes back as it is.
 *
 * @throws Error naming `file` and the line for a `@compose` outside a top-level
 *   rule whose selector is one class, one that names no class or a class no
 *   source composes, a class composed twice, or a cycle; for a class under a
 *   variant no source gives, two sources give different CSS, or more than one
 *   variant, or whose rules the variant cannot wrap; and for a composed class
 *   under a variant two sources give different CSS.
 */
export async function expandCompose(css: string, options: ComposeOptions): Promise<string> {
  const { css: rules, forms } = await expandParts(css, options);

  return rules + forms;
}

/** As {@link expandCompose}, with the composed classes under a variant apart, and the classes composed. */
export async function expandParts(
  css: string,
  { file, sources, edits, rebase, under, refuse, asWritten }: ComposeOptions,
): Promise<Expanded> {
  const inert = blankInert(css);
  const directives = [...inert.matchAll(DIRECTIVE)].map((match) => match.index);

  if (directives.length === 0) {
    return { css, forms: "", composed: [] };
  }

  const lineAt = (index: number) => css.slice(0, index).split("\n").length;
  const at = (index: number, message: string): string => `${file}:${lineAt(index)}: ${message}`;
  const fail = (index: number, message: string): never => {
    throw new Error(at(index, message));
  };
  const nodes = parse(css);
  const composed = new Map<string, Composed>();
  const handled = new Set<number>();
  const byNode = new Map<Node, Composed>();
  let offset = 0;

  for (const node of nodes) {
    const start = offset;

    offset += serialize([node]).length;
    if (node.kind !== "block" || !node.isRule) {
      continue;
    }

    const bodyStart = start + node.prelude.length + 1;
    const parts = splitTop(node.body, ";");
    const names: string[] = [];
    let first: number | undefined;
    let at = bodyStart;
    const rest = parts.filter((part) => {
      const partStart = at;

      at += part.length + 1;
      if (!/^\s*@compose(?![\w-])/.test(part)) {
        return true;
      }

      const index = partStart + part.indexOf("@compose");

      first ??= index;
      handled.add(index);
      names.push(...part.trim().slice("@compose".length).trim().split(/\s+/).filter(Boolean));

      return false;
    });

    if (first === undefined) {
      continue;
    }

    const selector = node.prelude.trim();
    const name = ONE_CLASS.exec(selector)?.[1];

    if (name === undefined) {
      fail(first, `@compose is only allowed in a rule whose selector is one class, not "${selector}"`);
    }
    if (names.length === 0) {
      fail(first, "@compose names no class");
    }

    const unescaped = unescapeIdent(name!);

    if (composed.has(unescaped)) {
      fail(first, `${selector} is composed twice in this stylesheet`);
    }

    const entry = { selector, names, rest: rest.join(";"), at: first };

    composed.set(unescaped, entry);
    byNode.set(node, entry);
  }

  const stray = directives.find((index) => !handled.has(index));

  if (stray !== undefined) {
    fail(stray, "@compose is only allowed in a rule at the top level of the stylesheet whose selector is one class");
  }

  const expanded = new Map<string, Promise<string>>();
  const variants = variantTable(sources);
  const asked = asWritten === undefined ? sources : [...sources, ownSource(file, asWritten)];

  /* A class's rules with `&` for it: a composed class's own, or the first a
     source gives, wrapped as its variant says when it is written under one. */
  const rulesOf = (name: string, chain: readonly string[], at: number): Promise<string> => {
    const own = composed.get(name);

    if (own !== undefined && chain.includes(name)) {
      fail(at, `@compose forms a cycle: ${[...chain, name].join(", ")}`);
    }

    let rules = expanded.get(name);

    if (rules === undefined) {
      rules = VARIANT.test(name)
        ? underVariant(name, chain, at)
        : own === undefined
          ? fromSources(name, asked, rebase, () => fail(at, `no source composes "${name}"`))
          : composedRules(own, [...chain, name]);
      expanded.set(name, rules);
    }

    return rules;
  };
  // One variant per class, as `writeCandidate` and a page's forms take, so `md:hover:btn` fails.
  const underVariant = async (name: string, chain: readonly string[], at: number): Promise<string> => {
    const colon = VARIANT.exec(name)![0].length - 1;
    const variant = name.slice(0, colon);
    const plain = name.slice(colon + 1);

    if (VARIANT.test(plain)) {
      fail(at, `@compose takes one variant per class, not "${name}"`);
    }
    if (!Object.hasOwn(variants.table, variant)) {
      fail(at, `no source gives the variant "${variant}" in "${name}"`);
    }

    const conflict = variants.conflicts.get(variant);

    if (conflict !== undefined) {
      fail(at, conflictError(name, variant, conflict).message);
    }

    const rules = await rulesOf(plain, chain, at);

    try {
      return writeComposedUnder(name, rules, variants.table);
    } catch (error) {
      return fail(at, error instanceof Error ? error.message : String(error));
    }
  };
  const composedRules = async (own: Composed, chain: readonly string[]): Promise<string> => {
    let rules = "";

    for (const name of own.names) {
      // oxlint-disable-next-line no-await-in-loop -- in the order written, so a failure names the first class that failed
      rules += await rulesOf(name, chain, own.at);
    }

    return own.rest.trim() === "" ? rules : `${rules}&{${own.rest}}`;
  };

  let written = "";

  offset = 0;
  for (const node of nodes) {
    const own = byNode.get(node);
    const text = serialize([node]);
    const start = offset;

    offset += text.length;
    if (own === undefined) {
      written += text;
      continue;
    }

    const prelude = (node as { prelude: string }).prelude;
    const whitespace = /^\s*/.exec(prelude)![0];
    let rules = "";

    for (const name of own.names) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      rules += await rulesOf(name, [unescapeIdent(ONE_CLASS.exec(own.selector)![1]!)], own.at);
    }

    const before = written.length;

    written += `${whitespace}${withSubject(rules, own.selector)}`;
    if (own.rest.trim() !== "") {
      written += `${prelude.slice(whitespace.length)}{${own.rest}}`;
    }
    edits?.replace(start, text.length, written.length - before, start + whitespace.length);
  }

  // After every rule of the stylesheet, by the order of the variants, so `lg:` comes after `md:`.
  let forms = "";

  for (const variant of under === undefined ? [] : Object.keys(variants.table)) {
    for (const [name, own] of composed) {
      const candidate = `${variant}:${name}`;

      if (!under!(candidate)) {
        continue;
      }

      const conflict = variants.conflicts.get(variant);

      if (conflict !== undefined) {
        fail(own.at, conflictError(candidate, variant, conflict).message);
      }

      // oxlint-disable-next-line no-await-in-loop -- as above
      const rules = await rulesOf(name, [], own.at);
      let copy: string;

      try {
        copy = writeCandidate(candidate, withSubject(rules, classSelector(name)), variants.table);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (refuse === undefined) {
          throw new Error(at(own.at, message));
        }
        refuse(candidate, at(own.at, message));
        continue;
      }
      edits?.replace(css.length, 0, copy.length, own.at);
      forms += copy;
    }
  }

  return { css: written, forms, composed: [...composed.keys()] };
}

/* The stylesheet as written, as the source of its own classes `css(file)` would be. It claims and
   writes nothing, and `rebaseComposed` leaves its rules as they are, in the file they came from. */
function ownSource(file: string, text: string): Source {
  let nodes: readonly Node[] | undefined;

  return {
    name: file,
    delivery: { replaces: [] },
    isClass: () => false,
    css: () => "",
    compose: (name) => rulesNaming((nodes ??= parse(text)), unescapeIdent(name)),
  };
}

async function fromSources(
  name: string,
  sources: readonly Source[],
  rebase: ComposeOptions["rebase"],
  none: () => never,
): Promise<string> {
  for (const source of sources) {
    if (source.compose === undefined) {
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop -- the first source that composes the class is enough
    const rules: unknown = await askAsync(source, () => source.compose!(name));

    if (typeof rules === "string") {
      return rebase === undefined ? rules : rebase(rules, source);
    }
    if (rules !== undefined) {
      throw new Error(
        `${source.name}: compose("${name}") returned ${rules === null ? "null" : typeof rules}, not CSS.`,
      );
    }
  }

  return none();
}

/**
 * What `css(file)` gives `@compose` for the class `name` from `nodes`, its file: each rule whose
 * selector names `.name` outside `:not()`, or that an `@scope` whose root names it holds, with `&`
 * for every `.name`, inside the same at-rules, in the file's order. `undefined` when none does.
 */
export function rulesNaming(nodes: readonly Node[], name: string): string | undefined {
  const copy = serialize(copiedFor(nodes, name, false));

  return copy === "" ? undefined : copy;
}

function copiedFor(nodes: readonly Node[], name: string, isScoped: boolean): Node[] {
  return nodes.flatMap((node): Node[] => {
    if (node.kind === "group") {
      // A `&` in an `@scope` root is the outer scoping root, as in a rule's selector.
      const scope = /^\s*@scope(?![\w-])/i.test(node.prelude)
        ? nestScope(replaceAmpersand(node.prelude, ":scope"), name)
        : undefined;
      const children = copiedFor(node.children, name, isScoped || scope?.isNamed === true);

      return children.length === 0 ? [] : [{ ...node, prelude: scope?.text ?? node.prelude, children }];
    }
    // A selector that holds neither the name nor an escape cannot name the class, so a large file is read quickly.
    if (
      node.kind !== "block" ||
      !node.isRule ||
      (!isScoped && !node.prelude.includes(name) && !node.prelude.includes("\\")) ||
      hasCompose(node.body)
    ) {
      return [];
    }

    // A `&` of the file's own, outside any rule, is the scoping root, which `:scope` names without the class's `&`.
    const copy = nestClass(replaceAmpersand(node.prelude, ":scope"), name, false, isScoped);

    return copy.isNamed || isScoped ? [{ ...node, prelude: copy.text }] : [];
  });
}

// `css` with `&` in each rule's selector and each `@scope`'s prelude, outside strings and escapes, written as `selector`.
function withSubject(css: string, selector: string): string {
  const rewrite = (nodes: readonly Node[]): Node[] =>
    nodes.map((node) => {
      if (node.kind === "group") {
        const prelude = /^\s*@scope(?![\w-])/i.test(node.prelude)
          ? replaceAmpersand(node.prelude, selector)
          : node.prelude;

        return { ...node, prelude, children: rewrite(node.children) };
      }

      return node.kind === "block" && node.isRule
        ? { ...node, prelude: replaceAmpersand(node.prelude, selector) }
        : node;
    });

  return serialize(rewrite(parse(css)));
}

function replaceAmpersand(prelude: string, selector: string): string {
  const inert = blankInert(prelude);
  let written = "";

  for (let i = 0; i < prelude.length; i++) {
    if (prelude[i] === "\\") {
      written += prelude.slice(i, i + 2);
      i++;
    } else {
      written += inert[i] === "&" ? selector : prelude[i];
    }
  }

  return written;
}

// `css` with its comments and strings blanked, the same length, so an index in one is an index in the other.
function blankInert(css: string): string {
  return css.replace(/\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?/g, (inert) =>
    inert.replace(/[^\n]/g, " "),
  );
}
