/* The `dropUnreferenced` option: custom properties, `@property`, `@keyframes`, and
   `@font-face` rules that nothing reads, judged across every stylesheet a
   build writes and the project's own files. Something is read when a file
   mentions it, or when CSS that stays uses it: `var(--a)` keeps `--a`, and
   `--a: var(--b)` then keeps `--b`, so the judging repeats until nothing more
   stays. A file's mention is any occurrence, so a word in prose keeps a
   keyframes rule of that name: a kept rule costs bytes, a dropped one breaks a
   page with no error. */
import { type AtRule, findTop, isBlock, type Leaf, type Node, parse, serialize, splitTop } from "./syntax/index.ts";
import { nextSignificant, Token, Tokenizer, unescapeIdent } from "./syntax/tokens.ts";

/**
 * A kind of CSS `dropUnreferenced` can drop: `"property"` for custom properties and `@property`
 * rules, `"keyframes"` for `@keyframes` rules, and `"font-face"` for `@font-face` rules.
 */
export type UnreferencedKind = "property" | "keyframes" | "font-face";

/** Every kind, in the order the report counts them, which `dropUnreferenced: true` drops. */
export const UNREFERENCED_KINDS: readonly UnreferencedKind[] = ["property", "keyframes", "font-face"];

/** What a build left out, by kind and name, as `{ kind: "keyframes", name: "spin" }`. */
export interface Dropped {
  readonly kind: UnreferencedKind;
  readonly name: string;
}

/** The kinds a checked `dropUnreferenced` option drops: all for `true`, none for `false` or none given. */
export function kindsOf(option: boolean | readonly UnreferencedKind[] | undefined): ReadonlySet<UnreferencedKind> {
  return new Set(option === true ? UNREFERENCED_KINDS : option === false || option === undefined ? [] : option);
}

// A custom property's name, as `--brand-500`, and a word, as `spin` or `sans`.
const PROPERTY = /--(?:[\w-]|\\.|\P{ASCII})+/gu;
const WORD = /(?:[\w-]|\\.|\P{ASCII})+/gu;
const KEYFRAMES = /^@(?:-[a-z]+-)?keyframes$/i;

/**
 * The names `text` mentions, marked as {@link Shown} marks them: each custom property as
 * `--name`, and each word, in lowercase, as `~word`.
 */
export function mentionsIn(text: string, names = new Set<string>()): Set<string> {
  // `match` gives the strings alone, a quarter faster than an array for each of a page's hundreds of words.
  for (const property of text.match(PROPERTY) ?? []) {
    names.add(property);
  }
  for (const word of text.match(WORD) ?? []) {
    names.add(`~${word.toLowerCase()}`);
  }

  return names;
}

// A stylesheet can escape even the leading dashes of a custom property. Decode
// before matching words, but keep each escaped identifier whole for var().
function cssProperties(text: string): string[] {
  if (!text.includes("\\")) {
    return text.match(PROPERTY) ?? [];
  }
  const properties: string[] = [];
  const tokens = new Tokenizer(text);

  while (tokens.next() !== Token.eof) {
    if (tokens.type === Token.ident) {
      const name = text.slice(tokens.start, tokens.end);

      if (unescapeIdent(name).startsWith("--")) {
        properties.push(name);
      }
    }
  }

  return properties;
}

function decodedCss(text: string, properties: Set<string>): string {
  if (!text.includes("\\")) {
    return text;
  }
  for (const property of cssProperties(text)) {
    properties.add(unescapeIdent(property));
  }

  return unescapeIdent(text);
}

export function mentionsInCss(text: string, names = new Set<string>()): Set<string> {
  return mentionsIn(decodedCss(text, names), names);
}

/** What `dropUnreferenced` asks a project's names: whether something mentions a custom property, or a word. */
export interface Mentioned {
  /** Whether `name`, marked as {@link mentionsIn} marks it, is mentioned. */
  has(name: string): boolean;
  /** Told the words, in lower case, `has` will be asked about, as `~word`, before it is, so it can look for them together. */
  ask?(words: Iterable<string>): void;
}

/* Whether a code unit is one `WORD` takes without a backslash, as `[\w-]`
   or any non-ASCII unit, given text in lower case. */
function isWordUnit(unit: number): boolean {
  return (unit >= 97 && unit <= 122) || (unit >= 48 && unit <= 57) || unit === 45 || unit === 95 || unit > 127;
}

// The units `isWordUnit` takes, in a character class.
const WORD_UNITS = String.raw`a-z0-9_\-\u0080-\uffff`;
// How many words one search holds, far below the size a regular expression may compile to.
const WORDS_IN_A_SEARCH = 256;

