/* CSS modules: what a file reads from each module it imports, and what a
   module's own rules keep. [Trimming CSS](../../../docs/specs/css-trim.md#css-modules)
   settles both. */

import { endOf, endOfString, skipTemplateLiteral } from "./readers.ts";
import { canMatch, hasNested, type Node, parse, splitTop } from "./tree.ts";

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
const FROM = /(?<![\w$.@])(import|export)(\s+type(?![\w$]))?\s*([\w$\s{},*]*?)\s*\bfrom\s*$/;
const NAMED = /^(?:type\s+)?(?:(["'])(.*)\1|([\w$]+))(?:\s+as\s+([\w$]+))?$/;

/**
 * What `text` reads from each module it imports statically, by the modules `modulesOf` gives for
 * each specifier it imports: the names it reads from the imported object, or `"all"` when it uses
 * the object any other way. `isScript` says whether `//` starts a comment, as in a script.
 */
export function readImports<T>(
  text: string,
  isScript: boolean,
  modulesOf: (specifier: string) => readonly T[],
): Map<T, Set<string> | "all"> {
  const code = withoutComments(text, isScript);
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
    const from = FROM.exec(before);
    const add = (read: Set<string> | "all") => addReads(reads, new Map(modules.map((module) => [module, read])));

    if (DYNAMIC.test(before)) {
      add("all");
    } else if (SIDE_EFFECT.test(before)) {
      add(new Set());
    } else if (from !== null && from[2] === undefined) {
      const read = from[1] === "export" ? "all" : bindingsOf(from[3]!, (name) => bindings.push({ modules, name }));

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
    if (!/^[\w$]+$/.test(rest)) {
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
  const binding = new RegExp(String.raw`(?<![\w$])${name.replaceAll("$", String.raw`\$`)}(?![\w$])`, "g");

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
      /^\s*!?\s*\??\.\s*([\w$]+)/.exec(after)?.[1] ??
      /^\s*!?\s*(?:\?\.)?\s*\[\s*(?:(["'])([^"'\\\n]*)\1|`([^`$\\]*)`)\s*\]/.exec(after)?.slice(2).find(Boolean);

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
    const key = /^\s*(?:(["'])([^"']*)\1|([\w$]+))\s*(?::|=|$)/.exec(entry);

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

/* `text` with each comment blanked, its length kept, so a binding named in
   one is not taken for a use. A string or template literal is kept, as a
   template's attribute holds code; `//` after a `:` is a URL's. */
function withoutComments(text: string, isScript: boolean): string {
  let code = "";
  let from = 0;
  let i = 0;
  const blank = (end: number) => {
    code += text.slice(from, i) + text.slice(i, end).replaceAll(/[^\n]/g, " ");
    from = end;
    i = end;
  };

  while (i < text.length) {
    const char = text[i]!;

    if (char === '"' || char === "'") {
      i = endOfString(text, i);
    } else if (char === "`") {
      i = skipTemplateLiteral(text, i);
    } else if (text.startsWith("/*", i)) {
      blank(endOf(text, "*/", i + 2));
    } else if (text.startsWith("<!--", i)) {
      blank(endOf(text, "-->", i + 4));
    } else if (isScript && text.startsWith("//", i) && text[i - 1] !== ":") {
      const line = text.indexOf("\n", i);

      blank(line === -1 ? text.length : line);
    } else {
      i++;
    }
  }

  return code + text.slice(from);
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

const COMPOSES = /(?:^|[;{}])\s*composes\s*:\s*([^;{}]+)/g;
const COMPOSES_FROM = /^(.*?)\s+from\s+(?:(["'])(.*)\2|global)$/s;

/** The rules of a module's tree that keep more than its importers read. */
export function moduleRulesOf(nodes: readonly Node[]): ModuleRules {
  const composes = new Map<string, Set<string>>();
  const from: { names: string[]; specifier: string }[] = [];
  const globals = new Set<string>();

  const walk = (children: readonly Node[]) => {
    for (const node of children) {
      if (node.kind === "group") {
        walk(node.children);
      } else if (node.kind === "block" && node.isRule) {
        const classes = new Set<string>();

        canMatch(node.prelude, classes, (name) => classes.add(name));
        for (const [, value] of node.body.matchAll(COMPOSES)) {
          const other = COMPOSES_FROM.exec(value!.trim());
          const names = (other?.[1] ?? value!).split(/[\s,]+/).filter(Boolean);

          if (other?.[3] !== undefined) {
            from.push({ names, specifier: other[3] });
          } else if (other === null) {
            for (const name of classes) {
              composes.set(name, new Set([...(composes.get(name) ?? []), ...names]));
            }
          }
        }
        for (const selector of splitTop(node.prelude, ",")) {
          addGlobals(selector, globals);
        }
        if (hasNested(node.body)) {
          walk(parse(node.body));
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
