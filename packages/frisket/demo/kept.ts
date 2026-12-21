import { build, type Report } from "frisket/browser";

import { buildConfig, type PlaygroundFile, type PlaygroundState } from "./trim.ts";

/* frisket's report lists only what a build removed, so this tells why a rule
   stayed by building again without each thing that could keep it: with no
   markup, with no `keep` entry, with no `frisket keep` comment, and with one
   file at a time. A rule one of those builds drops was kept by what it left
   out, and that build's report names what the rule lacked. */

/** A name a kept selector needs, and the markup files that show it. */
export interface ShownName {
  readonly name: string;
  readonly files: readonly string[];
}

/** A selector the trim kept, and what kept it. Several reasons can hold at once. */
export interface KeptSelector {
  readonly selector: string;
  /** The names the markup shows, each with its files, when the markup alone keeps the selector. */
  readonly shown: readonly ShownName[];
  /** The `keep` lines that keep it, when the markup alone would not. */
  readonly keptBy: readonly string[];
  /** Whether a `frisket keep` comment keeps it. */
  readonly marked: boolean;
}

export interface KeptReport {
  readonly selectors: readonly KeptSelector[];
  /**
   * The rules frisket keeps with no markup, no `keep` entry, and no comment, as it writes them:
   * they need nothing frisket checks, as `body`, `:root`, and `[open]`.
   */
  readonly unjudged: string;
}

// A comment `frisket keep` reads, written as an empty comment so the rule after it is judged as any other.
const MARKER = /\/\*\s*frisket keep(?: start| end)?\s*\*\//g;
const HEAD = /^\/\*! frisket \*\/\n*/;
const NO_MARKUP: readonly PlaygroundFile[] = [{ path: "empty.html", text: "" }];

// One `keep` line per entry, as `parseKeep` reads them.
function keepLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

type Dropped = ReadonlyMap<string, readonly string[]>;

// Each selector a report lists, by its source and text, with the names it lacks.
function droppedIn(report: Report): Dropped {
  return new Map(report.selectors.map(({ source, selector, missing }) => [`${source}\n${selector}`, missing]));
}

/** Why each selector `report`, the trim of `state`, did not drop was kept. */
export async function explainKept(state: PlaygroundState, report: Report): Promise<KeptReport> {
  const files = state.files.map(({ path, text }) => ({ path: path.trim(), text }));
  const unmarkedCss = state.css.replace(MARKER, "/**/");
  const run = async (next: Partial<PlaygroundState>, markup: readonly PlaygroundFile[]) =>
    build(buildConfig({ ...state, css: unmarkedCss, keep: "", ...next }), { files: markup });

  const dropped = droppedIn(report);
  const bare = await run({}, NO_MARKUP);
  const kept = bare.report.selectors.filter(({ source, selector }) => !dropped.has(`${source}\n${selector}`));
  const lines = keepLines(state.keep);
  const marked =
    unmarkedCss === state.css ? droppedIn(bare.report) : droppedIn((await run({ css: state.css }, NO_MARKUP)).report);
  const byMarkup = droppedIn((await run({}, files)).report);
  const byEntry = await Promise.all(lines.map(async (line) => droppedIn((await run({ keep: line }, files)).report)));
  // With one file, the build of all of them is the build of that one.
  const byFile =
    files.length > 1 ? await Promise.all(files.map(async (file) => droppedIn((await run({}, [file])).report))) : [];

  return {
    selectors: kept.map(({ source, selector, missing }) => {
      const key = `${source}\n${selector}`;
      const markupKeeps = !byMarkup.has(key);

      return {
        selector,
        shown: markupKeeps
          ? missing
              .map((name) => ({
                name,
                files:
                  files.length > 1
                    ? files.filter((_, index) => !byFile[index]!.get(key)?.includes(name)).map(({ path }) => path)
                    : files.map(({ path }) => path),
              }))
              .filter(({ files: showing }) => showing.length > 0)
          : [],
        keptBy: markupKeeps ? [] : lines.filter((_, index) => !byEntry[index]!.has(key)),
        marked: !marked.has(key),
      };
    }),
    unjudged: bare.css.replace(HEAD, ""),
  };
}