/**
 * A search for several words at once, each in lower case, made once and run on each file.
 * One regular expression of them all passes a file's text about as fast as a search for one,
 * so a stylesheet of many keyframes names is not a pass over every file for each.
 */
export interface WordSearch {
  readonly words: ReadonlySet<string>;
  // In plain text, a word is a longest run of the units `WORD` takes, so the others are never found.
  readonly patterns: readonly RegExp[];
}

export function wordSearch(words: Iterable<string>): WordSearch {
  const all = new Set(words);
  const plain = [...all].filter((word) => word !== "" && [...word].every((char) => isWordUnit(char.charCodeAt(0))));
  const patterns: RegExp[] = [];

  for (let start = 0; start < plain.length; start += WORDS_IN_A_SEARCH) {
    // Every unit of these words is a letter, a digit, `_`, `-`, or past ASCII, none of them special.
    const alternatives = plain.slice(start, start + WORDS_IN_A_SEARCH).join("|");

    patterns.push(new RegExp(`(?<![${WORD_UNITS}])(?:${alternatives})(?![${WORD_UNITS}])`, "g"));
  }

  return { words: all, patterns };
}

/**
 * What one file mentions, as {@link mentionsIn} marks it, kept as the file's text in lower case
 * and read for a word only when `dropUnreferenced` asks about it. A stylesheet defines a handful
 * of keyframes names and font families, so asking the text for each is cheaper than making a
 * string of each of a file's words, which most builds never ask about. What it holds depends on
 * the text alone, so a scan's record of a file holds whatever the stylesheets come to define.
 */
export class Mentions {
  /** The custom properties the text mentions. */
  readonly properties: ReadonlySet<string>;
  // The text in lower case, or as written when lowering it whole could differ from lowering each word.
  readonly #text: string;
  readonly #isLowered: boolean;
  // Whether a word is found in `#text` by the units around it: lowered, and with no backslash to escape one.
  readonly #isPlain: boolean;
  #names: ReadonlySet<string> | undefined;

  constructor(text: string, options: { isStylesheet?: boolean } = {}) {
    const properties = new Set<string>();
    const words = options.isStylesheet === true ? decodedCss(text, properties) : text;

    if (words.includes("--")) {
      for (const property of words.match(PROPERTY) ?? []) {
        properties.add(property);
      }
    }
    this.properties = properties;
    /* Lowering the whole text lowers each word as lowering it alone does, but
       for a capital sigma, which lowers by what stands after the word. */
    this.#isLowered = !words.includes("\u03a3");
    this.#text = this.#isLowered ? words.toLowerCase() : words;
    this.#isPlain = this.#isLowered && !words.includes("\\");
  }

  /** Every name the text mentions, as {@link mentionsIn} gives them. */
  names(): ReadonlySet<string> {
    if (this.#names === undefined) {
      if (this.#isLowered) {
        const names = new Set(this.properties);

        for (const word of this.#text.match(WORD) ?? []) {
          names.add(`~${word}`);
        }
        this.#names = names;
      } else {
        this.#names = mentionsIn(this.#text, new Set(this.properties));
      }
    }

    return this.#names;
  }

  /** The words of `search` the text mentions as one of its words, each as often as it does. */
  wordsOf(search: WordSearch): string[] {
    if (!this.#isPlain || this.#names !== undefined) {
      const names = this.names();

      return [...search.words].filter((word) => names.has(`~${word}`));
    }

    return search.patterns.flatMap((pattern) => this.#text.match(pattern) ?? []);
  }
}

/** What several files mention together, each asked only about what `dropUnreferenced` asks. */
export class MentionIndex implements Mentioned {
  readonly #files: readonly (readonly [file: string, mentions: Mentions])[];
  readonly #isCounted: (file: string) => boolean;
  readonly #counted = new Map<string, boolean>();
  readonly #words = new Map<string, boolean>();
  #properties: Set<string> | undefined;

  /** `isCounted` tells whether a file's mentions count, asked only of a file that holds one asked about. */
  constructor(
    files: readonly (readonly [file: string, mentions: Mentions])[],
    isCounted: (file: string) => boolean = () => true,
  ) {
    this.#files = files;
    this.#isCounted = isCounted;
  }

  #counts(file: string): boolean {
    let isCounted = this.#counted.get(file);

    if (isCounted === undefined) {
      isCounted = this.#isCounted(file);
      this.#counted.set(file, isCounted);
    }

    return isCounted;
  }

