/* CSS modules: what a file reads from each module it imports, and what a
   module's own rules keep. [Design](../docs/internal/design.md#css-modules)
   settles both. */

import { Token, Tokenizer } from "./syntax/tokens.ts";
import { canMatch, isBlock, type Node, splitTop } from "./trim.ts";

/** What an importer reads from a module: the names it reads, or `"all"` when it uses the object in a way not followed. */
export type ModuleReads = ReadonlySet<string> | "all";

/** Whether `file` is a CSS module, which its importers judge. */
export function isModuleFile(file: string): boolean {
  return /\.module\.css$/i.test(file);
}

/** The name a class is exported under in camel case, as `btnPrimary` for `btn-primary`. */
export function camelCaseOf(name: string): string {
  return name.replaceAll(/-+(.)/g, (_, char: string) => char.toUpperCase());
}

/** Adds what `reads` reads of each module to `into`. */
export function addReads<T>(into: Map<T, Set<string> | "all">, reads: ReadonlyMap<T, ModuleReads> | undefined): void {
  for (const [module, read] of reads ?? []) {
    const known = into.get(module);

    if (read === "all" || known === "all") {
      into.set(module, "all");
    } else {
      into.set(module, new Set([...(known ?? []), ...read]));
    }
  }
}

// A string naming a CSS module, as an import's specifier does, with any query after it.
const SPECIFIER = /(["'`])([^"'`\n]*\.module\.css(?:[?#][^"'`\n]*)?)\1/gi;
// How much of the text before a specifier an import statement may take.
const STATEMENT_CHARS = 2000;
// Before a specifier: an `import` with no bindings, which reads nothing.
const SIDE_EFFECT = /(?<![\w$.@])import\s*$/;
// Before a specifier: a dynamic `import()` or a `require()`, whose object is used in ways not followed.
const DYNAMIC = /(?<![\w$.@])(?:import|require)\s*\(\s*$/;
// Before a specifier: `import … from` or `export … from`, with what it binds.
const FROM =
  /(?<![.@\p{ID_Continue}$\u200c\u200d])(import|export)(\s+type(?![\p{ID_Continue}$\u200c\u200d]))?([\s{},*\p{ID_Continue}$\u200c\u200d]*)\bfrom$/u;
const NAMED =
  /^(?:type\s+)?(?:(["'])(.*)\1|([\p{ID_Continue}$\u200c\u200d]+))(?:\s+as\s+([\p{ID_Continue}$\u200c\u200d]+))?$/u;

/**
 * What `code` reads from each module it imports statically, by the modules `modulesOf` gives for
 * each specifier it imports: the names it reads from the imported object, or `"all"` when it uses
 * the object any other way. Comments are read as code: telling one apart from a `//` in a URL,
 * JSX text, or a regular expression takes a parser, and a guess could hide a use, which would
 * drop a rule a page needs, while a use read from a comment only keeps more.
 */
export function readImports<T>(
  code: string,
  modulesOf: (specifier: string) => readonly T[],
): Map<T, Set<string> | "all"> {
  const reads = new Map<T, Set<string> | "all">();
  const statements: { start: number; end: number }[] = [];
  const bindings: { modules: readonly T[]; name: string }[] = [];

  for (const match of code.matchAll(SPECIFIER)) {
    const modules = modulesOf(match[2]!);

    if (modules.length === 0) {
      continue;
    }

    const at = match.index;
    const before = code.slice(Math.max(0, at - STATEMENT_CHARS), at);
    const from = FROM.exec(before.trimEnd());
    const add = (read: Set<string> | "all") => addReads(reads, new Map(modules.map((module) => [module, read])));

    if (DYNAMIC.test(before)) {
      add("all");
    } else if (SIDE_EFFECT.test(before)) {
      add(new Set());
    } else if (from !== null && from[2] === undefined) {
      const read =
        from[1] === "export" ? "all" : bindingsOf(from[3]!.trim(), (name) => bindings.push({ modules, name }));

      statements.push({ start: at - before.length + from.index, end: at + match[0].length });
      add(read);
    }
  }
  for (const { modules, name } of bindings) {
    const read = readsOf(code, name, statements);

    addReads(reads, new Map(modules.map((module) => [module, read])));
  }

  return reads;
}

/* The names an import clause reads, telling `bind` each name the imported
   object is bound to, or `"all"` for a namespace or a clause not understood. */
function bindingsOf(clause: string, bind: (name: string) => void): Set<string> | "all" {
  if (clause.includes("*")) {
    return "all";
  }

  const names = new Set<string>();
  const braces = /\{([^{}]*)\}/.exec(clause);
  const rest = clause
    .replace(/\{[^{}]*\}/, "")
    .replaceAll(",", " ")
    .trim();

  if (rest !== "") {
    if (!/^[\p{ID_Continue}$\u200c\u200d]+$/u.test(rest)) {
      return "all";
    }
    bind(rest);
  }
  for (const entry of braces === null ? [] : braces[1]!.split(",")) {
    const named = NAMED.exec(entry.trim());

    if (entry.trim() === "") {
      continue;
    }
    if (named === null) {
      return "all";
    }

    const imported = named[2] ?? named[3]!;

    if (imported === "default") {
      if (named[4] === undefined) {
        return "all";
      }
      bind(named[4]);
    } else {
      names.add(imported);
    }
  }

  return names;
}

/* What `code` reads from the object bound to `name`, outside the import
   statements: each property read by a dot or a quoted key, each key of a
   destructuring, or `"all"` for any other use. */
function readsOf(
  code: string,
  name: string,
  statements: readonly { start: number; end: number }[],
): Set<string> | "all" {
  const names = new Set<string>();
  const binding = new RegExp(
    String.raw`(?<![\p{ID_Continue}$\u200c\u200d])${name.replaceAll("$", String.raw`\$`)}(?![\p{ID_Continue}$\u200c\u200d])`,
    "gu",
  );

  for (const { index } of code.matchAll(binding)) {
    if (statements.some(({ start, end }) => index >= start && index < end)) {
      continue;
    }

    const before = code.slice(Math.max(0, index - STATEMENT_CHARS), index);
    const after = code.slice(index + name.length, index + name.length + 200);

    if (/\.\s*$/.test(before) && !/\.\.\.\s*$/.test(before)) {
      // A property of another object, as `theme.styles`.
      continue;
    }

    const read =
      /^\s*(?!\s)!?\s*\??\.\s*([\p{ID_Continue}$\u200c\u200d]+)/u.exec(after)?.[1] ??
      /^\s*(?!\s)!?\s*(?!\s)(?:\?\.)?\s*\[\s*(?:(["'])([^"'\\\n]*)\1|`([^`$\\]*)`)\s*\]/
        .exec(after)
        ?.slice(2)
        .find(Boolean);

    if (read !== undefined) {
      names.add(read);
      continue;
    }

    const pattern = /\{([^{}]*)\}\s*=\s*$/.exec(before);
    const keys = pattern === null ? undefined : keysOf(pattern[1]!);

    if (keys === undefined) {
      return "all";
    }
    for (const key of keys) {
      names.add(key);
    }
  }

  return names;
}

// The keys a flat destructuring pattern reads, or nothing for one with a rest element or a computed key.
function keysOf(pattern: string): string[] | undefined {
  const keys: string[] = [];

  for (const entry of pattern.split(",")) {
    const key = /^\s*(?:(["'])([^"']*)\1|([\p{ID_Continue}$\u200c\u200d]+))\s*(?::|=|$)/u.exec(entry);

    if (entry.trim() === "") {
      continue;
    }
    if (key === null) {
      return undefined;
    }
    keys.push(key[2] ?? key[3]!);
  }

  return keys;
}

/** What a module's own rules keep: what each class composes, what it composes from other modules, and its global classes. */
export interface ModuleRules {
  /** The classes of the module each of its classes composes. */
  readonly composes: ReadonlyMap<string, ReadonlySet<string>>;
  /** The classes a `composes` names in another module, and that module's specifier, relative to this one. */
  readonly from: readonly { readonly names: readonly string[]; readonly specifier: string }[];
  /** The classes written inside `:global(…)` or after `:global`, which the whole project shows. */
  readonly globals: ReadonlySet<string>;
}

// A comment separates tokens, except inside a string such as a module specifier.
function compositionOf(declaration: string): string | undefined {
  if (!declaration.includes("composes")) {
    return undefined;
  }
  const tokens = new Tokenizer(declaration);
  let text = "";

  while (tokens.next() !== Token.eof && tokens.type !== Token.semicolon) {
    text += tokens.type === Token.comment ? " " : declaration.slice(tokens.start, tokens.end);
  }

  // An unfinished string can leave the rule's closing brace in this declaration.
  return /^\s*composes\s*:\s*([^;{}]+)/.exec(text)?.[1]?.trim();
}

/* What a `composes` names from another module, by the value's last character: the quote that
   closes its module's name, or the `l` of `global`. Each value is read by one form, so a value
   that repeats `from "` and never closes the quote is not read to its end from each `from`. */
const COMPOSES_FROM = new Map([
  ['"', /^(.*?)(?<!\s)\s+from\s+"(.*)"$/s],
  ["'", /^(.*?)(?<!\s)\s+from\s+'(.*)'$/s],
  ["l", /^(.*?)(?<!\s)\s+from\s+global$/s],
]);

/** The rules of a module's tree that keep more than its importers read. */
export function moduleRulesOf(nodes: readonly Node[]): ModuleRules {
  const composes = new Map<string, Set<string>>();
  const from: { names: string[]; specifier: string }[] = [];
  const globals = new Set<string>();

  const walk = (children: readonly Node[]) => {
    for (const node of children) {
      if (node.kind === "group") {
        walk(node.children);
      } else if (node.kind === "rule") {
        const classes = new Set<string>();

        canMatch(node.prelude, classes, (name) => classes.add(name));
        for (const child of node.children) {
          const composed = child.kind === "declaration" ? compositionOf(child.text) : undefined;

          if (!composed) {
            continue;
          }
          const other = COMPOSES_FROM.get(composed.at(-1) ?? "")?.exec(composed) ?? null;
          const names = (other?.[1] ?? composed).split(/[\s,]+/).filter(Boolean);

          if (other?.[2] !== undefined) {
            from.push({ names, specifier: other[2] });
          } else if (other === null) {
            for (const name of classes) {
              composes.set(name, new Set([...(composes.get(name) ?? []), ...names]));
            }
          }
        }
        for (const selector of splitTop(node.prelude, ",")) {
          addGlobals(selector, globals);
        }
        if (node.children.some(isBlock)) {
          walk(node.children);
        }
      }
    }
  };

  walk(nodes);

  return { composes, from, globals };
}

// The classes of `selector` inside `:global(…)`, or after a `:global` up to a `:local`, added to `globals`.
function addGlobals(selector: string, globals: Set<string>): void {
  const add = (part: string) => canMatch(part, globals, (name) => globals.add(name));

  for (const match of selector.matchAll(/:global\b(\()?/g)) {
    const start = match.index + match[0].length;

    if (match[1] === undefined) {
      const local = selector.indexOf(":local", start);

      add(selector.slice(start, local === -1 ? selector.length : local));
      continue;
    }

    let depth = 1;
    let end = start;

    while (end < selector.length && depth > 0) {
      depth += selector[end] === "(" ? 1 : selector[end] === ")" ? -1 : 0;
      end++;
    }
    add(selector.slice(start, end - 1));
  }
}
