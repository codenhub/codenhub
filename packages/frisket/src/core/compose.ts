import {
  classSelector,
  IDENT,
  isBlock,
  type Mapping,
  nestScope,
  nestSelectors,
  type Node,
  parse,
  parseAt,
  print,
  serialize,
  splitTop,
  unescapeIdent,
} from "../trim.ts";
import { writeCandidate, writeComposedUnder } from "../write.ts";
/* `@compose` in a project's stylesheet: a rule whose selector is one class
   takes the rules of the classes it names, which the sources give through
   `compose`, with that class for `&` (packages/frisket/docs/internal/design.md#compose). */
import { askAsync } from "./claims.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";
import { closestKey } from "./validate.ts";
import { conflictError, formOf, keyOf, MAX_VARIANTS, type VariantTable, variantTable } from "./variants.ts";

const DIRECTIVE = /@compose(?![\w-])/g;
// One class and nothing else, its name escaped or not, as `.btn-save` or `.btn\:save`.
const ONE_CLASS = new RegExp(`^\\.(${IDENT.source.slice(1)})$`, "u");
// A name up to its first `:` not escaped, which ends a variant: `md:` in `md:btn`, none in `md\:p-4`.
const VARIANT = /^(?:\\[\s\S]|[^\\:])*:/u;
// Each class a `@compose` names, its escapes whole, so a hex escape's space stays in it: `w-1\2f 2` is one.
const NAME = /(?:\\[0-9a-fA-F]{1,6}\s?|\\[\s\S]|[^\s\\])+/gu;
// A statement a stylesheet may start with before its rules, or a comment.
const LEADING = /^\s*(?:\/\*|@(?:charset|import|layer)\b[^{]*;?\s*$|$)/i;

/**
 * How many of `nodes` lead the stylesheet before its rules: comments, whitespace, and its
 * `@charset`, `@import`, and `@layer` statements, which CSS written ahead of its rules follows.
 */
export function leadingCount(nodes: readonly Node[]): number {
  const index = nodes.findIndex((node) => !LEADING.test(node.kind === "comment" ? "/*" : serialize([node])));

  return index === -1 ? nodes.length : index;
}
// Whitespace and comments alone.
const BLANK = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*$/;

interface ComposeOptions {
  /** Named in messages, as the project wrote it. */
  file: string;
  sources: readonly Source[];
  /**
   * The rules `source` gives the class `name`, with their relative paths rewritten to read from the
   * stylesheet expanded; `source` is `undefined` for the stylesheet's own, which stay in their file.
   */
  rebase?: (css: string, source: Source | undefined, name: string) => string;
  /** Whether to write `candidate`, a composed class under one of the sources' variants, as `md:btn-save`. */
  under?: (candidate: string) => boolean;
  /**
   * Words pages name, of which each composed class under more than one variant, as
   * `md:hover:btn-save`, is written, read as a preset reads a class under variants.
   */
  stacked?: Iterable<string>;
  /**
   * Given, a form `under` or `stacked` takes whose rules `writeCandidate` refuses, or a stack under
   * a variant two sources give different CSS, is passed to it, with the message naming the file
   * and line, and left out, rather than failing the stylesheet.
   */
  refuse?: (candidate: string, message: string) => void;
  /**
   * The stylesheet as written, before a tool compiled it: its classes compose, as `css(file)` gives
   * them, after the rules of the first source that composes them, or alone where none does.
   */
  asWritten?: string;
}

/**
 * A stylesheet expanded: its rules, then the composed classes written under a variant, and the
 * classes it composes. `nodes` and `formNodes` are the same as trees, each node read from the
 * stylesheet where it stands and each it was given where its rule or `@compose` stands, or none
 * when the stylesheet holds no `@compose`.
 */
export interface Expanded {
  css: string;
  forms: string;
  composed: string[];
  nodes?: Node[];
  formNodes?: Node[];
  /** The nodes of `nodes` each rule that holds `@compose` was expanded to. */
  composedNodes?: Node[];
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

    return css.slice(start, start + end).match(NAME) ?? [];
  });
}

/**
 * `css` with each `@compose` replaced by the rules of the classes it names, then each composed
 * class `under` takes, under its variant. A stylesheet without one comes back as it is.
 *
 * @throws Error naming `file` and the line for a `@compose` outside a top-level
 *   rule whose selector is one class, one that names no class or a class no
 *   source composes, a class composed twice, or a cycle; for a class under a
 *   variant no source gives, two sources give different CSS, named twice, or
 *   past the most a class stacks, or whose rules the variant cannot wrap; and for a composed class
 *   under a variant two sources give different CSS.
 */
