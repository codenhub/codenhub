/* The generator engine: a preset, a package's classes as rules, compiled to
   the source every route reads (docs/internal/design.md, "Presets"). It reads
   no file, so `frisket/browser` takes presets too. */
import { classSelector, isBlock, type Node, parse, purge, serialize } from "../trim.ts";
import { insertByKey, wrapEach, writeClass } from "../write.ts";
import type { Delivery, Source } from "./stylesheet.ts";
import { MAX_VARIANTS } from "./variants.ts";

/** A value a class gives its rule: a name, as `4` in `mt-4`, or an arbitrary one, as `13px` in `w-[13px]`. */
export interface Value {
  readonly kind: "named" | "arbitrary";
  /** The value as the rule reads it: an arbitrary one with each `_` a space, and `\_` an underscore. */
  readonly text: string;
}

/** A class as a preset's rule reads it, as `md:-mt-[13px]`. */
export interface Candidate {
  /** The class as written. */
  readonly name: string;
  /** Its first variant, the outermost, as `md` in `md:hover:mt-4`. */
  readonly variant?: string;
  /** Its variants, outermost first, as `md` and `hover` in `md:hover:mt-4`. */
  readonly variants?: readonly string[];
  /** Whether a `-` starts it after the variant, as in `-mt-4`. */
  readonly negative: boolean;
  /** The root of the rule that writes it, as `mt`; for a static rule, its name. */
  readonly root: string;
  readonly value?: Value;
  /** What follows the last `/` outside brackets, for a rule that takes a modifier, as `50` in `bg-red/50`. */
  readonly modifier?: Value;
}

/**
 * A class with fixed CSS: a declaration list, as `display:flex`, or rules that name the class `&`,
 * as `&{color:red}&:hover{color:blue}`.
 */
export interface StaticRule {
  readonly name: string;
  readonly css: string;
  /** The layer its CSS goes in, one of the preset's `layers`. */
  readonly layer?: string;
  /** Where it sorts in its layer, lowest first. Defaults to its index in `rules`. */
  readonly rank?: number;
}

/**
 * The classes that start with `root`, as `mt-4` and `mt-[13px]` for `mt`, and `root` alone. `write`
 * returns their CSS, as a static rule's, or `undefined` for a value the rule does not take, which
 * leaves the class unclaimed. `""` claims the class and writes nothing.
 */
export interface DynamicRule {
  readonly root: string;
  readonly layer?: string;
  readonly rank?: number;
  /** Whether it takes `-` before the root, as `-mt-4`. */
  readonly negative?: boolean;
  /** Whether it takes an arbitrary value, as `mt-[13px]`, checked before `write` sees it. */
  readonly arbitrary?: boolean;
  /** Whether it takes a modifier after the last `/`, as `bg-red/50`; without it, the `/` is part of the value, as in `w-1/2`. */
  readonly modifier?: boolean;
  write(value: Value | undefined, candidate: Candidate): string | undefined;
}

/** One entry of a preset's `rules`: a class with fixed CSS, or the classes of a root. */
export type Rule = StaticRule | DynamicRule;

/** A stylesheet a preset ships whole, trimmed to the classes found. */
export interface PresetStylesheet {
  readonly css: string;
  /**
   * Where the classes the rules write go: for each layer, the sort key of each node of the
   * stylesheet's top-level `@layer` of that name, or `null` for one a written rule never stops at.
   * Each class goes into one stylesheet with keys, the first with a block of its layer, or else the first.
   * A stylesheet without keys takes none of them.
   */
  readonly keys?: Readonly<Record<string, readonly (number | null)[]>>;
}

/**
 * A package's classes for `frisket`, as `presets: [styles()]` lists it: its rules, which `frisket`
 * writes for each class a project names, and the stylesheets it ships, which `frisket` trims.
 */
