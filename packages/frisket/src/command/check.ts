import path from "node:path";

import { findFiles, readFiles, UnmatchedEntryError } from "@codenhub/file-scanner";

import { loadPeers, type Match, matchPages, type RemovedSelector } from "../check.ts";
import { type Content } from "../core/build.ts";
import { slashed } from "../core/paths.ts";
import { assertNodeVersion } from "../node.ts";
import { walkOf } from "../project.ts";
import { type CheckedConfig, unmatchedMessage } from "../source.ts";
import { type CommandOptions, MISSING_PAGES } from "./args.ts";
import { buildCss } from "./build.ts";
import { type Entry, optionsFor, within, configsOf, entriesOf } from "./configs.ts";
import { type CliIo } from "./io.ts";

/* Runs the trim in memory, then tests each selector it removed against the
   built pages, one page at a time, for each config in turn. Exits with 1 when
   one matches, so CI can stop a deploy. */
export async function checkAndTell(options: CommandOptions, io: CliIo): Promise<number> {
  assertNodeVersion(io.nodeVersion);

  const { entries, read } = await entriesOf(await configsOf(options, io), options, io);
  // Each config's own pages, or --pages for one that names none; every config needs some.
  const pagesOf = entries.map((entry) =>
    within(entry, async () => {
      const own = entry.config.pages;

      if (own === undefined && options.pages.length === 0) {
        throw new Error(MISSING_PAGES);
      }

      return own === undefined ? findPages(options.pages, io.cwd, "--pages") : findPages(own, io.cwd, "pages");
    }),
  );
  const pages = await Promise.all(pagesOf);
  const peers = await loadPeers();
  let code = 0;

  for (const [index, entry] of entries.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, so its lines stay together
    const lines = await within(entry, () =>
      checkEntry(optionsFor(options, entry), entry.config, pages[index]!, peers, io, read),
    );

    if (lines.hasMatch) {
      code = 1;
    }
    for (const line of labelled(entry, lines.lines)) {
      io.stdout(line);
    }
  }

  return code;
}

async function checkEntry(
  options: CommandOptions,
  config: CheckedConfig,
  pages: ReadonlySet<string>,
  peers: Awaited<ReturnType<typeof loadPeers>>,
  io: CliIo,
  read: readonly Content[] | undefined,
): Promise<{ lines: string[]; hasMatch: boolean }> {
  const removed: RemovedSelector[] = [];

  await buildCss(config, {
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    read,
    cwd: io.cwd,
    output: undefined,
    given: undefined,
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
  const keep = [...new Set(matches.flatMap((match) => match.missing))];

  return {
    lines: [
      ...matches.map(describeMatch),
      `Checked ${count(pageCount, "page")}: ${count(matches.length, "removed selector")} ${matches.length === 1 ? "matches" : "match"} an element.`,
      ...(keep.length === 0 ? [] : [`To keep every selector above, add to keep: ${JSON.stringify(keep)}`]),
    ],
    hasMatch: matches.length > 0,
  };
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

function describeMatch(match: Match & { reason?: string }): string {
  const where = `${match.selector} (${match.source})`;
  const keep = match.missing.length === 0 ? "" : ` Add to keep: ${JSON.stringify(match.missing)}`;

  if (match.reason !== undefined) {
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
