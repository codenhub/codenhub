/* The `dropUnreferenced` option: custom properties, `@property`, `@keyframes`, and
   `@font-face` rules that nothing reads, judged across every stylesheet a
   build writes and the project's own files. Something is read when a file
   mentions it, or when CSS that stays uses it: `var(--a)` keeps `--a`, and
   `--a: var(--b)` then keeps `--b`, so the judging repeats until nothing more
   stays. A file's mention is any occurrence, so a word in prose keeps a
   keyframes rule of that name: a kept rule costs bytes, a dropped one breaks a
   page with no error. */
import { hasNested, type Node, parse, serialize, splitTop } from "./tree.ts";

/** What a build left out, by kind and name, as `{ kind: "keyframes", name: "spin" }`. */
export interface Dropped {
  readonly kind: "property" | "keyframes" | "font-face";
  readonly name: string;
}

// A custom property's name, as `--brand-500`, and a word, as `spin` or `sans`.
const PROPERTY = /--(?:[\w-]|\\.|\P{ASCII})+/gu;
const WORD = /(?:[\w-]|\\.|\P{ASCII})+/gu;
const KEYFRAMES = /^\s*@(?:-[a-z]+-)?keyframes\s+(.+?)\s*$/i;
const FONT_FACE = /^\s*@font-face\s*$/i;
const AT_PROPERTY = /^\s*@property\s+(--\S+)\s*$/i;

/**
 * The names `text` mentions, marked as {@link Shown} marks them: each custom property as
 * `--name`, and each word, in lowercase, as `~word`.
 */
export function mentionsIn(text: string, names = new Set<string>()): Set<string> {
  for (const [property] of text.matchAll(PROPERTY)) {
    names.add(property);
  }
  for (const [word] of text.matchAll(WORD)) {
    names.add(`~${word.toLowerCase()}`);
  }

  return names;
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

/**
 * `sheets` without what nothing reads, and what was dropped. `names` holds what the project's
 * files and the `keep` option mention, marked as {@link mentionsIn} marks them, and `patterns`
 * keeps each custom property, keyframes name, or font family it matches.
 */
export function dropUnreferenced(
  sheets: readonly string[],
  names: ReadonlySet<string>,
  patterns: readonly RegExp[],
): { sheets: string[]; dropped: Dropped[] } {
  const trees = sheets.map((css) => parse(css));
  const found: Found = { declarations: [], keyframes: new Set(), fonts: new Set(), properties: new Set() };

  for (const tree of trees) {
    collect(tree, found);
  }

  const kept = keptOf(found, names, patterns);
  const dropped: Dropped[] = [
    ...[...found.properties]
      .filter((name) => !kept.isProperty(name))
      .map((name) => ({ kind: "property" as const, name })),
    ...[...found.keyframes]
      .filter((name) => !kept.isKeyframes(name))
      .map((name) => ({ kind: "keyframes" as const, name })),
    ...[...found.fonts].filter((name) => !kept.isFont(name)).map((name) => ({ kind: "font-face" as const, name })),
  ];

  return {
    sheets: dropped.length === 0 ? [...sheets] : trees.map((tree) => serialize(without(tree, kept))),
    dropped,
  };
}

interface Kept {
  isProperty(name: string): boolean;
  isKeyframes(name: string): boolean;
  isFont(family: string): boolean;
}

// What stays, grown from what the files mention until no kept declaration reads anything more.
function keptOf(found: Found, names: ReadonlySet<string>, patterns: readonly RegExp[]): Kept {
  const properties = new Set([...names].filter((name) => name.startsWith("--")));
  const words = new Set([...names].filter((name) => name.startsWith("~")).map((name) => name.slice(1)));
  const isMatched = (name: string): boolean => patterns.some((pattern) => pattern.test(name));
  const kept: Kept = {
    isProperty: (name) => properties.has(name) || isMatched(name),
    isKeyframes: (name) => words.has(name.toLowerCase()) || isMatched(name),
    // A family of several words, as "Open Sans", stays when every word of it is read.
    isFont: (family) =>
      isMatched(family) || [...family.toLowerCase().matchAll(WORD)].every(([word]) => words.has(word)),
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
        mentionsIn(declaration.value, new Set()).forEach((name) =>
          name.startsWith("--") ? properties.add(name) : words.add(name.slice(1)),
        );
      }
    }
  }

  return kept;
}