export interface Preset {
  /** Named in messages, as `@codenhub/styles`. */
  readonly name: string;
  /**
   * Where its CSS is delivered. Left out, or as `{ replaces: [] }`, its CSS is written with the
   * first stylesheet `stylesheets` lists, as a project's own preset in its configuration is.
   */
  readonly delivery?: Delivery;
  /** Its layers, in order, which the CSS declares first, as `@layer theme,base,components,utilities;`. */
  readonly layers?: readonly string[];
  /**
   * Each variant's CSS by name, with `$s` for the selector and `$b` for the body, as `{ md: "@media (width>=48rem){$s{$b}}" }`.
   * Their order, as JavaScript lists the keys, a whole-number name first, is the order classes with them sort in.
   * A class composed under a variant two presets write differently fails, naming both.
   */
  readonly variants?: Readonly<Record<string, string>>;
  readonly rules?: readonly Rule[];
  /** The values of the custom properties its rules read, by name, written in its first layer when a written rule, or a value written, reads one. */
  readonly theme?: Readonly<Record<string, string>>;
  /** The classes of its stylesheets a page must name to keep, as `md:card`; any other class there always stays. */
  readonly classes?: Iterable<string>;
  /** The stylesheets it ships for `entry`, an import it replaces, or without one, for the stylesheet the command writes. */
  stylesheets?(entry?: string): readonly PresetStylesheet[] | Promise<readonly PresetStylesheet[]>;
  /** Its CSS for `found`, written whole in place of what its rules and stylesheets write, which then only claim. */
  css?(found: ReadonlySet<string>, entry?: string): string | Promise<string>;
  /** Whether `text`, a project file's, is a copy of a file it ships, which names every class it holds. */
  isCopy?(text: string): boolean | Promise<boolean>;
  /**
   * The rules of `name` for `@compose`, with `&` for the class, or `undefined` for a class it does not offer.
   * A class it does not give, or each class without it, composes from the rule that writes it, and the
   * stylesheet that composes it gets the `theme` values the rule reads; with `css`, no class composes.
   */
  compose?(name: string): string | undefined | Promise<string | undefined>;
  /** What the class `name` does, in a few words, which `frisket why` prints. */
  describe?(name: string): string | undefined;
  /** Classes it writes that start with `prefix`, for a hint after a class it does not know, beside its static and stylesheet classes. */
  suggest?(prefix: string): readonly string[];
  /**
   * The sort key of `candidate`, from its rule's `rank`, lowest first. Defaults to the rank for a class without a
   * variant; a class with one sorts after every class without, by its variant's place in `variants`, then by rank;
   * a class under stacked variants after every class under its last variant in `variants` alone, and before the next.
   */
  sort?(candidate: Candidate, rank: number): number;
}

interface Written {
  readonly candidate: Candidate;
  // What the rule wrote, with `&` for the class, and the CSS of the class.
  readonly raw: string;
  readonly css: string;
  readonly layer: string | undefined;
  readonly key: number;
}

interface Compiled {
  readonly statics: ReadonlyMap<string, { readonly rule: StaticRule; readonly rank: number }>;
  readonly roots: ReadonlyMap<string, readonly { readonly rule: DynamicRule; readonly rank: number }[]>;
  readonly stride: number;
  readonly classes: ReadonlySet<string>;
}

