/* The breakage benchmark: what a trimmer removes that a page needs. Each case
   under `fixtures/breakage` is a project written the way one stack writes
   classes, with the HTML its pages render in each state they reach. A selector
   of the original stylesheet is needed when it matches an element of one of
   those pages, as `frisket check` tests one; it is lost when a tool's output
   no longer holds it. Both stylesheets go through Lightning CSS first, so a
   selector reads the same in each whatever the tool wrote. */

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { transform } from "lightningcss";

import { forMatching, loadPeers } from "../check.ts";
import { eachSelector, parse, type Node } from "../trim.ts";

export const CASES = fileURLToPath(new URL("../../fixtures/breakage/", import.meta.url));

/** A case's `case.json`. */
export interface Case {
  readonly name: string;
  readonly dir: string;
  /** The stack the case writes classes as, for the comparison page. */
  readonly stack: string;
  /** The stylesheet to trim: relative to the case, or a package path, as `bootstrap/dist/css/bootstrap.css`. */
  readonly stylesheet: string;
  /** Globs of the project's files, relative to the case. */
  readonly content: readonly string[];
  /** Each name a script adds that no file shows, as `frisket`'s `keep` writes it. */
  readonly keep: readonly string[];
}

export interface Result {
  /** The bytes of the output, minified by Lightning CSS. */
  readonly bytes: number;
  /** Each needed selector the output lost, with its at-rules, as `@media (width>=768px) .a`. */
  readonly lost: readonly string[];
}

type Peers = Awaited<ReturnType<typeof loadPeers>>;

const require = createRequire(import.meta.url);

export function readCases(): Case[] {
  return readdirSync(CASES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = path.join(CASES, entry.name);
      const json = JSON.parse(readFileSync(path.join(dir, "case.json"), "utf8")) as Omit<
        Case,
        "name" | "dir" | "keep"
      > & {
        keep?: string[];
      };

      return { name: entry.name, dir, ...json, keep: json.keep ?? [] };
    });
}

export function stylesheetOf(item: Case): string {
  return item.stylesheet.startsWith(".") ? path.join(item.dir, item.stylesheet) : require.resolve(item.stylesheet);
}

/** Each page of a case, as `pages/*.html`. */
export function pagesOf(item: Case): { file: string; text: string }[] {
  const dir = path.join(item.dir, "pages");

  return readdirSync(dir)
    .filter((file) => file.endsWith(".html"))
    .map((file) => ({ file, text: readFileSync(path.join(dir, file), "utf8") }));
}

/** `css` as Lightning CSS minifies it, without the comments it keeps, as frisket's head. */
export function normalize(css: string, file: string): string {
  return transform({ filename: file, code: Buffer.from(css), minify: true, errorRecovery: true })
    .code.toString()
    .replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

/** Each selector of a minified stylesheet, keyed with the at-rules around it, as `@media (width>=768px) .a`. */
export function selectorsOf(minified: string): Map<string, string> {
  const selectors = new Map<string, string>();
  const walk = (nodes: readonly Node[], context: string): void => {
    for (const node of nodes) {
      if (node.kind === "group") {
        walk(node.children, `${context}${node.prelude} `);
      } else if (node.kind === "rule") {
        eachSelector([node], (_, resolved) => {
          const text = resolved.text.trim();

          selectors.set(context + text, text);
        });
      }
    }
  };

  walk(parse(minified), "");

  return selectors;
}

/** The selectors of `original` that match an element of `pages`, keyed as `selectorsOf` keys them. */
export function neededBy(
  original: ReadonlyMap<string, string>,
  pages: readonly { file: string; text: string }[],
  peers: Peers,
): Set<string> {
  const documents = pages.map((page) => peers.parse(page.text));
  const needed = new Set<string>();

  for (const [key, selector] of original) {
    const testable = forMatching(selector);
    const test = testable === undefined ? undefined : peers.compile(testable);

    if (typeof test === "function" && documents.some((page) => test(page))) {
      needed.add(key);
    }
  }

  return needed;
}

export async function measure(item: Case, output: string, peers?: Peers): Promise<Result & { needed: number }> {
  const file = stylesheetOf(item);
  const original = selectorsOf(normalize(readFileSync(file, "utf8"), file));
  const minified = normalize(output, "output.css");
  const kept = selectorsOf(minified);
  const needed = neededBy(original, pagesOf(item), peers ?? (await loadPeers()));

  return {
    bytes: Buffer.byteLength(minified),
    lost: [...needed].filter((key) => !kept.has(key)).sort(),
    needed: needed.size,
  };
}
