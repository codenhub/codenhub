/* Where each source's CSS goes in the one stylesheet the command writes. A
   source replaces what an import names wherever the import reaches it, as the
   plugins replace it: an `@import` of a listed stylesheet, or of a package
   whose source replaces it, from another listed stylesheet becomes the
   source's CSS, and it is written there alone, not again at its place in
   `sources`, wrapped in the blocks the import's conditions name, as a browser
   applies them to the stylesheet it imports. A browser ignores an `@import`
   after a rule, so one that would land after another source's rules fails the
   build rather than ship a stylesheet without what it imports. */

import { parse, serialize } from "../tree.ts";
import type { Host } from "./build.ts";
import { blocksOf } from "./conditions.ts";
import { type Source, stylesheetOf } from "./stylesheet.ts";

// An `@import` statement: what it names, by a string or a `url()`, and what follows that, such as `layer(base)`.
const IMPORT = /^\s*@import\s*(?:url\(\s*(["']?)(.*?)\1\s*\)|(["'])(.*?)\3)\s*(.*?)\s*;?\s*$/is;
// A statement that may come before an `@import`, or is one.
const BEFORE_RULES = /^\s*(?:\/\*|@(?:charset|layer|namespace|import)\b|$)/i;
const SCHEME = /^[a-z][\d+.a-z-]*:/i;

/**
 * Joins each source's CSS into the stylesheet the command writes, placing each listed
 * stylesheet another listed stylesheet imports where that import was.
 *
 * @param sources - The configuration's sources, in order.
 * @param written - Each source's CSS as the output writes it, its paths rewritten.
 * @param trimmed - Each source's CSS before its paths were rewritten, whose imports name files as written.
 */
export function place(
  sources: readonly Source[],
  written: readonly string[],
  trimmed: readonly string[],
  host: Host,
): string {
  const { paths } = host;
  // Each file a source replaces, as the system resolves it, and each package name.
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

  // The source an import from the stylesheet at `index` reaches, if any.
  const targetOf = (index: number, request: string): number | undefined => {
    const sheet = stylesheetOf(sources[index]!);

    if (sheet === undefined || request === "" || SCHEME.test(request)) {
      return undefined;
    }

    const dir = paths.dirname(paths.resolve(sheet.file));
    const path = request.replace(/[?#][\s\S]*$/, "");
    const beside = host.realPath(paths.resolve(dir, path));
    const found =
      listed.get(beside) ??
      (/\.[^/\\]+$/.test(path) ? undefined : listed.get(host.realPath(`${paths.resolve(dir, path)}.css`)));

    if (found !== undefined || /^\.{0,2}[/\\]/.test(path) || paths.isAbsolute(path)) {
      return found === index ? undefined : found;
    }

    // A package by its exact name, without the `~` webpack writes before it.
    const byName = named.get(/^~[^/\\]/.test(request) ? request.slice(1) : request);

    if (byName !== undefined) {
      return byName;
    }

    const resolved = host.resolveImport?.(request, dir);
    const target = resolved === undefined ? undefined : listed.get(host.realPath(resolved));

    return target === index ? undefined : target;
  };

  // The imports each stylesheet writes, as written and as the output has them, in order.
  const importsOf = (index: number) => {
    const read = (css: string) =>
      parse(css)
        .filter((node) => node.kind === "statement" && /^\s*@import\b/i.test(node.text))
        .map((node) => IMPORT.exec((node as { text: string }).text));
    const asWritten = read(trimmed[index]!);

    return asWritten.map((match) => ({
      request: match === null ? "" : (match[2] ?? match[4] ?? ""),
      conditions: match?.[5] ?? "",
    }));
  };

  const imported = new Set<number>();

  for (const index of sources.keys()) {
    for (const { request } of importsOf(index)) {
      const target = targetOf(index, request);

      if (target !== undefined) {
        imported.add(target);
      }
    }
  }

  const out: string[] = [];
  const placed = new Set<number>();
  let ruleFrom: string | undefined;

  /* Writes the source at `index`, inside the blocks of `outer`, the nearest
     import with conditions that reached it, where no `@import` may stand. */
  const write = (index: number, outer?: { name: string; request: string; conditions: string }): void => {
    placed.add(index);

    const { name } = sources[index]!;
    const imports = importsOf(index);
    let nth = 0;
    let replaced: string | undefined;

    for (const node of parse(written[index]!)) {
      const text = serialize([node]);

      if (node.kind === "statement" && /^\s*@import\b/i.test(node.text)) {
        const { request, conditions } = imports[nth++] ?? { request: "", conditions: "" };
        const target = targetOf(index, request);

        if (target !== undefined) {
          // A package's rules declare layers of their own, which a block would nest.
          if (conditions !== "" && stylesheetOf(sources[target]!) === undefined) {
            throw new Error(
              `${name}: @import "${request}" has conditions (${conditions}), which frisket cannot keep; import it plainly.`,
            );
          }
          replaced ??= request;
          if (!placed.has(target)) {
            const blocks = blocksOf(conditions);

            out.push(blocks.map((block) => `@${block.name}${block.params === "" ? "" : ` ${block.params}`}{`).join(""));
            write(target, blocks.length === 0 ? outer : { name, request, conditions });
            out.push("}".repeat(blocks.length));
          }
          continue;
        }
        if (outer !== undefined) {
          throw new Error(
            `${outer.name}: @import "${outer.request}" has conditions (${outer.conditions}), which frisket cannot write around the @import "${request}" in ${name}; list that file in sources too, or import "${outer.request}" plainly.`,
          );
        }
        if (replaced !== undefined) {
          throw new Error(
            `${name}: @import "${request}" follows @import "${replaced}", which frisket replaces with rules, and an @import after a rule is ignored; move it above @import "${replaced}".`,
          );
        }
        if (ruleFrom !== undefined && ruleFrom !== name) {
          throw new Error(
            `${name}: @import "${request}" would follow the rules of ${ruleFrom} in the output, where browsers ignore it; list ${name} before ${ruleFrom} in sources.`,
          );
        }
      } else if (node.kind !== "statement" || !BEFORE_RULES.test(node.text)) {
        ruleFrom ??= name;
      }
      out.push(text);
    }
  };

  for (const index of sources.keys()) {
    if (!imported.has(index) && !placed.has(index)) {
      write(index);
    }
  }
  // Stylesheets that only import each other, which no other source reaches.
  for (const index of sources.keys()) {
    if (!placed.has(index)) {
      write(index);
    }
  }

  return out.join("");
}