// CSS reads `var( --a )` and `VAR(--a)` as `var(--a)`.
const VAR = /var\(\s*(--[\w-]+)/gi;

/**
 * The source `preset` compiles to. Its fields are read and checked the first time they are needed,
 * so a package can read its tables lazily.
 *
 * @throws {Error} When `css` is given beside `stylesheets`.
 */
export function presetSource(preset: Preset): Source {
  const { name } = preset;

  if (preset.css !== undefined && preset.stylesheets !== undefined) {
    throw new Error(`${name} has both css and stylesheets; css writes all of its CSS, so give one of them.`);
  }

  const variantNames = Object.keys(preset.variants ?? {});
  const resolved = new Map<string, Written | null>();
  const parsed = new Map<string, readonly Node[]>();
  let compiled: Compiled | undefined;

  const tables = (): Compiled => (compiled ??= compile(preset));
  const resolve = (word: string): Written | undefined => {
    let written = resolved.get(word);

    if (written === undefined) {
      written = resolveWith(word, tables(), preset, variantNames) ?? null;
      resolved.set(word, written);
    }

    return written ?? undefined;
  };

  // Each written rule of `found`, sorted.
  const writtenOf = (found: ReadonlySet<string>): Written[] =>
    [...found]
      .flatMap((word) => resolve(word) ?? [])
      .filter((written) => written.css !== "")
      .toSorted((a, b) => a.key - b.key || compareNames(a.candidate.name, b.candidate.name));

  const source: Source = {
    name,
    delivery: preset.delivery ?? { replaces: [] },
    ...(preset.variants !== undefined && { variants: preset.variants }),
    isClass: (word) => tables().classes.has(word) || resolve(word) !== undefined,
    ...(preset.isCopy !== undefined && { isCopy: (text: string) => preset.isCopy!(text) }),
    async css(found, entry) {
      if (preset.css !== undefined) {
        return preset.css(found, entry);
      }

      const written = writtenOf(found);
      const sheets = (await preset.stylesheets?.(entry)) ?? [];

      if (!Array.isArray(sheets)) {
        throw new TypeError(`${name}: stylesheets() returned no list of stylesheets.`);
      }

      const { classes } = tables();
      const used = { has: (one: string) => found.has(one) || !classes.has(one) };
      const trees = sheets.map((sheet: PresetStylesheet, index) => {
        if (typeof sheet?.css !== "string") {
          throw new TypeError(`${name}: stylesheet ${index + 1} has no css.`);
        }

        let tree = parsed.get(sheet.css);

        if (tree === undefined) {
          tree = parse(sheet.css);
          parsed.set(sheet.css, tree);
        }

        return tree;
      });
      /* Each rule goes into one stylesheet with keys, the first that holds its layer, or else the
         first, and the theme values into the first that holds the first layer, or else the first. */
      const keyed = sheets.flatMap((sheet: PresetStylesheet, index) => (sheet.keys === undefined ? [] : [index]));
      const into = (layer: string | undefined): number | undefined =>
        keyed.find((index) => layer !== undefined && layerIn(trees[index]!, layer) !== undefined) ?? keyed[0];
      const first = preset.layers?.[0];
      const themed = into(first);
      // A value any of them declares for the page is not written again.
      const declared = new Set(first === undefined ? [] : trees.flatMap((tree) => [...declaredIn(tree, first)]));
      const theme = themed === undefined ? "" : themeOf(written, preset, declared);
      const css = sheets
        .map((sheet: PresetStylesheet, index) => {
          const tree = trees[index]!;
          const own = written.filter(({ layer }) => into(layer) === index);

          return serialize(
            purge(
              sheet.keys === undefined
                ? tree
                : withWritten(tree, sheet.keys, own, index === themed ? theme : "", preset),
              used,
            ),
          );
        })
        .join("");

      // With stylesheets, the rules go in those with keys; without, after the theme values they read.
      return withLayerOrder(preset.stylesheets === undefined ? laidOut(written, preset) : css, preset.layers);
    },
    async compose(one) {
      // The preset's own compose answers first; a class it does not give composes from its rule.
      const own: unknown = await preset.compose?.(one);

      if (own !== undefined) {
        return own as string;
      }

      const written = resolve(one);

      // A class under a variant is composed as `@compose md:flex`, which wraps the class's rules.
      if (written === undefined || written.css === "" || written.candidate.variant !== undefined) {
        return undefined;
      }

      // A brace in a string, as `content:'{'`, opens no rule.
      const css = written.raw.includes("{") && parse(written.raw).some(isBlock) ? written.raw : `&{${written.raw}}`;

      return written.layer === undefined ? css : `@layer ${written.layer}{${css}}`;
    },
    /* The theme values the rules composed read, as a page that names the classes gets them, so a
       composed class reads them on a page that names none; none for a class the preset's own
       `compose` gives, which answers for it, nor for a preset with `css`. */
    async themeOf(composed) {
      if (preset.css !== undefined) {
        return "";
      }

      const fromRules = await Promise.all(
        composed.map(async (one) => (preset.compose === undefined || (await preset.compose(one)) === undefined) && one),
      );
      const written = fromRules.flatMap((one) => (one === false ? [] : (resolve(one) ?? [])));
      const first = preset.layers?.[0];
      const sheets = written.length === 0 ? [] : ((await preset.stylesheets?.()) ?? []);
      const declared = new Set(
        first === undefined || !Array.isArray(sheets)
          ? []
          : sheets.flatMap((sheet: PresetStylesheet) =>
              typeof sheet?.css === "string" ? [...declaredIn(parse(sheet.css), first)] : [],
            ),
      );
      const theme = themeOf(written, preset, declared);

      return theme === "" ? "" : first === undefined ? `:root{${theme}}` : `@layer ${first}{:root{${theme}}}`;
    },
    writesWhole(one) {
      return preset.css !== undefined && resolve(one) !== undefined;
    },
    describe(one) {
      const said = preset.describe?.(one);

      if (said !== undefined) {
        return said;
      }

      // A class under variants, by its class and variants, as `margin-top: 1rem, under md, then hover`.
      const variants = resolve(one)?.candidate.variants;

      if (variants === undefined) {
        return undefined;
      }

      const plain = one.slice(variants.join(":").length + 1);

      return `${preset.describe?.(plain) ?? plain}, under ${variants.join(", then ")}`;
    },
    suggest(prefix) {
      const { statics, classes } = tables();
      const known = [...statics.keys(), ...classes].filter((one) => one.startsWith(prefix));

      return [...new Set([...known, ...(preset.suggest?.(prefix) ?? [])])];
    },
  };

  return source;
}

// The rules and classes of `preset`, checked.
function compile(preset: Preset): Compiled {
  const { name } = preset;
  const rules: unknown = preset.rules ?? [];

  if (!Array.isArray(rules)) {
    throw new TypeError(`${name}: rules is not a list of rules.`);
  }

  const statics = new Map<string, { rule: StaticRule; rank: number }>();
  const roots = new Map<string, { rule: DynamicRule; rank: number }[]>();
  let stride = 0;

  rules.forEach((rule: Partial<StaticRule & DynamicRule> | undefined, index) => {
    const rank = rule?.rank ?? index;

    if (typeof rank !== "number" || !Number.isFinite(rank)) {
      throw new TypeError(`${name}: rule ${index + 1} has a rank that is not a number.`);
    }
    if (rule?.layer !== undefined && !(preset.layers ?? []).includes(rule.layer)) {
      throw new Error(`${name}: rule ${index + 1} goes in the layer ${rule.layer}, which is not one of its layers.`);
    }
    if (typeof rule?.name === "string" && typeof rule.css === "string") {
      statics.set(rule.name, { rule: rule as StaticRule, rank });
    } else if (typeof rule?.root === "string" && rule.root !== "" && typeof rule.write === "function") {
      roots.set(rule.root, [...(roots.get(rule.root) ?? []), { rule: rule as DynamicRule, rank }]);
    } else {
      throw new TypeError(
        `${name}: rule ${index + 1} is neither { name, css } nor { root, write }; give it one of the two.`,
      );
    }
    stride = Math.max(stride, rank + 1);
  });

  const classes = preset.classes ?? [];

  if (typeof classes === "string" || typeof (classes as Iterable<string>)[Symbol.iterator] !== "function") {
    throw new TypeError(`${name}: classes is not a list of class names.`);
  }

  return { statics, roots, stride, classes: classes instanceof Set ? classes : new Set(classes) };
}

// What `word` writes, when it is a class of one of the preset's rules.
function resolveWith(
  word: string,
  { statics, roots, stride }: Compiled,
  preset: Preset,
  variantNames: readonly string[],
): Written | undefined {
  const split = variantNames.length === 0 ? { variants: [], rest: word } : variantsOf(word, preset.variants!);

  if (split === undefined) {
    return undefined;
  }

  const { variants, rest } = split;
  const variant = variants[0];
  const stack = variants.length === 0 ? {} : { variant: variant!, variants };
  const written = (candidate: Candidate, css: unknown, rule: Rule, rank: number): Written | undefined => {
    if (css === undefined) {
      return undefined;
    }
    if (typeof css !== "string") {
      throw new TypeError(`${preset.name}: the rule for ${word} wrote no string.`);
    }

    const key =
      preset.sort?.(candidate, rank) ??
      keyOf(
        variants.map((one) => variantNames.indexOf(one)),
        stride,
        rank,
      );
    const templates = variants.map((one) => preset.variants![one]!);

    return {
      candidate,
      raw: css,
      css:
        css === ""
          ? ""
          : templates.length > 1
            ? wrapEach(word, writeClass(word, css), classSelector(word), templates)
            : writeClass(word, css, templates[0]),
      layer: rule.layer,
      key,
    };
  };
  const fixed = statics.get(rest);

  if (fixed !== undefined) {
    const candidate = { name: word, ...stack, negative: false, root: rest };

    return written(candidate, fixed.rule.css, fixed.rule, fixed.rank);
  }

  const negative = rest.startsWith("-");
  const unsigned = negative ? rest.slice(1) : rest;
  const bracket = unsigned.indexOf("[");
  const head = bracket === -1 ? unsigned : unsigned.slice(0, bracket);

  // The longest root first: the whole word, then before each `-` ahead of any bracket, as `mt-x-4` reads `mt-x`, then `mt`.
  const ends = [unsigned.length];

  for (let at = head.lastIndexOf("-"); at > 0; at = head.lastIndexOf("-", at - 1)) {
    ends.push(at);
  }
  for (const end of ends) {
    const root = unsigned.slice(0, end);

    for (const { rule, rank } of roots.get(root) ?? []) {
      if (negative && rule.negative !== true) {
        continue;
      }

      const parts: { value?: Value; modifier?: Value } | undefined =
        end === unsigned.length ? {} : valueOf(unsigned.slice(end + 1), rule);

      if (parts === undefined) {
        continue;
      }

      const candidate: Candidate = {
        name: word,
        ...stack,
        negative,
        root,
        ...(parts.value !== undefined && { value: parts.value }),
        ...(parts.modifier !== undefined && { modifier: parts.modifier }),
      };
      const result = written(candidate, rule.write(parts.value, candidate), rule, rank);

      if (result !== undefined) {
        return result;
      }
    }
  }

  return undefined;
}

/* The variants of `word`, outermost first, and the class after them: the text before each `:`
   outside brackets and parentheses, each in `table`, none twice, and at most `MAX_VARIANTS`, or
   `undefined`, so the word is not the preset's. */
function variantsOf(
  word: string,
  table: Readonly<Record<string, string>>,
): { variants: string[]; rest: string } | undefined {
  const variants: string[] = [];
  let rest = word;

  for (let colon = topIndex(rest, ":"); colon !== -1; colon = topIndex(rest, ":")) {
    const variant = rest.slice(0, colon);

    if (!Object.hasOwn(table, variant) || variants.includes(variant) || variants.length === MAX_VARIANTS) {
      return undefined;
    }
    variants.push(variant);
    rest = rest.slice(colon + 1);
  }

  return { variants, rest };
}

/* The sort key of a class under the variants at `indices` in `variants`, from its rule's rank, as
   Tailwind CSS v4 sorts by the variants' places as the bits of a number: a class without one by
   its rank, a class under one at `(index + 1) × stride + rank`, the key `@codenhub/styles` sorted
   by before 0.8, and a stack after every class under its highest variant alone and before the
   next, by its other variants' bits, then by rank, in the last unit of that range. */
function keyOf(indices: readonly number[], stride: number, rank: number): number {
  if (indices.length < 2) {
    return ((indices[0] ?? -1) + 1) * stride + rank;
  }

  const highest = Math.max(...indices);
  const lower = indices.reduce((bits, index) => (index === highest ? bits : bits + 2 ** index), 0);

  return (highest + 2) * stride - 1 + (lower * stride + rank + 1) / (2 ** highest * stride + 1);
}

// The value and modifier in `text`, what follows a root's `-`, as the rule takes them.
function valueOf(text: string, rule: DynamicRule): { value: Value; modifier?: Value } | undefined {
  const slash = rule.modifier === true ? lastTopIndex(text, "/") : -1;
  const value = valueFrom(slash === -1 ? text : text.slice(0, slash), rule);

  if (value === undefined) {
    return undefined;
  }
  if (slash === -1) {
    return { value };
  }

  const modifier = valueFrom(text.slice(slash + 1), rule);

  return modifier === undefined ? undefined : { value, modifier };
}

function valueFrom(text: string, rule: DynamicRule): Value | undefined {
  if (text === "") {
    return undefined;
  }
  if (!text.startsWith("[")) {
    return text.includes("[") || text.includes("]") ? undefined : { kind: "named", text };
  }
  if (rule.arbitrary !== true || !text.endsWith("]")) {
    return undefined;
  }

  const arbitrary = arbitraryValue(text.slice(1, -1));

  return arbitrary === undefined ? undefined : { kind: "arbitrary", text: arbitrary };
}

/**
 * The text of an arbitrary value, as between the brackets of `w-[calc(100%_-_2rem)]`, with each `_` a
 * space and `\_` an underscore, or `undefined` when it could end the declaration, the rule, or the
 * `<style>` it is written in: empty, with a `;`, `{`, or `}` outside a string, brackets, parentheses,
 * or quotes that do not pair, a comment, `</`, `<!--`, `-->`, or `--!>`, a control character, or a
 * backslash that escapes nothing.
 */
export function arbitraryValue(text: string): string | undefined {
  // oxlint-disable-next-line no-control-regex -- a control character is what it refuses
  if (text === "" || /[\u0000-\u001f\u007f]|\/\*|\*\/|<\/|<!--|--!?>/.test(text)) {
    return undefined;
  }

  const open: string[] = [];
  let quote: string | undefined;

  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;

    if (char === "\\") {
      if (at === text.length - 1) {
        return undefined;
      }
      at += 1;
    } else if (quote !== undefined) {
      quote = char === quote ? undefined : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ";" || char === "{" || char === "}") {
      return undefined;
    } else if (char === "(" || char === "[") {
      open.push(char === "(" ? ")" : "]");
    } else if ((char === ")" || char === "]") && open.pop() !== char) {
      return undefined;
    }
  }
  if (quote !== undefined || open.length > 0) {
    return undefined;
  }

  return withMathSpaces(text.replaceAll(/\\_|_/g, (match) => (match === "_" ? " " : "_")));
}