  /* Looks for every word not yet looked for in each file in turn, and stops
     looking for one once a file that counts mentions it, so a common word is
     found in the first files and a word nothing mentions costs one pass. */
  ask(words: Iterable<string>): void {
    const pending = new Set([...words].filter((word) => !this.#words.has(word)));
    let search = wordSearch(pending);

    for (const [file, mentions] of this.#files) {
      if (pending.size === 0) {
        break;
      }

      const found = mentions.wordsOf(search);

      if (found.length > 0 && this.#counts(file)) {
        for (const word of found) {
          this.#words.set(word, true);
          pending.delete(word);
        }
        search = wordSearch(pending);
      }
    }
    for (const word of pending) {
      this.#words.set(word, false);
    }
  }

  has(name: string): boolean {
    if (name.startsWith("~")) {
      const word = name.slice(1);

      if (!this.#words.has(word)) {
        this.ask([word]);
      }

      return this.#words.get(word)!;
    }
    if (this.#properties === undefined) {
      this.#properties = new Set();
      for (const [file, mentions] of this.#files) {
        if (mentions.properties.size > 0 && this.#counts(file)) {
          for (const property of mentions.properties) {
            this.#properties.add(property);
          }
        }
      }
    }

    return this.#properties.has(name);
  }
}

// One declaration: the custom property it declares, if any, and its value.
interface Declaration {
  readonly property: string | undefined;
  readonly value: string;
  // The `@keyframes` it sits in, which reads it only while that rule stays.
  readonly keyframes: string | undefined;
}

interface Found {
  readonly declarations: Declaration[];
  readonly keyframes: Set<string>;
  readonly fonts: Set<string>;
  readonly properties: Set<string>;
}

interface Protection {
  readonly marked: ReadonlySet<Node>;
  readonly pinned: Found;
  readonly emptied: Set<Node> | undefined;
}

/**
 * `sheets` without what nothing reads, and what was dropped. `names` holds what the project's
 * files and the `keep` option mention, marked as {@link mentionsIn} marks them, `patterns`
 * keeps each custom property, keyframes name, or font family it matches, and a kind missing
 * from `kinds` all stays.
 */
export function dropUnreferenced(
  sheets: readonly string[],
  names: Mentioned,
  patterns: readonly RegExp[],
  kinds: ReadonlySet<UnreferencedKind> = new Set(UNREFERENCED_KINDS),
): { sheets: string[]; dropped: Dropped[] } {
  const { trees, dropped } = dropUnreferencedIn(
    sheets.map((css) => parse(css)),
    names,
    patterns,
    kinds,
  );

  return { sheets: dropped.length === 0 ? [...sheets] : trees.map((tree) => serialize(tree)), dropped };
}

/** {@link dropUnreferenced} of stylesheets read into trees, each given back as it was when nothing is dropped. */
export function dropUnreferencedIn(
  trees: readonly (readonly Node[])[],
  names: Mentioned,
  patterns: readonly RegExp[],
  kinds: ReadonlySet<UnreferencedKind> = new Set(UNREFERENCED_KINDS),
  { marked = new Set(), emptied }: { marked?: ReadonlySet<Node>; emptied?: Set<Node> } = {},
): { trees: (readonly Node[])[]; dropped: Dropped[] } {
  // Marked rules keep their own names and read other rules in the same pass as the rest of the CSS.
  const declarations: Declaration[] = [];
  const pinned: Found = { declarations, keyframes: new Set(), fonts: new Set(), properties: new Set() };
  const found: Found = { declarations, keyframes: new Set(), fonts: new Set(), properties: new Set() };
  const protection = { marked, pinned, emptied };

  for (const tree of trees) {
    collect(tree, found, protection);
  }
  names.ask?.([
    ...(kinds.has("keyframes") ? [...found.keyframes].flatMap((name) => name.toLowerCase().match(WORD) ?? []) : []),
    ...(kinds.has("font-face") ? [...found.fonts].flatMap((family) => family.toLowerCase().match(WORD) ?? []) : []),
  ]);

  const kept = keptOf(found, names, patterns, kinds, protection);
  const dropped: Dropped[] = [
    ...[...found.properties]
      .filter((name) => !kept.isProperty(name))
      .map((name) => ({ kind: "property" as const, name })),
    ...[...found.keyframes]
      .filter((name) => !kept.isKeyframes(name))
      .map((name) => ({ kind: "keyframes" as const, name })),
    ...[...found.fonts].filter((name) => !kept.isFont(name)).map((name) => ({ kind: "font-face" as const, name })),
  ];

  return { trees: dropped.length === 0 ? [...trees] : trees.map((tree) => without(tree, kept)), dropped };
}

interface Kept {
  readonly marked: ReadonlySet<Node>;
  readonly emptied: Set<Node> | undefined;
  isProperty(name: string): boolean;
  isKeyframes(name: string): boolean;
  isFont(family: string): boolean;
}

// What stays, grown from what the files mention until no kept declaration reads anything more.
function keptOf(
  found: Found,
  names: Mentioned,
  patterns: readonly RegExp[],
  kinds: ReadonlySet<UnreferencedKind>,
  { marked, pinned, emptied }: Protection,
): Kept {
  // What kept CSS reads, beside `names`, which holds a word of every file a project has and is asked rather than copied.
  const properties = new Set<string>();
  const words = new Set<string>();
  const isWord = (word: string): boolean => words.has(word) || names.has(`~${word}`);
  const isMatched = (name: string): boolean => patterns.some((pattern) => pattern.test(name));
  // A quoted keyframes name, like a font family, can take several words.
  const isNamed = (name: string): boolean => isMatched(name) || (name.toLowerCase().match(WORD) ?? []).every(isWord);
  const kept: Kept = {
    marked,
    emptied,
    isProperty: (name) =>
      !kinds.has("property") ||
      pinned.properties.has(name) ||
      properties.has(name) ||
      names.has(name) ||
      isMatched(name),
    isKeyframes: (name) => !kinds.has("keyframes") || pinned.keyframes.has(name) || isNamed(name),
    isFont: (family) => !kinds.has("font-face") || pinned.fonts.has(family) || isNamed(family),
  };
  const read = new Set<Declaration>();
  let isGrowing = true;

  while (isGrowing) {
    isGrowing = false;
    for (const declaration of found.declarations) {
      const isLive =
        !read.has(declaration) &&
        (declaration.property === undefined || kept.isProperty(declaration.property)) &&
        (declaration.keyframes === undefined || kept.isKeyframes(declaration.keyframes));

      if (isLive) {
        read.add(declaration);
        isGrowing = true;
        mentionsInCss(declaration.value).forEach((name) =>
          name.startsWith("--") ? properties.add(name) : words.add(name.slice(1)),
        );
      }
    }
  }

  return kept;
}

function collect(nodes: readonly Node[], entries: Found, protection: Protection, keyframes?: string): void {
  for (const node of nodes) {
    const found = protection.marked.has(node) ? protection.pinned : entries;

    if (node.kind === "group") {
      // A condition can read a custom property, as `@container style(--theme: dark)` does.
      const read = cssProperties(node.prelude);

      if (read.length > 0) {
        found.declarations.push({ property: undefined, value: read.join(" "), keyframes });
      }
      collect(node.children, found, protection, keyframes);
    } else if (!isBlock(node)) {
      if (keyframes !== undefined || /:/.test(node.text)) {
        declarationsIn(node.text, found, keyframes);
      }
    } else if (node.kind === "at-rule" && KEYFRAMES.test(node.name)) {
      const name = atName(node);

      found.keyframes.add(name);
      collect(node.children, found, protection, name);
    } else if (node.kind === "at-rule" && node.name.toLowerCase() === "@font-face") {
      const family = familyOf(serialize(node.children));

      if (family !== undefined) {
        found.fonts.add(family);
      }
    } else if (node.kind === "at-rule" && node.name.toLowerCase() === "@property") {
      const property = atName(node);
      const initial = descriptor(serialize(node.children), "initial-value");

      found.properties.add(property);
      if (initial !== undefined) {
        found.declarations.push({ property, value: initial.css.slice(initial.end), keyframes });
      }
    } else if (node.children.some(isBlock)) {
      collect(node.children, found, protection, keyframes);
    } else {
      declarationsIn(serialize(node.children), found, keyframes);
    }
  }
}

function declarationsIn(body: string, found: Found, keyframes: string | undefined): void {
  for (const part of splitTop(body, ";")) {
    const property = propertyOf(part);
    const colon = findTop(part, 0, part.length, ":");

    if (colon === part.length) {
      continue;
    }
    if (property !== undefined) {
      found.properties.add(property);
    }
    found.declarations.push({ property, value: part.slice(colon + 1), keyframes });
  }
}

// Comments separate names, but inside a quoted string their text is part of the name.
function nameOf(tokens: Tokenizer): string {
  const parts: string[] = [];

  for (let type = nextSignificant(tokens); type !== Token.eof; type = nextSignificant(tokens)) {
    const text = tokens.css.slice(tokens.start, tokens.end);

    parts.push(unescapeIdent(type === Token.string ? text.slice(1, -1) : text));
  }

  return parts.join(" ");
}

function atName(node: AtRule): string {
  const tokens = new Tokenizer(node.prelude);

  nextSignificant(tokens);

  return nameOf(tokens);
}

export function propertyOf(declaration: string): string | undefined {
  if (!declaration.includes("--") && !declaration.includes("\\")) {
    return undefined;
  }
  const tokens = new Tokenizer(declaration);

  if (nextSignificant(tokens) !== Token.ident) {
    return undefined;
  }
  const name = unescapeIdent(declaration.slice(tokens.start, tokens.end));

  return name.startsWith("--") && nextSignificant(tokens) === Token.colon ? name : undefined;
}

function descriptor(body: string, name: string): Tokenizer | undefined {
  for (const part of splitTop(body, ";")) {
    const tokens = new Tokenizer(part);

    if (
      nextSignificant(tokens) === Token.ident &&
      unescapeIdent(part.slice(tokens.start, tokens.end)).toLowerCase() === name &&
      nextSignificant(tokens) === Token.colon
    ) {
      return tokens;
    }
  }

  return undefined;
}

function familyOf(body: string): string | undefined {
  const tokens = descriptor(body, "font-family");

  return tokens === undefined ? undefined : nameOf(tokens);
}

// A conditional group nested in a style rule is still in its declaration body.
function without(nodes: readonly Node[], kept: Kept, inBody = false): Node[] {
  const left: Node[] = [];

  for (const node of nodes) {
    if (kept.marked.has(node)) {
      left.push(node);
    } else if (node.kind === "group") {
      const children = without(node.children, kept, inBody);
      const isLayer = /^\s*@layer\b/i.test(node.prelude);

      // An emptied `@layer` stays, since where it first stands fixes the layer's place.
      if (isLayer || children.some((child) => isBlock(child) || child.text.trim() !== "")) {
        left.push({ ...node, children });
      }
    } else if (!isBlock(node)) {
      const text = inBody ? declarationsWithout(node.text, kept) : node.text;

      if (text === node.text) {
        left.push(node);
      } else if (text !== "") {
        left.push({ ...node, text });
      }
    } else if (node.kind === "at-rule" && KEYFRAMES.test(node.name)) {
      if (kept.isKeyframes(atName(node))) {
        left.push({ ...node, children: without(node.children, kept) });
      }
    } else if (node.kind === "at-rule" && node.name.toLowerCase() === "@font-face") {
      const family = familyOf(serialize(node.children));

      if (family === undefined || kept.isFont(family)) {
        left.push(node);
      }
    } else if (node.kind === "at-rule" && node.name.toLowerCase() === "@property") {
      if (kept.isProperty(atName(node))) {
        left.push(node);
      }
    } else if (node.kind !== "rule") {
      left.push(node);
    } else {
      const children = node.children.some(isBlock)
        ? without(node.children, kept, true)
        : declarationsLeft(node.children, kept);

      // A rule left with nothing but whitespace goes, as an empty one does.
      if (children.some((child) => isBlock(child) || child.text.trim() !== "")) {
        left.push({ ...node, children });
      } else {
        kept.emptied?.add(node);
      }
    }
  }

  return left;
}

/* The declarations of a body that holds no block, each with the comments
   before it, without those of a custom property left out. A body that ends in
   one left out, with no semicolon after it, loses the semicolon before it. */
function declarationsLeft(nodes: readonly Node[], kept: Kept): Node[] {
  const left: Node[] = [];
  let part: Node[] = [];
  let isLastLeft = true;
  const end = (): void => {
    const text = part.map((node) => (node as Leaf).text).join("");
    const property = propertyOf(text.endsWith(";") ? text.slice(0, -1) : text);

    isLastLeft = property === undefined || kept.isProperty(property);
    if (isLastLeft) {
      left.push(...part);
    }
    part = [];
  };

  for (const node of nodes) {
    part.push(node);
    if (node.kind !== "comment" && (node as Leaf).text.endsWith(";")) {
      end();
      isLastLeft = true;
    }
  }
  if (part.length > 0) {
    end();
    if (!isLastLeft) {
      const last = left.at(-1);

      if (last !== undefined && !isBlock(last) && last.text.endsWith(";")) {
        left[left.length - 1] = { ...last, text: last.text.slice(0, -1) };
      }
    }
  }

  return left;
}

// A declaration's text without a custom property left out, with its semicolon.
function declarationsWithout(text: string, kept: Kept): string {
  return splitTop(text, ";")
    .filter((part) => {
      const property = propertyOf(part);

      return property === undefined || kept.isProperty(property);
    })
    .join(";");
}
