/* Each trimmer the benchmark runs, on a case's stylesheet and files, with the
   setup its documentation gives and the case's `keep` names as its safelist. */

import path from "node:path";

import { PurgeCSS } from "purgecss";

import { build } from "../build.ts";
import { shownByKeep } from "../core/keep.ts";
import { css } from "../source.ts";
import { type Case, stylesheetOf } from "./measure.ts";

export async function runFrisket(item: Case): Promise<string> {
  const { css: output } = await build(
    // Only `content`: the rest of the case holds `pages/`, the answers the run is measured against.
    { stylesheets: [css(stylesheetOf(item))], content: [...item.content], keep: [...item.keep], scan: false },
    { cwd: item.dir, minify: false },
  );

  return output;
}

/** PurgeCSS with its default extractor, as its documentation sets it up. */
export async function runPurgecss(item: Case): Promise<string> {
  const shown = shownByKeep(item.keep, item.name);
  // `Shown` marks an element `<`, an id `#`, and an attribute `[`; PurgeCSS's safelist takes the bare name.
  const standard = [...shown.classes, ...[...shown.names].map((name) => name.slice(1))];
  // PurgeCSS reads both lists as globs, where a backslash escapes, so a Windows path is written with `/`.
  const glob = (file: string): string => file.replaceAll("\\", "/");
  const [result] = await new PurgeCSS().purge({
    content: item.content.map((entry) => glob(path.join(item.dir, entry))),
    css: [glob(stylesheetOf(item))],
    safelist: { standard: [...standard, ...shown.patterns] },
  });

  return result?.css ?? "";
}

export const TOOLS = { frisket: runFrisket, PurgeCSS: runPurgecss } as const;