// The CSS math functions, whose `+` and `-` need a space on each side, as Tailwind CSS v4 lists them.
const MATH = new Set([
  "calc",
  "min",
  "max",
  "clamp",
  "mod",
  "rem",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "pow",
  "sqrt",
  "hypot",
  "log",
  "exp",
  "round",
]);

/* `text` with a space each side of each `+` and `-` that is an operator of a math function, as
   Tailwind CSS v4 writes them, since `calc(100%-1rem)` is invalid CSS: directly inside one, or
   in parentheses that are, not inside another function, as `var(--a-b)`, or a string. A sign,
   after `(`, `,`, or another operator, and an exponent, as `1e-3`, stay as written. */
function withMathSpaces(text: string): string {
  if (!text.includes("(")) {
    return text;
  }

  // Whether each parenthesis open around the current character is a math function's, innermost first.
  const math: boolean[] = [];
  let written = "";
  let quote: string | undefined;

  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;

    if (char === "\\") {
      written += text.slice(at, at + 2);
      at += 1;
    } else if (quote !== undefined || char === '"' || char === "'") {
      quote = quote === undefined ? char : char === quote ? undefined : quote;
      written += char;
    } else if (char === "(") {
      const name = /[\w-]*$/
        .exec(written)![0]
        .replace(/^-[a-z]+-/i, "")
        .toLowerCase();

      math.unshift(name === "" ? math[0] === true : MATH.has(name));
      written += char;
    } else if (char === ")") {
      math.shift();
      written += char;
    } else if ((char === "+" || char === "-") && math[0] === true) {
      const before = written.trimEnd();

      // A sign, or an exponent's, stays as written; an operator takes one space each side.
      written = /[(,+*/-]$|\d[eE]$/.test(before) ? written + char : `${before} ${char} `;
    } else if (char === " " && math[0] === true && written.endsWith(" ")) {
      // Two spaces in a row inside a math function, as `_-_` around a sign leaves, are one.
    } else {
      written += char;
    }
  }

  return written;
}