export async function expandCompose(css: string, options: ComposeOptions): Promise<string> {
  const { css: rules, forms } = await expandParts(css, options);

  return rules + forms;
}

/** As {@link expandCompose}, with where each offset of the expansion comes from in `css`. */
export async function expandMapped(css: string, options: ComposeOptions): Promise<{ css: string; mapping: Mapping }> {
  const { nodes, formNodes = [] } = await expandParts(css, options);

  return print([...(nodes ?? parse(css)), ...formNodes], css);
}

/** As {@link expandCompose}, with the composed classes under a variant apart, and the classes composed. */
export async function expandParts(
  css: string,
  { file, sources, rebase, under, stacked, refuse, asWritten }: ComposeOptions,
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

  for (const node of nodes) {
    if (node.kind !== "rule") {
      continue;
    }

    const bodyStart = node.open + 1;
    const parts = splitTop(serialize(node.children), ";");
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
      names.push(...(part.trim().slice("@compose".length).match(NAME) ?? []));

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
  const answers = new Map<string, Promise<Answer | undefined>>();
  const variants = variantTable(sources);

  // The source that answered for each class, by the name as `answers` holds it.
  const answered = new Map<string, Source>();
  // A source's answer for the class `name` names, however it is escaped.
  const answerOf = (name: string): Promise<Answer | undefined> => {
    const unescaped = unescapeIdent(name);
    let answer = answers.get(unescaped);

    if (answer === undefined) {
      answer = (async () => {
        const given = await fromSources(unescaped, sources);

        if (given !== undefined) {
          answered.set(unescaped, given.source);
        }

        return given;
      })();
      answers.set(unescaped, answer);
    }

    return answer;
  };
  const rebased = (rules: string, source: Source | undefined, name: string): string =>
    rebase === undefined ? rules : rebase(rules, source, name);
  let ownNodes: readonly Node[] | undefined;
  const ownAlone = new Map<string, string | undefined>();
  // The rules the stylesheet as written gives `name`, as `css(file)` gives them, with each class of `together` as `&` too.
  const ownRules = (name: string, together?: readonly string[]): string | undefined => {
    if (asWritten === undefined) {
      return undefined;
    }

    const unescaped = unescapeIdent(name);
    const nodes = (ownNodes ??= parse(asWritten));

    if (together !== undefined) {
      return rulesNaming(
        nodes,
        unescaped,
        together.map((one) => unescapeIdent(one)),
      );
    }
    if (!ownAlone.has(unescaped)) {
      ownAlone.set(unescaped, rulesNaming(nodes, unescaped));
    }

    return ownAlone.get(unescaped);
  };
  /* A class no rule here composes: the first source's rules for it, then the stylesheet's own, as
     an element with the class gets both, each part with the classes of its set as `&` too. */
  const givenRules = async (name: string, at: number, sets?: Sets): Promise<string> => {
    const answer = await answerOf(name);
    const own = ownRules(name);

    if (answer === undefined && own === undefined) {
      const whole = sources.find((source) => source.writesWhole?.(unescapeIdent(name)) === true);

      fail(
        at,
        whole === undefined
          ? `no preset or stylesheet composes "${name}"${meantOf(unescapeIdent(name), sources)}`
          : `${whole.name} writes "${name}" from its own stylesheet and cannot compose it`,
      );
    }

    const set = sets?.bySource.get(name);
    const together = set?.names.map((one) => unescapeIdent(one));
    const fromSource =
      set === undefined
        ? (answer?.rules ?? "")
        : (rulesNaming(stylesheetOf(set.source)!.originalNodes(), unescapeIdent(name), together) ?? "");
    const fromOwn = sets?.own.includes(name) ? (ownRules(name, sets.own) ?? "") : (own ?? "");

    return rebased(fromSource, answer?.source, name) + rebased(fromOwn, undefined, name);
  };
  const everyRule = new Map<Composed, Promise<string>>();
  // A class composed here, read once for every rule and form that composes it.
  const everyRuleOf = (own: Composed, chain: readonly string[]): Promise<string> => {
    let rules = everyRule.get(own);

    if (rules === undefined) {
      rules = readEveryRule(own, chain);
      everyRule.set(own, rules);
    }

    return rules;
  };
  /* A class composed here, as an element with it gets it: each rule of the stylesheet as written
     that names it, in order, with its rule that holds `@compose` expanded where it stands. */
  const readEveryRule = async (own: Composed, chain: readonly string[]): Promise<string> => {
    const rule = await expandRule(own, chain);

    if (asWritten === undefined) {
      return rule;
    }

    const name = chain.at(-1)!;
    const nodes = (ownNodes ??= parse(asWritten));
    // That rule is at the top level, so the rules before and after it are in the nodes before and after it.
    const at = nodes.findIndex(
      (node) =>
        node.kind === "rule" &&
        unescapeIdent(ONE_CLASS.exec(node.prelude.trim())?.[1] ?? "") === name &&
        hasCompose(serialize(node.children)),
    );
    const around = (part: readonly Node[]): string => {
      const rules = rulesNaming(part, name);

      return rules === undefined ? "" : rebased(rules, undefined, name);
    };

    return lastCopies(
      at === -1 ? rule + around(nodes) : around(nodes.slice(0, at)) + rule + around(nodes.slice(at + 1)),
    );
  };
  /* A class's rules with `&` for it, `name` as written: a composed class's every rule, found by
     the class it names however it is escaped, or the first source's and the stylesheet's own,
     wrapped as its variant says when it is written under one. */
  const rulesOf = (name: string, chain: readonly string[], at: number): Promise<string> => {
    const unescaped = unescapeIdent(name);
    const own = VARIANT.test(name) ? undefined : composed.get(unescaped);

    if (own !== undefined && chain.includes(unescaped)) {
      fail(at, `@compose forms a cycle: ${[...chain, unescaped].join(", ")}`);
    }

    let rules = expanded.get(name);

    if (rules === undefined) {
      rules = VARIANT.test(name)
        ? underVariant(name, chain, at)
        : own === undefined
          ? givenRules(name, at)
          : everyRuleOf(own, [...chain, unescaped]);
      expanded.set(name, rules);
    }

    return rules;
  };
  /* The classes of `names` written without a variant and not composed here that one plain
     stylesheet gives, where it gives two or more: a source's, which the first source to compose
     each gives, and the stylesheet's own, whether or not a source gives them too. */
  const setsOf = async (names: readonly string[]): Promise<Sets> => {
    const bySource = new Map<Source, string[]>();
    const own: string[] = [];

    for (const name of names) {
      if (VARIANT.test(name) || composed.has(unescapeIdent(name))) {
        continue;
      }

      // oxlint-disable-next-line no-await-in-loop -- in the order written, as each class is composed
      const answer = await answerOf(name);

      /* A plain stylesheet's classes a rule composes compose together, from
         its file, where `compose` takes one class at a time. */
      if (answer !== undefined && stylesheetOf(answer.source) !== undefined) {
        const set = bySource.get(answer.source) ?? [];

        bySource.set(answer.source, set.includes(name) ? set : [...set, name]);
      }
      if (ownRules(name) !== undefined && !own.includes(name)) {
        own.push(name);
      }
    }

    return {
      bySource: new Map(
        [...bySource]
          .filter(([, set]) => set.length > 1)
          .flatMap(([source, set]) => set.map((name) => [name, { source, names: set }] as const)),
      ),
      own: own.length > 1 ? own : [],
    };
  };
  /* The rules of the classes `own` names, in order, each set of one plain stylesheet's composed
     together, and each rule two of them bring at its last place alone. */
  const listRules = async (own: Composed, chain: readonly string[]): Promise<string> => {
    const sets = await setsOf(own.names);
    let rules = "";

    for (const name of own.names) {
      // oxlint-disable-next-line no-await-in-loop -- in the order written, so a failure names the first class that failed
      rules += await (sets.bySource.has(name) || sets.own.includes(name)
        ? givenRules(name, own.at, sets)
        : rulesOf(name, chain, own.at));
    }

    return lastCopies(rules);
  };
  /* A class under variants, outermost first, as `md:hover:btn`: each variant the text before an
     unescaped `:`, in the sources' tables, given the same CSS by each, and named once. */
  const underVariant = async (name: string, chain: readonly string[], at: number): Promise<string> => {
    const stack: string[] = [];
    let plain = name;

    for (let found = VARIANT.exec(plain); found !== null; found = VARIANT.exec(plain)) {
      const variant = found[0].slice(0, -1);

      if (!Object.hasOwn(variants.table, variant)) {
        fail(at, `no preset gives the variant "${variant}" in "${name}"`);
      }
      if (stack.includes(variant)) {
        fail(at, `"${name}" names the variant "${variant}" twice`);
      }
      if (stack.length === MAX_VARIANTS) {
        fail(at, `"${name}" stacks more than ${MAX_VARIANTS} variants`);
      }

      const conflict = variants.conflicts.get(variant);

      if (conflict !== undefined) {
        fail(at, conflictError(name, variant, conflict).message);
      }
      stack.push(variant);
      plain = plain.slice(found[0].length);
    }

    const rules = await rulesOf(plain, chain, at);

    try {
      return writeComposedUnder(
        name,
        rules,
        stack.map((variant) => variants.table[variant]!),
        plain,
      );
    } catch (error) {
      return fail(at, error instanceof Error ? error.message : String(error));
    }
  };
  // The rule that holds `@compose`: the rules it composes, then its declarations.
  const expandRule = async (own: Composed, chain: readonly string[]): Promise<string> => {
    const rules = await listRules(own, chain);

    return own.rest.trim() === "" ? rules : `${rules}&{${own.rest}}`;
  };

  let written = "";
  const writtenNodes: Node[] = [];
  const composedNodes: Node[] = [];
  // The stylesheet's leading `@charset`, `@import`, and `@layer` statements, which the theme values follow.
  const leading = leadingCount(nodes);
  let leadingLength = 0;

  for (const [index, node] of nodes.entries()) {
    const own = byNode.get(node);

    if (index === leading) {
      leadingLength = written.length;
    }
    if (own === undefined) {
      written += serialize([node]);
      writtenNodes.push(node);
      continue;
    }

    const prelude = (node as { prelude: string }).prelude;
    const whitespace = /^\s*/.exec(prelude)![0];
    // oxlint-disable-next-line no-await-in-loop -- in the stylesheet's order, so a failure names the first rule that failed
    const rules = await listRules(own, [unescapeIdent(ONE_CLASS.exec(own.selector)![1]!)]);
    let text = `${whitespace}${withSubject(rules, own.selector)}`;

    if (own.rest.trim() !== "") {
      text += `${prelude.slice(whitespace.length)}{${own.rest}}`;
    }
    written += text;
    // Each node of the rule's expansion comes from where its selector stands.
    const expansion = parseAt(text, node.start + whitespace.length);

    writtenNodes.push(...expansion);
    composedNodes.push(...expansion);
  }

  /* After every rule of the stylesheet, by the order of the variants, so `lg:` comes after `md:`,
     and a stack after every form under its last variant in the table alone, as a preset sorts. */
  let forms = "";
  const formNodes: Node[] = [];

  for (const { candidate, stack, name, own } of formsOf(variants, composed, under, stacked)) {
    const conflicted = stack.find((variant) => variants.conflicts.has(variant));

    if (conflicted !== undefined) {
      const message = at(own.at, conflictError(candidate, conflicted, variants.conflicts.get(conflicted)!).message);

      if (stack.length === 1 || refuse === undefined) {
        throw new Error(message);
      }
      refuse(candidate, message);
      continue;
    }

    // What composing the class gives, so `md:btn-save` is what `@compose md:btn-save` gives, `.btn-save:hover` included.
    // oxlint-disable-next-line no-await-in-loop -- as above
    const rules = await everyRuleOf(own, [name]);
    let copy: string;

    try {
      copy =
        stack.length === 1
          ? writeCandidate(candidate, withSubject(rules, classSelector(name)), variants.table)
          : withSubject(
              writeComposedUnder(
                candidate,
                rules,
                stack.map((variant) => variants.table[variant]!),
                classSelector(name).slice(1),
              ),
              classSelector(candidate),
            );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (refuse === undefined) {
        throw new Error(at(own.at, message));
      }
      refuse(candidate, at(own.at, message));
      continue;
    }
    formNodes.push(...parseAt(copy, own.at));
    forms += copy;
  }

  /* The theme values the classes composed from each source read, written once, before the
     stylesheet's rules, as a preset writes them before its own for a page that names the classes. */
  let theme = "";

  for (const source of sources) {
    const names = [...answered].flatMap(([name, giver]) => (giver === source ? [name] : []));

    if (source.themeOf !== undefined && names.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- in the order of the sources, so the first failure is theirs
      theme += await askAsync(source, () => source.themeOf!(names));
    }
  }
  if (theme !== "") {
    const at = leading === nodes.length ? written.length : leadingLength;

    written = written.slice(0, at) + theme + written.slice(at);
    writtenNodes.splice(leading, 0, ...parseAt(theme, directives[0]!));
  }

  return { css: written, forms, composed: [...composed.keys()], nodes: writtenNodes, formNodes, composedNodes };
}

// The classes of a rule that compose together: each class of a source's set, by class, and the stylesheet's own set.
interface Sets {
  bySource: Map<string, { source: Source; names: string[] }>;
  own: string[];
}

// A class's rules as a source gives them, before they are rebased.
interface Answer {
  source: Source;
  rules: string;
}

// A composed class under variants a page names, as `md:hover:btn-save`.
interface Form {
  candidate: string;
  stack: string[];
  name: string;
  own: Composed;
}

/* The forms to write: each class composed under each variant `under` takes, by the variants'
   order, then the classes', and each stack of `stacked` that names a composed class, sorted
   among them by the key a preset sorts a class under the same variants by. */
function formsOf(
  variants: VariantTable,
  composed: ReadonlyMap<string, Composed>,
  under: ((candidate: string) => boolean) | undefined,
  stacked: Iterable<string> | undefined,
): Form[] {
  if (under === undefined && stacked === undefined) {
    return [];
  }

  const order = Object.keys(variants.table);
  const names = [...composed.keys()];
  const keyed: { form: Form; key: number }[] = [];

  for (const [index, variant] of order.entries()) {
    for (const [rank, name] of names.entries()) {
      const candidate = `${variant}:${name}`;

      if (under?.(candidate) === true) {
        keyed.push({
          form: { candidate, stack: [variant], name, own: composed.get(name)! },
          key: keyOf([index], names.length, rank),
        });
      }
    }
  }
  for (const word of new Set(stacked)) {
    const form = formOf(word, variants);
    const own = form === undefined ? undefined : composed.get(form.name);

    if (form !== undefined && own !== undefined && form.variants.length > 1) {
      const indices = form.variants.map((variant) => order.indexOf(variant));

      keyed.push({
        form: { candidate: word, stack: form.variants, name: form.name, own },
        key: keyOf(indices, names.length, names.indexOf(form.name)),
      });
    }
  }

  // Two stacks of one class under the same variants, in either order, by name by code unit, as a preset sorts.
  return keyed
    .toSorted((a, b) => a.key - b.key || (a.form.candidate < b.form.candidate ? -1 : 1))
    .map(({ form }) => form);
}

/* A hint after a class no source composes, from the classes the sources
   suggest for its start, up to its last `-`, such as `mt-` for `mt-44`. A
   source that suggests the class itself writes it but does not compose it. */
function meantOf(name: string, sources: readonly Source[]): string {
  const prefix = name.slice(0, Math.max(1, name.lastIndexOf("-") + 1));
  const suggested = sources.map((source) => ({ source, names: source.suggest?.(prefix) ?? [] }));
  const writer = suggested.find(({ names }) => names.includes(name));

  if (writer !== undefined) {
    return `; ${writer.source.name} writes it for a page but does not compose it`;
  }

  const meant = closestKey(
    name,
    suggested.flatMap(({ names }) => names),
  );

  return meant === undefined ? "" : `; did you mean "${meant}"?`;
}

// The first source in `sources` that composes `name`, with its rules, or `undefined` when none does.
async function fromSources(name: string, sources: readonly Source[]): Promise<Answer | undefined> {
  for (const source of sources) {
    if (source.compose === undefined) {
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop -- the first source that composes the class is enough
    const rules: unknown = await askAsync(source, () => source.compose!(name));

    if (typeof rules === "string") {
      return { source, rules };
    }
    if (rules !== undefined) {
      throw new Error(
        `${source.name}: compose("${name}") returned ${rules === null ? "null" : typeof rules}, not CSS.`,
      );
    }
  }

  return undefined;
}

/**
 * What `css(file)` gives `@compose` for the class `name` from `nodes`, its file: each rule whose
 * selector names `.name` outside `:not()`, or that an `@scope` whose root names it holds, with `&`
 * for every `.name`, inside the same at-rules, in the file's order. `undefined` when none does.
 *
 * With `together`, the classes a rule composes from the file, `name` among them, every one of them
 * is `&`, and a selector comes with the last of them it names outside `:not()`, so it comes once.
 */
export function rulesNaming(
  nodes: readonly Node[],
  name: string,
  together: readonly string[] = [name],
): string | undefined {
  const copy = serialize(copiedFor(nodes, name, together, new Set()));

  return copy === "" ? undefined : copy;
}

// `scoped` holds the classes of `together` that the roots of the `@scope` rules around `nodes` name.
function copiedFor(
  nodes: readonly Node[],
  name: string,
  together: readonly string[],
  scoped: ReadonlySet<string>,
): Node[] {
  const names = new Set(together);
  // Whether a selector that names `named` comes with `name`, the last class it and its `@scope` roots name.
  const isOwn = (named: ReadonlySet<string>) => together.findLast((one) => named.has(one) || scoped.has(one)) === name;

  return nodes.flatMap((node): Node[] => {
    if (node.kind === "group") {
      // A `&` in an `@scope` root is the outer scoping root, as in a rule's selector.
      const scope = /^\s*@scope(?![\w-])/i.test(node.prelude)
        ? nestScope(replaceAmpersand(node.prelude, ":scope"), names)
        : undefined;
      const children = copiedFor(node.children, name, together, new Set([...scoped, ...(scope?.named ?? [])]));

      return children.length === 0 ? [] : [{ ...node, prelude: scope?.text ?? node.prelude, children }];
    }
    // A selector that holds neither the name nor an escape cannot name the class, so a large file is read quickly.
    if (
      node.kind !== "rule" ||
      (!scoped.has(name) && !node.prelude.includes(name) && !node.prelude.includes("\\")) ||
      hasCompose(serialize(node.children))
    ) {
      return [];
    }

    // A `&` of the file's own, outside any rule, is the scoping root, which `:scope` names without the class's `&`.
    const selectors = nestSelectors(replaceAmpersand(node.prelude, ":scope"), names);
    const kept = selectors.filter((selector) => isOwn(selector.named));

    if (kept.length === 0) {
      return [];
    }

    // Inside an `@scope` whose root names one of them, a list kept whole stays as written.
    return kept.length === selectors.length && scoped.size > 0
      ? [{ ...node, prelude: selectors.map(({ text }) => text).join(",") }]
      : [{ ...node, prelude: kept.map(({ text }) => text.trim()).join(",") }];
  });
}

/* `css` with each rule that comes again later, inside the same at-rules, left out, so it comes once,
   at its last place: the later copy wins every tie the earlier would, so the page does not change. */
function lastCopies(css: string): string {
  const nodes = parse(css);
  // Each rule, statement, and empty at-rule, in order, by its text and the at-rules around it.
  const keys: string[] = [];
  const collect = (list: readonly Node[], around: readonly string[]): void => {
    for (const node of list) {
      if (node.kind === "group" && node.children.length > 0) {
        collect(node.children, [...around, node.prelude.trim()]);
      } else {
        const text = !isBlock(node)
          ? [node.text.trim()]
          : [node.prelude.trim(), node.kind === "group" ? "" : serialize(node.children)];

        keys.push(JSON.stringify([...around, node.kind, ...text]));
      }
    }
  };

  collect(nodes, []);

  const lastAt = new Map(keys.map((key, at) => [key, at]));

  if (lastAt.size === keys.length) {
    return css;
  }

  let at = 0;
  const kept = (list: readonly Node[]): Node[] =>
    list.flatMap((node): Node[] => {
      if (node.kind !== "group" || node.children.length === 0) {
        const index = at++;

        return lastAt.get(keys[index]!) === index ? [node] : [];
      }

      const children = kept(node.children);

      if (children.length === node.children.length && children.every((child, i) => child === node.children[i])) {
        return [node];
      }

      // An at-rule left with whitespace and comments alone goes too.
      return children.some((child) => isBlock(child) || !BLANK.test(child.text)) ? [{ ...node, children }] : [];
    });

  return serialize(kept(nodes));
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

      return node.kind === "rule" ? { ...node, prelude: replaceAmpersand(node.prelude, selector) } : node;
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
