/* Where each source's CSS goes in the one stylesheet the command writes. A
   source replaces what an import names wherever the import reaches it, as the
   plugins replace it: an `@import` of a listed stylesheet, or of a package
   whose source replaces it, from another listed stylesheet becomes the
   source's CSS, and it is written there alone, not again at its place in
   `sources`, wrapped in the blocks the import's conditions name, as a browser
   applies them to the stylesheet it imports. A browser ignores an `@import`
   after a rule, so one that would land after another source's rules fails the
   build rather than ship a stylesheet without what it imports, unless only
   presets' rules come before it, which no config can put after it: then it
   moves to the top, with an `@layer` statement that keeps the layers above it
   in their order. With `bundle`,
   every other `@import` the output keeps that names a file is written in its
   place the same way, the file whole. */

import { isBlock, MAX_DEPTH, type Node, parseFile, serialize } from "../trim.ts";
import { blocksOf } from "./conditions.ts";
import type { Host } from "./engine.ts";
import { layerOrder, type Scope, TOP, within } from "./layers.ts";
import type { Paths } from "./paths.ts";
import type { Span } from "./sourcemap.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";

/* An `@import` statement, trimmed and without its `;`: what it names, by a
   string or a `url()`, and what follows that, such as `layer(base)`. */
const IMPORT = /^@import\s*(?:url\((?:\s*(["'])(.*?)\1\s*\)|([^)]*)\))|(["'])(.*?)\4)\s*(.*)$/is;
// A statement that may come before an `@import`, or is one.
const BEFORE_RULES = /^\s*(?:\/\*|@(?:charset|layer|namespace|import)\b|$)/i;
const SCHEME = /^[a-z][\d+.a-z-]*:/i;
/* What a tool writes before a package's name, which no browser reads as a URL: webpack's `~`,
   Parcel's `npm:`, and Sass's `pkg:`. `withoutPrefix` in `src/postcss/resolve.ts` drops the same,
   but that module reads the disk, and this one runs in the browser too. */
const TOOL_PREFIX = /^(?:~(?=[^/\\])|npm:|pkg:)/;

/** A file a bundle writes whole: one an `@import` reached that no source lists. */
export interface Bundled {
  /** The file as messages name it. */
  readonly name: string;
  /** The file, as the system resolves it. */
  readonly file: string;
  /** Its CSS as read, whose imports name files as written. */
  readonly css: string;
  /** Its CSS as the output writes it, its paths rewritten. */
  readonly written: string;
}

/**
 * Every file a bundle writes that no source lists: each one an `@import` the output keeps reaches,
 * from a listed stylesheet or from another such file, in the order they are reached. An import of
 * a URL, as `https://…`, or from the site's root, as `/print.css`, names no file and stays an
 * `@import`, and a package's source writes its own CSS, imports included, as it comes. It reaches
 * only a `.css` file, and from a file in a package only a file in that package, and an import of a
 * package by its name only a file in that package, so a package cannot put another file's text in
 * the output.
 *
 * @param trimmed - Each source's CSS before its paths were rewritten, whose imports name files as written.
 * @param read - The file's CSS, as read and as the output writes it.
 * @param nameOf - A file or folder, as messages name it.
 */
export function bundle(
  sources: readonly Source[],
  trimmed: readonly string[],
  host: Host,
  read: (file: string) => Bundled,
  nameOf: (file: string) => string,
): Bundled[] {
  const { paths } = host;
  const graph = graphOf(sources, host);
  const found: Bundled[] = [];

  const follow = function* (index: number, css: string, name: string): Walk {
    const file = graph.files[index];

    if (file === undefined) {
      return;
    }
    for (const { request } of importsIn(css, name)) {
      const path = pathOf(request);

      if (!isUrl(path) && graph.targetOf(index, request) === undefined) {
        const dir = paths.dirname(paths.resolve(file));
        const resolved = host.resolveImport?.(path, dir);

        if (resolved === undefined) {
          throw new Error(
            `${name}: @import "${request}" names no file frisket can find to bundle; fix the path, or install the package it names.`,
          );
        }

        const real = host.realPath(resolved);

        if (/^\.{0,2}[/\\]/.test(path) || paths.isAbsolute(path)) {
          const owner = packageOf(host.realPath(paths.resolve(file)), paths);

          if (owner !== undefined && !isInside(owner, real, paths)) {
            throw new Error(
              `${name}: @import "${request}" names a file outside its package ${nameOf(owner)}; a package's stylesheet reaches only its own files.`,
            );
          }
        } else {
          const folder = host.packageFolderOf?.(path, dir);

          if (folder === undefined || !isInside(host.realPath(folder), real, paths)) {
            throw new Error(
              `${name}: @import "${request}" resolves to ${nameOf(real)}, outside the package ${folder === undefined ? "it names" : nameOf(host.realPath(folder))}; a package's stylesheet reaches only its own files.`,
            );
          }
        }
        if (!/\.css$/i.test(real)) {
          throw new Error(`${name}: @import "${request}" is not a .css file; the bundle imports only CSS.`);
        }

        // The file itself, which a browser would not import either.
        if (!graph.listed.has(real)) {
          const unit = read(real);

          found.push(unit);
          yield follow(graph.add(real), unit.css, unit.name);
        }
      }
    }
  };

  for (const [index, source] of sources.entries()) {
    walk(follow(index, trimmed[index]!, source.name));
  }

  return found;
}

/**
 * The project's own stylesheets the imports of `files` reach, each once, in the order reached:
 * each `.css` file an import names by its path outside `node_modules`, followed through its own
 * imports, for a bundle that lists no sources to trim them. A package's stylesheet, named by the
 * package or by a path into `node_modules`, is neither listed nor followed, since the bundle
 * writes it whole, and an import that names no file, or a file that cannot be read or nests too
 * deep, is left for the bundle to report.
 */
export function stylesheetsReached(files: readonly string[], host: Host): string[] {
  const { paths, readFile } = host;
  const given = files.map((file) => host.realPath(paths.resolve(file)));
  const seen = new Set(given);
  const reached: string[] = [];

  const follow = function* (file: string): Walk {
    let imports: { request: string }[];

    try {
      imports = importsIn(readFile?.(file) ?? "", file);
    } catch {
      return;
    }
    for (const { request } of imports) {
      const path = pathOf(request);
      // A package's name, which a workspace may link to a file outside `node_modules`, names no file of the project.
      const isPath = !isUrl(path) && (/^\.{0,2}[/\\]/.test(path) || paths.isAbsolute(path));
      const resolved = isPath ? host.resolveImport?.(path, paths.dirname(file)) : undefined;
      const real = resolved === undefined ? undefined : host.realPath(resolved);

      if (real !== undefined && !seen.has(real) && /\.css$/i.test(real) && !/[/\\]node_modules[/\\]/.test(real)) {
        seen.add(real);
        reached.push(real);
        yield follow(real);
      }
    }
  };

  for (const file of given) {
    walk(follow(file));
  }

  return reached;
}

/**
 * Joins each source's CSS into the stylesheet the command writes, placing each listed
 * stylesheet another listed stylesheet imports where that import was, and each file `bundled`
 * where an import reached it.
 *
 * @param sources - The configuration's sources, in order.
 * @param written - Each source's CSS as the output writes it, its paths rewritten.
 * @param trimmed - Each source's CSS before its paths were rewritten, whose imports name files as written.
 * @param bundled - The files {@link bundle} found, none when the build does not bundle.
 */
export function place(
  sources: readonly Source[],
  written: readonly string[],
  trimmed: readonly string[],
  host: Host,
  bundled: readonly Bundled[] = [],
): string {
  return placed(sources, written, trimmed, host, bundled).css;
}

/**
 * {@link place}, with the spans of the CSS each copied from one stylesheet's written CSS, the
 * sources first, then the files `bundled`, for a source map.
 */
export function placed(
  sources: readonly Source[],
  written: readonly string[],
  trimmed: readonly string[],
  host: Host,
  bundled: readonly Bundled[] = [],
): { css: string; spans: Span[] } {
  const graph = graphOf(sources, host);

  for (const { file } of bundled) {
    graph.add(host.realPath(file));
  }

  // Each stylesheet the output writes, the sources first, then the files a bundle reached.
  const names = [...sources.map((source) => source.name), ...bundled.map((unit) => unit.name)];
  const outputs = [...written, ...bundled.map((unit) => unit.written)];
  const imports = [...trimmed, ...bundled.map((unit) => unit.css)].map((css, index) => importsIn(css, names[index]!));
  const { roots, writtenAt } = lastImports(names.length, imports, (index, request) => graph.targetOf(index, request));
  const out: string[] = [];
  // Beside each piece of `out`, the stylesheet and the offset in its written CSS it was copied from.
  const copiedFrom: (readonly [unit: number, from: number] | undefined)[] = [];
  const put = (text: string, from?: readonly [number, number]): void => {
    out.push(text);
    copiedFrom.push(from);
  };
  const placed = new Set<string>();
  const isPreset = (at: number) => at < sources.length && stylesheetOf(sources[at]!) === undefined;
  // The first source to write a rule, and the first that is no preset.
  let ruleFrom: number | undefined;
  let ownRuleFrom: number | undefined;
  /* Where an import a preset's rules precede moves to: after the output's @charset, its leading
     @layer statements and imports, and before its first @namespace or rule, outside every block. */
  let hoistAt: number | undefined;
  let namespaceAt: number | undefined;
  // Where each block an import's conditions opened starts in `out`.
  const opened: number[] = [];
  /* Each layer the output declares after `hoistAt`, in order, and each one it orders above an
     import moved there: declared before that point, or named by a statement written there. */
  const layers = new Set<string>();
  const named = new Set<string>();
  const hoist = (text: string, conditions: string, from: readonly [number, number]): void => {
    const at = hoistAt ?? out.length;
    const layer = blocksOf(conditions).find((block) => block.name === "layer");
    const before = layer === undefined ? [] : [...layers].filter((each) => !named.has(each));
    const statement = before.length === 0 ? [] : [`@layer ${before.join(", ")};`];

    for (const each of before) {
      named.add(each);
    }
    if (layer !== undefined && layer.params !== "") {
      named.add(layer.params);
    }
    out.splice(at, 0, ...statement, text);
    copiedFrom.splice(at, 0, ...statement.map(() => undefined), from);
    hoistAt = at + statement.length + 1;
  };
  // Before the point an import moves to, a layer is already ordered above it.
  const noteLayers = (declared: readonly string[]): void => {
    for (const layer of declared.map((each) => each.trim()).filter((each) => each !== "")) {
      (ruleFrom === undefined && opened.length === 0 ? named : layers).add(layer);
    }
  };
  // Each layer the output names, in order.
  const ordered = layerOrder();
  // Each copy a dropped copy reaches whose layers are named already.
  const nameless = new Set<string>();
  // How many times each stylesheet is being written or read, which an import of it is inside.
  const inside = new Map<number, number>();
  /* Whether the copy `copy` of the stylesheet at `target` names layers no copy written or
     named so far named: one neither written nor read before, nor one the walk is inside,
     which a browser skips. Marks it read. */
  const isUnnamed = (target: number, copy: string): boolean => {
    if (placed.has(copy) || nameless.has(copy) || (inside.get(target) ?? 0) > 0) {
      return false;
    }
    nameless.add(copy);

    return true;
  };
  /* Adds to `found` each layer the copy of the stylesheet at `index` inside the blocks `context`
     opens names, standing in `scope`, through the stylesheets its imports reach, as a browser
     applies them. */
  const namedBy = function* (index: number, context: string, scope: Scope, found: Scope[]): Walk {
    inside.set(index, (inside.get(index) ?? 0) + 1);

    let nth = 0;

    for (const node of parseFile(names[index]!, outputs[index]!)) {
      layersIn([node], scope, found);
      if (node.kind === "statement" && /^\s*@import\b/i.test(node.text)) {
        const { request, conditions } = imports[index]![nth++] ?? { request: "", conditions: "" };
        const target = graph.targetOf(index, request);
        const opening = openingOf(conditions);

        if (target !== undefined && isUnnamed(target, copyOf(target, context + opening))) {
          yield namedBy(target, context + opening, within(scope, blocksOf(conditions)), found);
        }
      }
    }
    inside.set(index, inside.get(index)! - 1);
  };
  // Notes what `node`, written next in the stylesheet at `index`, starts or declares.
  const account = (node: Node, index: number): void => {
    if (isBlock(node) || !BEFORE_RULES.test(node.text)) {
      if (ruleFrom === undefined) {
        hoistAt = namespaceAt ?? opened[0] ?? out.length;
      }
      ruleFrom ??= index;
      if (!isPreset(index)) {
        ownRuleFrom ??= index;
      }
      if (node.kind === "group" && /^@layer$/i.test(node.name)) {
        noteLayers([node.prelude.trim().slice(node.name.length)]);
      }
    } else if (/^\s*@layer\b/i.test(node.text)) {
      noteLayers(node.text.trim().slice("@layer".length).replace(/;$/, "").split(","));
    } else if (/^\s*@namespace\b/i.test(node.text) && ruleFrom === undefined) {
      namespaceAt ??= out.length;
    }
  };

  /* Writes the stylesheet at `index`, inside the blocks of `outer`, the nearest
     import with conditions that reached it, where no `@import` may stand, and
     `depth` blocks the conditions of the imports that reach it open, which the
     output may nest no deeper than a stylesheet, standing in `scope`. */
  const write = function* (
    index: number,
    outer?: { name: string; request: string; conditions: string },
    context = "",
    depth = 0,
    scope: Scope = TOP,
  ): Walk {
    placed.add(copyOf(index, context));
    inside.set(index, (inside.get(index) ?? 0) + 1);

    const name = names[index]!;
    let nth = 0;
    let replaced: string | undefined;

    for (const node of parseFile(name, outputs[index]!)) {
      if (outer !== undefined && depth + depthOf(node) > MAX_DEPTH) {
        throw new Error(
          `${name}: nests more than ${MAX_DEPTH} levels deep inside the conditions of @import "${outer.request}" in ${outer.name} and the imports that reach it; import it plainly.`,
        );
      }

      const text = serialize([node]);

      if (node.kind === "statement" && /^\s*@import\b/i.test(node.text)) {
        const at = nth++;
        const { request, conditions } = imports[index]![at] ?? { request: "", conditions: "" };
        const target = graph.targetOf(index, request);

        if (target !== undefined) {
          // A package's rules declare layers of their own, which a block would nest.
          if (conditions !== "" && graph.files[target] === undefined) {
            throw new Error(
              `${name}: @import "${request}" has conditions (${conditions}), which frisket cannot keep; import it plainly.`,
            );
          }
          replaced ??= request;
          const blocks = blocksOf(conditions);

          if (depth + blocks.length > MAX_DEPTH) {
            throw new Error(
              `${name}: @import "${request}" has conditions (${conditions}) that, with those of the imports that reach it, nest its rules more than ${MAX_DEPTH} levels deep; import some of them plainly.`,
            );
          }

          const opening = openingOf(conditions);
          const copy = copyOf(target, context + opening);

          if (writtenAt.get(copy) === `${copyOf(index, context)}:${at}` && !placed.has(copy)) {
            if (blocks.length > 0) {
              noteLayers(layersOf(conditions));
              opened.push(out.length);
            }
            ordered.order(layersIn([node], scope));
            put(opening);
            yield write(
              target,
              blocks.length === 0 ? outer : { name, request, conditions },
              context + opening,
              depth + blocks.length,
              within(scope, blocks),
            );
            put("}".repeat(blocks.length));
            if (blocks.length > 0) {
              opened.pop();
            }
          } else if (isUnnamed(target, copy)) {
            /* An earlier copy, which a later one replaces: the layers it names first keep their
               place in the order, named where it stood. */
            const found = layersIn([node], scope);

            yield namedBy(target, context + opening, within(scope, blocks), found);

            const statements = ordered.statementsOf(found, scope);

            for (const each of parseFile(name, statements)) {
              account(each, index);
            }
            put(statements);
          }
          continue;
        }
        if (outer !== undefined) {
          const fix = isUrl(pathOf(request)) ? "" : "list that file in stylesheets too, or ";

          throw new Error(
            `${outer.name}: @import "${outer.request}" has conditions (${outer.conditions}), which frisket cannot write around the @import "${request}" in ${name}; ${fix}import "${outer.request}" plainly.`,
          );
        }
        if (replaced !== undefined) {
          throw new Error(
            `${name}: @import "${request}" follows @import "${replaced}", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "${replaced}".`,
          );
        }
        const rulesFrom = ownRuleFrom ?? ruleFrom;

        if (rulesFrom !== undefined && rulesFrom !== index) {
          /* Only a preset's rules come before it, which come first whatever the order of
             the config, and the import came first in its own file: moved to the top, where
             a browser reads it, it comes before the preset's rules rather than after them. */
          if (ownRuleFrom === undefined && !isPreset(index)) {
            ordered.order(layersIn([node], TOP));
            hoist(text, conditions, [index, node.start]);
            continue;
          }

          const before = names[rulesFrom]!;
          // Only two presets, or two stylesheets, can swap.
          const kind = (at: number) => (at < sources.length ? (isPreset(at) ? "presets" : "stylesheets") : undefined);
          const fix =
            kind(index) !== undefined && kind(index) === kind(rulesFrom)
              ? `list ${name} before ${before} in ${kind(index)!}`
              : `import ${name} before ${before}`;

          throw new Error(
            `${name}: @import "${request}" would follow the rules of ${before} in the output, where browsers ignore it; ${fix}.`,
          );
        }
        noteLayers(layersOf(conditions));
      } else {
        account(node, index);
      }
      ordered.order(layersIn([node], scope));
      put(text, [index, node.start]);
    }
    inside.set(index, inside.get(index)! - 1);
  };

  for (const index of roots) {
    if (!writtenAt.has(copyOf(index, "")) && !placed.has(copyOf(index, ""))) {
      walk(write(index));
    }
  }

  const spans: Span[] = [];
  let at = 0;

  for (const [position, text] of out.entries()) {
    const from = copiedFrom[position];

    spans.push(from === undefined ? { at, unit: -1, from: 0 } : { at, unit: from[0], from: from[1] });
    at += text.length;
  }

  return { css: out.join(""), spans };
}

// How many blocks deep `node` nests, itself counted: none for a leaf.
function depthOf(node: Node): number {
  let deepest = 0;
  const open: [Node, number][] = [[node, 1]];

  for (let each = open.pop(); each !== undefined; each = open.pop()) {
    const [inner, depth] = each;

    if (isBlock(inner)) {
      deepest = Math.max(deepest, depth);
      for (const child of inner.children) {
        open.push([child, depth + 1]);
      }
    }
  }

  return deepest;
}

// A copy of the stylesheet at `index`, inside the blocks `context` opens.
function copyOf(index: number, context: string): string {
  return `${index}${context}`;
}

// The blocks an import's conditions open, as `@media print{@layer b{`.
function openingOf(conditions: string): string {
  return blocksOf(conditions)
    .map((block) => `@${block.name}${block.params === "" ? "" : ` ${block.params}`}{`)
    .join("");
}

/* Where each copy of a stylesheet an import reaches is written, a copy being the stylesheet
   inside the blocks the conditions of the imports that reach it open: at the last import that
   reaches that copy, in the order a browser applies them, each import's stylesheet whole where
   the import stands. Each is keyed by its copy and names its parent's copy and the import's
   place among the parent's, as `0@layer b{:1`. A browser applies every copy, so of those under
   the same blocks the last wins every tie, and writing it alone gives the same cascade; copies
   under different blocks each weigh differently, so each is written. The stylesheets no import
   reaches come first in `roots`, then the first of each set that only import each other, each
   written where it stands unless an import reaches it last.

   The last import of each copy in that order is its first met walking the order backwards: a
   stylesheet's imports from its last, each before what it imports. Each copy is walked once,
   since its others hold the same imports, and an import of a stylesheet the walk is inside is
   skipped, as a browser skips an import of a stylesheet that imports it. */
function lastImports(
  count: number,
  imports: readonly (readonly { request: string; conditions: string }[])[],
  targetOf: (index: number, request: string) => number | undefined,
): { roots: number[]; writtenAt: Map<string, string> } {
  const targetsOf = imports.map((each, index) => each.map(({ request }) => targetOf(index, request)));
  const openingsOf = imports.map((each) => each.map(({ conditions }) => openingOf(conditions)));
  const reached = new Set<number>();
  const reach = (from: number): void => {
    const queue = [from];

    reached.add(from);
    while (queue.length > 0) {
      for (const target of targetsOf[queue.pop()!]!) {
        if (target !== undefined && !reached.has(target)) {
          reached.add(target);
          queue.push(target);
        }
      }
    }
  };
  const imported = new Set(targetsOf.flat().filter((target) => target !== undefined));
  const roots: number[] = [];

  for (const pass of [(index: number) => !imported.has(index), (index: number) => !reached.has(index)]) {
    for (let index = 0; index < count; index++) {
      if (pass(index) && !reached.has(index)) {
        roots.push(index);
        reach(index);
      }
    }
  }

  const writtenAt = new Map<string, string>();
  const walked = new Set<string>();

  for (const root of roots.toReversed()) {
    if (walked.has(copyOf(root, ""))) {
      continue;
    }
    walked.add(copyOf(root, ""));

    const stack = [{ index: root, context: "", next: targetsOf[root]!.length - 1 }];
    // How many times each stylesheet is on the stack, which an import of it is inside.
    const inside = new Map([[root, 1]]);

    while (stack.length > 0) {
      const top = stack.at(-1)!;

      if (top.next < 0) {
        stack.pop();
        inside.set(top.index, inside.get(top.index)! - 1);
        continue;
      }

      const at = top.next--;
      const target = targetsOf[top.index]![at];

      if (target === undefined || (inside.get(target) ?? 0) > 0) {
        continue;
      }

      const context = top.context + openingsOf[top.index]![at]!;
      const copy = copyOf(target, context);

      if (!walked.has(copy)) {
        walked.add(copy);
        writtenAt.set(copy, `${copyOf(top.index, top.context)}:${at}`);
        inside.set(target, (inside.get(target) ?? 0) + 1);
        stack.push({ index: target, context, next: targetsOf[target]!.length - 1 });
      }
    }
  }

  return { roots, writtenAt };
}

/* A walk through the stylesheets an import reaches, which yields the walk
   through each stylesheet it reaches. */
interface Walk extends Generator<Walk, void, undefined> {}

/* Takes `start`, and each walk it yields to its end before the walk that
   yielded it goes on, as calls would, however long a chain of imports is,
   without deepening the call stack. */
function walk(start: Walk): void {
  const walks = [start];

  while (walks.length > 0) {
    const step = walks.at(-1)!.next();

    if (step.done) {
      walks.pop();
    } else {
      walks.push(step.value);
    }
  }
}

/* The stylesheets an import can reach, by index: each source, then each file
   `add` adds, and the source or file an import from one reaches, if any. */
function graphOf(sources: readonly Source[], host: Host) {
  const { paths } = host;
  // The file each stylesheet was read from, which its imports start from; none for a package's source.
  const files: (string | undefined)[] = sources.map((source) => stylesheetOf(source)?.file);
  // Each file a source replaces, or a bundle reached, as the system resolves it, and each package name.
  const listed = new Map<string, number>();
  const named = new Map<string, number>();

  for (const [index, source] of sources.entries()) {
    const sheet = stylesheetOf(source);

    if (sheet !== undefined) {
      listed.set(host.realPath(paths.resolve(sheet.file)), index);
    } else if ("replaces" in source.delivery) {
      for (const specifier of source.delivery.replaces) {
        const file = host.fileOf(specifier);

        if (file === undefined) {
          named.set(specifier, index);
        } else {
          listed.set(host.realPath(file), index);
        }
      }
    }
  }

  return {
    files,
    listed,
    /** Adds a file a bundle reached, as the system resolves it, and returns its index. */
    add(file: string): number {
      files.push(file);
      listed.set(file, files.length - 1);

      return files.length - 1;
    },
    /** The stylesheet an import from the one at `index` reaches, if any. */
    targetOf(index: number, request: string): number | undefined {
      const file = files[index];

      if (file === undefined || request === "" || hasScheme(request)) {
        return undefined;
      }

      const dir = paths.dirname(paths.resolve(file));
      const path = pathOf(request);
      const beside = host.realPath(paths.resolve(dir, path));
      const found =
        listed.get(beside) ??
        (/\.[^/\\]+$/.test(path) ? undefined : listed.get(host.realPath(`${paths.resolve(dir, path)}.css`)));

      if (found !== undefined || /^\.{0,2}[/\\]/.test(path) || paths.isAbsolute(path)) {
        return found === index ? undefined : found;
      }

      // A package by its exact name, without the prefix a tool writes before it.
      const byName = named.get(request.replace(TOOL_PREFIX, ""));

      if (byName !== undefined) {
        return byName;
      }

      const resolved = host.resolveImport?.(request, dir);
      const target = resolved === undefined ? undefined : listed.get(host.realPath(resolved));

      return target === index ? undefined : target;
    },
  };
}

/**
 * The folder of the package `file` lies in, as the system resolves `file`: the folder after the
 * last `node_modules`, as `node_modules/kit` or `node_modules/@acme/kit`, so a package pnpm stores
 * in `node_modules/.pnpm/kit@1.0.0/node_modules/kit` is that folder, or nothing outside one.
 */
export function packageOf(file: string, paths: Paths): string | undefined {
  const parts = file.split(/[/\\]/);
  // Windows reads `Node_Modules` as the same folder.
  const isModules = (part: string) => (paths.sep === "\\" ? part.toLowerCase() : part) === "node_modules";
  const at = parts.findLastIndex(isModules);

  if (at === -1 || at === parts.length - 1) {
    return undefined;
  }

  const isScoped = parts[at + 1]!.startsWith("@") && at + 2 < parts.length;

  return parts.slice(0, at + (isScoped ? 3 : 2)).join(paths.sep);
}

/** Whether `file` lies in `folder`, by whole segments, compared as `paths` compares them. */
export function isInside(folder: string, file: string, paths: Paths): boolean {
  const relative = paths.relative(folder, file);

  return !paths.isAbsolute(relative) && !/^\.\.(?:[/\\]|$)/.test(relative);
}

// The imports the stylesheet `name` writes, in order: what each names, as written, and its conditions.
function importsIn(css: string, name: string): { request: string; conditions: string }[] {
  return parseFile(name, css)
    .filter((node) => node.kind === "statement" && /^\s*@import\b/i.test(node.text))
    .map((node) => {
      const text = (node as { text: string }).text.trim();
      const match = IMPORT.exec(text.endsWith(";") ? text.slice(0, -1).trimEnd() : text);

      return {
        request: match === null ? "" : (match[2] ?? match[3]?.trim() ?? match[5] ?? ""),
        conditions: match?.[6] ?? "",
      };
    });
}

// The layer an import's conditions name, if any.
function layersOf(conditions: string): string[] {
  return blocksOf(conditions).flatMap((block) => (block.name === "layer" ? [block.params] : []));
}

/* Adds to `found` each layer `nodes` name, standing in `scope`, in the order they name them:
   with an `@layer` statement or block, or an import's `layer()`. A block of conditions, as
   `@media`, names its layers only where its conditions apply. */
function layersIn(nodes: readonly Node[], scope: Scope, found: Scope[] = []): Scope[] {
  for (const node of nodes) {
    if (node.kind === "statement") {
      const text = node.text.trim().replace(/;$/, "").trimEnd();

      if (/^@layer\b/i.test(text)) {
        for (const name of text.slice("@layer".length).split(",")) {
          found.push(within(scope, [{ name: "layer", params: name }]));
        }
      } else if (/^@import\b/i.test(text)) {
        const blocks = blocksOf(IMPORT.exec(text)?.[6] ?? "");

        if (blocks.some((block) => block.name === "layer")) {
          found.push(within(scope, blocks));
        }
      }
    } else if (node.kind === "group" && /^@layer$/i.test(node.name)) {
      const layer = within(scope, [{ name: "layer", params: node.prelude.trim().slice(node.name.length) }]);

      found.push(layer);
      layersIn(node.children, layer, found);
    } else if (node.kind === "group" && /^@(?:media|supports|container)$/i.test(node.name)) {
      layersIn(node.children, { path: scope.path, conditions: `${scope.conditions}${node.prelude.trim()}{` }, found);
    } else if (isBlock(node)) {
      layersIn(node.children, scope, found);
    }
  }

  return found;
}

// What an import names, without a query or a fragment.
function pathOf(request: string): string {
  return request.replace(/[?#][\s\S]*$/, "");
}

// A URL, as `https://…`, or a path from the site's root, which names no file to bundle.
function isUrl(path: string): boolean {
  return path === "" || hasScheme(path) || /^[/\\]/.test(path);
}

// Whether `path` starts with a URL's scheme, as `https:`, rather than a tool's prefix, as `npm:`.
function hasScheme(path: string): boolean {
  return SCHEME.test(path) && !TOOL_PREFIX.test(path);
}