// The first `char` in `text` outside brackets and parentheses, or -1.
function topIndex(text: string, char: string): number {
  let depth = 0;

  for (let at = 0; at < text.length; at += 1) {
    const one = text[at];

    if (one === "[" || one === "(") {
      depth += 1;
    } else if (one === "]" || one === ")") {
      depth -= 1;
    } else if (one === char && depth === 0) {
      return at;
    }
  }

  return -1;
}

// The last `char` in `text` outside brackets and parentheses, or -1.
function lastTopIndex(text: string, char: string): number {
  let depth = 0;

  for (let at = text.length - 1; at >= 0; at -= 1) {
    const one = text[at];

    if (one === "]" || one === ")") {
      depth += 1;
    } else if (one === "[" || one === "(") {
      depth -= 1;
    } else if (one === char && depth === 0) {
      return at;
    }
  }

  return -1;
}

// By code unit, so the order is the same in every locale.
function compareNames(first: string, second: string): number {
  return first < second ? -1 : first > second ? 1 : 0;
}

/* `tree`, a stylesheet with `keys`, with each of `written` in the top-level
   `@layer` its rule names, where `keys` sorts it, and at the end of the layer
   without keys for it, and `theme`, the theme values to write, in its first
   layer's first `:root` rule, or in a new first layer, or
   `:root` without layers, before its other layers when it has none. */