function collect(nodes: readonly Node[], found: Found, keyframes?: string): void {
  for (const node of nodes) {
    if (node.kind === "group") {
      // A condition can read a custom property, as `@container style(--theme: dark)` does.
      const read = node.prelude.match(PROPERTY);

      if (read !== null) {
        found.declarations.push({ property: undefined, value: read.join(" "), keyframes });
      }
      collect(node.children, found, keyframes);
    } else if (node.kind === "statement") {
      if (keyframes !== undefined || /:/.test(node.text)) {
        declarationsIn(node.text, found, keyframes);
      }
    } else if (KEYFRAMES.test(node.prelude)) {
      const name = unquote(KEYFRAMES.exec(node.prelude)![1]!);

      found.keyframes.add(name);
      collect(parse(node.body), found, name);
    } else if (FONT_FACE.test(node.prelude)) {
      const family = familyOf(node.body);

      if (family !== undefined) {
        found.fonts.add(family);
      }
    } else if (AT_PROPERTY.test(node.prelude)) {
      found.properties.add(AT_PROPERTY.exec(node.prelude)![1]!);
    } else if (hasNested(node.body)) {
      collect(parse(node.body), found, keyframes);
    } else {
      declarationsIn(node.body, found, keyframes);
    }
  }
}

function declarationsIn(body: string, found: Found, keyframes: string | undefined): void {
  for (const part of splitTop(body, ";")) {
    const property = propertyOf(part);
    const colon = part.indexOf(":");

    if (colon === -1) {
      continue;
    }
    if (property !== undefined) {
      found.properties.add(property);
    }
    found.declarations.push({ property, value: part.slice(colon + 1), keyframes });
  }
}

// The custom property a declaration sets, as `--x` in `--x:1px`, past any comment before it.
function propertyOf(declaration: string): string | undefined {
  const name = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*(--[^:\s]+)\s*:/u.exec(declaration);

  return name?.[1];
}

function familyOf(body: string): string | undefined {
  for (const part of splitTop(body, ";")) {
    const match = /^\s*font-family\s*:\s*(.+?)\s*$/is.exec(part);

    if (match !== null) {
      return unquote(match[1]!);
    }
  }

  return undefined;
}

function unquote(name: string): string {
  return name.trim().replace(/^(["'])(.*)\1$/s, "$2");
}

function without(nodes: readonly Node[], kept: Kept): Node[] {
  const left: Node[] = [];

  for (const node of nodes) {
    if (node.kind === "group") {
      const children = without(node.children, kept);
      const isLayer = /^\s*@layer\b/i.test(node.prelude);

      // An emptied `@layer` stays, since where it first stands fixes the layer's place.
      if (isLayer || children.some((child) => child.kind !== "statement" || child.text.trim() !== "")) {
        left.push({ ...node, children });
      }
    } else if (node.kind === "statement") {
      left.push(node);
    } else if (KEYFRAMES.test(node.prelude)) {
      if (kept.isKeyframes(unquote(KEYFRAMES.exec(node.prelude)![1]!))) {
        left.push(node);
      }
    } else if (FONT_FACE.test(node.prelude)) {
      const family = familyOf(node.body);

      if (family === undefined || kept.isFont(family)) {
        left.push(node);
      }
    } else if (AT_PROPERTY.test(node.prelude)) {
      if (kept.isProperty(AT_PROPERTY.exec(node.prelude)![1]!)) {
        left.push(node);
      }
    } else if (!node.isRule) {
      left.push(node);
    } else {
      const body = bodyWithout(node.body, kept);

      if (body.trim() !== "") {
        left.push({ ...node, body });
      }
    }
  }

  return left;
}

// A rule's body without the custom properties nothing reads, its nested rules judged the same way.
function bodyWithout(body: string, kept: Kept): string {
  const keepDeclarations = (text: string): string =>
    splitTop(text, ";")
      .filter((part) => {
        const property = propertyOf(part);

        return property === undefined || kept.isProperty(property);
      })
      .join(";");

  if (!hasNested(body)) {
    return keepDeclarations(body);
  }

  return serialize(
    without(parse(body), kept).map((node) =>
      node.kind === "statement" ? { ...node, text: keepDeclarations(node.text) } : node,
    ),
  );
}
