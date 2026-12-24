import path from "node:path";

import { findFiles, readFiles, UnmatchedEntryError } from "@codenhub/file-scanner";

import { loadPeers, matchPages, type RemovedSelector } from "../check.ts";
import { slashed } from "../core/paths.ts";
import { realPathsOf } from "../host.ts";
import { assertNodeVersion } from "../node.ts";
import { type ScanOptions, walkOf } from "../project.ts";
import { unmatchedMessage } from "../source.ts";
import { type CommandOptions, MISSING_PAGES } from "./args.ts";
import { buildCss } from "./build.ts";
import { type Entry, optionsFor, within, configsOf, entriesOf, resolvedOutput } from "./configs.ts";
import { type CliIo } from "./io.ts";

/** What `check` found for one config, as `--json` writes it. */
export interface CheckAnswer {
  /** The config's name when the file exports a list, else `null`. */
  readonly config: string | null;
  /** The line the command ends with, as `Checked 2 pages: 1 removed selector matches an element.` */
  readonly summary: string;
  readonly pages: number;
  /** Each removed selector that matches a page, or that cannot be checked, with the reason. */
  readonly matches: readonly (RemovedSelector & {
    readonly pages: readonly string[];
    readonly reason: string | null;
  })[];
  /** The `keep` entries that bring back every selector matched. */
  readonly keep: readonly string[];
}

/* Runs the trim in memory, then tests each selector it removed against the
   built pages, one page at a time, for each config in turn. Exits with 1 when
   one matches, so CI can stop a deploy. */
export async function checkAndTell(options: CommandOptions, io: CliIo): Promise<number> {
  assertNodeVersion(io.nodeVersion);

  const configs = await configsOf(options, io);
  const inputs = configs.linked === undefined ? configs.entries : [configs.linked];
  // Each config's own pages, or --pages for one that names none; every config needs some.
  const pagesOf = inputs.map((entry) =>
    within(entry, async () => {
      const own = entry.config.pages;

      if (own === undefined && options.pages.length === 0) {
        throw new Error(MISSING_PAGES);
      }

      return own === undefined ? findPages(options.pages, io.cwd, "--pages") : findPages(own, io.cwd, "pages");
    }),
  );
  const pages = await Promise.all(pagesOf);
  // A built page could otherwise supply the very name we need to catch, even
  // in another config or when looking for the stylesheets the source pages link.
  const resolve = realPathsOf();
  const checked = new Set(pages.flatMap((files) => Array.from(files, resolve)));
  const isCheckedPage = (file: string) => checked.has(resolve(file));
  const { entries, read } = await entriesOf(configs, options, io, { isCheckedPage });
  const peers = await loadPeers();
  const answers: CheckAnswer[] = [];

  for (const [index, entry] of entries.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, so its lines stay together
    const answer = await within(entry, () =>
      checkEntry(optionsFor(options, entry), entry, pages[configs.linked === undefined ? index : 0]!, peers, io, {
        read,
        isCheckedPage,
      }),
    );

    answers.push(answer);
    if (!options.isJson) {
      for (const line of labelled(entry, linesOf(answer))) {
        io.stdout(line);
      }
    }
  }
  if (options.isJson) {
    io.stdout(JSON.stringify({ frisket: "check", configs: answers }));
  }

  return answers.some(({ matches }) => matches.length > 0) ? 1 : 0;
}

async function checkEntry(
  options: CommandOptions,
  { config, label }: Entry,
  pages: ReadonlySet<string>,
  peers: Awaited<ReturnType<typeof loadPeers>>,
  io: CliIo,
  scan: Pick<ScanOptions, "read" | "isCheckedPage">,
): Promise<CheckAnswer> {
  const removed: RemovedSelector[] = [];
  // What build writes is never read, as build reads nothing it writes: the source map beside the output names every class it keeps.
  const given = options.output ?? config.output?.trim();

  await buildCss(config, {
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    ...scan,
    cwd: io.cwd,
    output: given === undefined ? undefined : resolvedOutput(path.resolve(io.cwd, given)),
    given,
    walk: walkOf(config, config.report === undefined ? undefined : path.resolve(io.cwd, config.report.trim())),
    shouldMinify: false,
    isReporting: false,
    removed,
    nodeVersion: io.nodeVersion,
  });

  const { matches, pageCount } = matchPages(
    uniqueRemoved(removed),
    (function* () {
      for (const file of pages) {
        for (const text of readFiles([file], { cwd: io.cwd, failOnUnreadable: true })) {
          yield { file: slashed(path.relative(io.cwd, file), path.sep), text };
        }
      }
    })(),
    peers,
  );
  return {
    config: label ?? null,
    summary: `Checked ${count(pageCount, "page")}: ${count(matches.length, "removed selector")} ${matches.length === 1 ? "matches" : "match"} an element.`,
    pages: pageCount,
    matches: matches.map(({ source, selector, missing, pages: matched, reason }) => ({
      source,
      selector,
      missing,
      pages: matched,
      reason: reason ?? null,
    })),
    keep: [...new Set(matches.flatMap((match) => match.missing))],
  };
}

// The lines `check` prints for one config.
function linesOf({ summary, matches, keep }: CheckAnswer): string[] {
  return [
    ...matches.map(describeMatch),
    summary,
    ...(keep.length === 0 ? [] : [`To keep every selector above, add to keep: ${JSON.stringify(keep)}`]),
  ];
}

/* Each selector once per source: a stylesheet that repeats a rule, as in each
   of its media queries, removes the same selector more than once. */
function uniqueRemoved(removed: readonly RemovedSelector[]): RemovedSelector[] {
  const seen = new Set<string>();

  return removed.filter(({ source, selector }) => {
    const key = `${source}\n${selector}`;

    if (seen.has(key)) {
      return false;
    }
    seen.add(key);

    return true;
  });
}

// The lines for one config, under its name and indented, when the file exports a list.
export function labelled(entry: Entry, lines: readonly string[]): string[] {
  return entry.label === undefined ? [...lines] : [`${entry.label}:`, ...lines.map((line) => `  ${line}`)];
}

function describeMatch(match: CheckAnswer["matches"][number]): string {
  const where = `${match.selector} (${match.source})`;
  const keep = match.missing.length === 0 ? "" : ` Add to keep: ${JSON.stringify(match.missing)}`;

  if (match.reason !== null) {
    return `${where} cannot be checked, so it counts as a match: ${match.reason}.${keep}`;
  }

  return `${where} matches ${match.pages[0]!} (${count(match.pages.length, "page")}).${keep}`;
}

export function count(n: number, one: string): string {
  return `${n} ${n === 1 ? one : `${one}s`}`;
}

/* The files the --pages entries, or a config's pages, name, each once. Every entry has to name a file. */
function findPages(entries: readonly string[], cwd: string, name: string): Set<string> {
  const pages = new Set<string>();

  for (const entry of entries) {
    try {
      for (const file of findFiles([entry], {
        cwd,
        failOnUnmatched: true,
        failOnUnreadable: true,
        skipNodeModules: true,
      })) {
        pages.add(file);
      }
    } catch (error) {
      throw error instanceof UnmatchedEntryError ? new Error(`${name} ${unmatchedMessage(error)}`) : error;
    }
  }

  return pages;
}