function withWritten(
  tree: readonly Node[],
  keys: Readonly<Record<string, readonly (number | null)[]>>,
  written: readonly Written[],
  theme: string,
  preset: Preset,
): readonly Node[] {
  const first = preset.layers?.[0];

  if (written.length === 0 && theme === "") {
    return tree;
  }

  const byLayer = Map.groupBy(written, ({ layer }) => layer ?? "");
  const placed = new Set<string>();
  let isThemed = theme === "";
  const merged = tree.map((node) => {
    if (node.kind !== "group" || !node.prelude.trim().startsWith("@layer ")) {
      return node;
    }

    const layer = node.prelude.trim().slice("@layer ".length).trim();
    let children = node.children;
    const rules = byLayer.get(layer);

    if (rules !== undefined) {
      placed.add(layer);
      children = mergeRules(children, keys[layer], rules, preset.name, layer);
    }
    if (layer === first && !isThemed) {
      isThemed = true;
      children = withTheme(children, theme);
    }

    return children === node.children ? node : { ...node, children };
  });
  if (!isThemed) {
    const at = merged.findIndex((node) => node.kind === "group" && node.prelude.trim().startsWith("@layer "));

    const css = first === undefined ? `:root{${theme}}` : `@layer ${first}{:root{${theme}}}`;

    merged.splice(at === -1 ? merged.length : at, 0, ...parse(css));
  }

  const rest = [...byLayer].filter(([layer]) => !placed.has(layer));

  return [
    ...merged,
    ...rest.flatMap(([layer, rules]) => parse(layer === "" ? cssOf(rules) : `@layer ${layer}{${cssOf(rules)}}`)),
  ];
}

