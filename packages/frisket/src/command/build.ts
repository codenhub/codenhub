import * as fs from "node:fs/promises";
import path from "node:path";

import { copyAssets } from "../assets.ts";
import { type RemovedSelector } from "../check.ts";
import { buildMaps } from "../core/build-map.ts";
import { buildCss as buildFrom, type CopyAssets } from "../core/build.ts";
import { slashed } from "../core/paths.ts";
import type { Reads } from "../core/reads.ts";
import type { SourceMap } from "../core/sourcemap.ts";
import { NODE_HOST } from "../host.ts";
import { minify } from "../minify.ts";
import { assertNodeVersion } from "../node.ts";
import { writeOutput, assertReplaceable, assertMapReplaceable, notAFile } from "../output.ts";
import { type ScanOptions, walkOf, fromDisk } from "../project.ts";
import { assertReportReplaceable, type Report, writeReport } from "../report.ts";
import { type Kept, keptLine } from "../savings.ts";
import { type CheckedConfig } from "../source.ts";
import { type CommandOptions, MISSING_OUTPUT } from "./args.ts";
import {
  type Entry,
  optionsFor,
  within,
  type Entries,
  reportOrFail,
  resolvedOutput,
  stylesheetFiles,
} from "./configs.ts";
import { type CliIo, BIN } from "./io.ts";

// Builds each config, returning the files each one's bundle read, with what a watch keeps of each one's read, when it keeps one.
export async function buildAndTell(
  options: CommandOptions,
  { entries, read }: Entries,
  io: CliIo,
  readsOf?: (entry: Entry) => Reads,
): Promise<(readonly string[])[]> {
  const bundled: (readonly string[])[] = [];

  for (const entry of entries) {
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, so its lines stay together and a failure stops the rest
    bundled.push(await buildEntryAndTell(options, entry, io, { read, reads: readsOf?.(entry) }));
  }

  return bundled;
}

/* Builds one config, from `scan.read` when given, returning the files its
   bundle read or copied, with its stylesheets, which a config that lists no
   sources finds anew each build. */
export async function buildEntryAndTell(
  options: CommandOptions,
  entry: Entry,
  io: CliIo,
  scan: Pick<ScanOptions, "read" | "reads"> = {},
): Promise<readonly string[]> {
  const { output, report, notices, kept, bundled } = await within(entry, () =>
    buildFile(optionsFor(options, entry), entry.config, io, scan),
  );
  const { size } = await fs.stat(output);

  for (const notice of notices) {
    io.stderr(`${BIN}: ${entry.label === undefined ? "" : `${entry.label}: `}${notice}`);
  }
  io.stdout(`${slashed(output, path.sep)} ${size} bytes`);
  if (report !== undefined) {
    io.stdout(`${slashed(report.file, path.sep)}: ${report.summary}`);
  }
  // Both as the system resolves them, so a stylesheet named and one the bundle found are named alike from a link.
  const root = NODE_HOST.realPath(io.cwd);

  for (const each of kept) {
    io.stdout(keptLine({ ...each, file: NODE_HOST.realPath(each.file) }, root));
  }

  return [...stylesheetFiles(entry.config), ...bundled];
}

async function buildFile(
  options: CommandOptions,
  config: CheckedConfig,
  io: CliIo,
  { read, reads }: Pick<ScanOptions, "read" | "reads"> = {},
): Promise<{
  output: string;
  report: { file: string; summary: string } | undefined;
  notices: readonly string[];
  kept: readonly Kept[];
  bundled: readonly string[];
}> {
  assertNodeVersion(io.nodeVersion);

  const entries = [...(config.content ?? []), ...options.content];
  const given = options.output ?? config.output?.trim();

  if (given === undefined) {
    throw new Error(MISSING_OUTPUT);
  }
  // `path.resolve` drops a trailing separator, and would write a file named after the folder.
  if (/[/\\]$/.test(given)) {
    throw new Error(notAFile(given, "a folder"));
  }

  const output = path.resolve(io.cwd, given);
  const reportGiven = options.report ?? config.report?.trim();
  const reportFile = reportGiven === undefined ? undefined : path.resolve(io.cwd, reportGiven);

  const resolved = resolvedOutput(output);
  if (reportFile !== undefined) {
    const target = resolvedOutput(reportFile);

    if (path.relative(resolved, target) === "") {
      throw new Error(`the report and the output are both ${given}; name another file for the report.`);
    }
    if (config.sourceMap === true && path.relative(`${resolved}.map`, target) === "") {
      throw new Error(`the report and the source map are both ${given}.map; name another file for the report.`);
    }
  }
  await assertReplaceable(entries, given, io.cwd, output);
  if (config.sourceMap === true) {
    await assertMapReplaceable(`${output}.map`, `${given}.map`);
  }
  if (reportFile !== undefined) {
    await reportOrFail(reportGiven!, () => assertReportReplaceable(reportFile));
  }

  const built = await buildCss(config, {
    entries,
    files: [],
    read,
    reads,
    cwd: io.cwd,
    output: resolved,
    given,
    walk: walkOf(config, reportFile),
    shouldMinify: options.shouldMinify,
    isReporting: reportFile !== undefined,
    isMeasuring: true,
    // The copies go first, so one that fails leaves the last stylesheet in place.
    copyAssets: (css, stylesheets) => copyAssets(css, resolved, io.cwd, stylesheets),
    nodeVersion: io.nodeVersion,
  });
  const { report, kept, notices, bundled } = built;

  // The map first, so the stylesheet never names a map that is not there yet.
  if (built.map !== undefined) {
    await writeOutput(JSON.stringify(built.map), `${output}.map`, `${given}.map`);
  }
  await writeOutput(built.css, output, given);
  if (reportFile === undefined || report === undefined) {
    return { output, report: undefined, notices, kept, bundled };
  }
  await reportOrFail(reportGiven!, () => writeReport(reportFile, report));

  return {
    output,
    report: { file: reportFile, summary: report.summary },
    notices,
    kept,
    bundled,
  };
}

/* The shared build, reading the content from disk. */
export async function buildCss(
  config: CheckedConfig,
  options: ScanOptions & {
    shouldMinify: boolean;
    /** Whether to note what is removed, for the report. */
    isReporting: boolean;
    /** Where to note each selector removed, with nesting resolved, for `check`. */
    removed?: RemovedSelector[];
    /** Whether to measure how much of each plain stylesheet the trim kept. */
    isMeasuring?: boolean;
    /** With `bundle`, copies the files the stylesheet names, before it is minified. */
    copyAssets?: CopyAssets;
  },
): Promise<{
  css: string;
  /** The source map of `css`, with `sourceMap`. */
  map: SourceMap | undefined;
  report: Report | undefined;
  notices: readonly string[];
  /** How much of each plain stylesheet the trim kept. */
  kept: readonly Kept[];
  /** Each file the bundle read, then each file it copied. */
  bundled: readonly string[];
}> {
  assertNodeVersion(options.nodeVersion);

  return buildFrom(config, {
    ...fromDisk(options),
    output: options.output,
    minify: options.shouldMinify ? minify : undefined,
    copyAssets: options.copyAssets,
    isReporting: options.isReporting,
    removed: options.removed,
    isMeasuring: options.isMeasuring,
    maps: buildMaps,
  });
}