function mergeRules(
  children: readonly Node[],
  keys: readonly (number | null)[] | undefined,
  rules: readonly Written[],
  name: string,
  layer: string,
): Node[] {
  if (keys === undefined) {
    return [...children, ...parse(cssOf(rules))];
  }
  if (keys.length !== children.length) {
    throw new RangeError(
      `${name}: ${keys.length} sort keys for the ${children.length} rules of its stylesheet's @layer ${layer}.`,
    );
  }

  return insertByKey(children, keys, rules);
}

const cssOf = (rules: readonly Written[]): string => rules.map(({ css }) => css).join("");

// The custom properties declared in each top-level `@layer` named `layer`.
function declaredIn(tree: readonly Node[], layer: string): Set<string> {
  const declared = new Set<string>();

  // Only a `:root` of the layer declares a value for the page, not one a selector or condition scopes.
  for (const group of tree) {
    if (group.kind === "group" && group.prelude.trim() === `@layer ${layer}`) {
      for (const rule of group.children) {
        if (isRoot(rule)) {
          for (const node of rule.children) {
            if (node.kind === "declaration") {
              declared.add(node.text.slice(0, node.text.indexOf(":")).trim());
            }
          }
        }
      }
    }
  }

  return declared;
}

/* The theme values `written` reads that are not in `declared`, and those the values written read
   in turn, as `--brand:var(--blue)` reads `--blue`, as declarations, in the theme's order. */
function themeOf(written: readonly Written[], preset: Preset, declared: ReadonlySet<string>): string {
  const theme = preset.theme ?? {};
  const read = new Set(written.flatMap(({ raw }) => [...raw.matchAll(VAR)].map((match) => match[1]!)));

  // A set visits what is added while it is iterated, and adds each name once, so a cycle ends.
  for (const property of read) {
    if (!declared.has(property) && Object.hasOwn(theme, property)) {
      for (const match of theme[property]!.matchAll(VAR)) {
        read.add(match[1]!);
      }
    }
  }

  return Object.entries(theme)
    .filter(([property]) => read.has(property) && !declared.has(property))
    .map(([property, value]) => `${property}:${value}`)
    .join(";");
}

// The theme values in the layer's first `:root`, after its own, or in a new one at its end.
function isRoot(node: Node): node is Extract<Node, { kind: "rule" }> {
  return node.kind === "rule" && node.prelude.trim() === ":root";
}

// The top-level `@layer` block of `tree` named `layer`, if it has one.
function layerIn(tree: readonly Node[], layer: string): Node | undefined {
  return tree.find((node) => node.kind === "group" && node.prelude.trim() === `@layer ${layer}`);
}

function withTheme(children: readonly Node[], declarations: string): Node[] {
  const first = children.findIndex(isRoot);

  if (first === -1) {
    return [...children, ...parse(`:root{${declarations}}`)];
  }

  return children.map((child, index) => {
    if (index !== first || !isRoot(child)) {
      return child;
    }

    const body = serialize(child.children);

    return parse(`${child.prelude}{${body === "" ? declarations : `${body};${declarations}`}}`)[0]!;
  });
}

/* The written rules without a stylesheet to go in: the theme values they read
   in the first layer, then each layer's rules in the order of `layers`, then
   the rules of no layer. */
function laidOut(written: readonly Written[], preset: Preset): string {
  if (written.length === 0) {
    return "";
  }

  const byLayer = Map.groupBy(written, ({ layer }) => layer ?? "");
  const theme = themeOf(written, preset, new Set());
  const first = preset.layers?.[0];
  let css = "";

  if (theme !== "") {
    css += first === undefined ? `:root{${theme}}` : `@layer ${first}{:root{${theme}}}`;
  }
  for (const layer of preset.layers ?? []) {
    const rules = byLayer.get(layer);

    if (rules !== undefined) {
      css += `@layer ${layer}{${cssOf(rules)}}`;
    }
  }

  return css + cssOf(byLayer.get("") ?? []);
}

/* The order of `layers`, after the stylesheet's head comments, so it holds
   whichever stylesheet a page loads first, even when the trim leaves a layer
   out. */
function withLayerOrder(css: string, layers: readonly string[] | undefined): string {
  if (layers === undefined || layers.length === 0) {
    return css;
  }

  let head = 0;

  while (css.startsWith("/*!", head)) {
    const end = css.indexOf("*/", head);

    if (end === -1) {
      break;
    }
    head = end + 2;
    if (css[head] === "\n") {
      head += 1;
    }
  }

  return `${css.slice(0, head)}@layer ${layers.join(",")};${css.slice(head)}`;
}
