import path from "node:path";

import { bundleOf, type FileContent, mentionsInBundle, scanProject } from "../core/build.ts";
import { ask, type Candidates } from "../core/claims.ts";
import { assertNodeVersion } from "../node.ts";
import { walkOf, reportOf, fromDisk } from "../project.ts";
import { languagesOf } from "../readers.ts";
import { type CheckedConfig, type Source, stylesheetOf } from "../source.ts";
import { eachSelector } from "../trim.ts";
import {
  answer,
  type FileShown,
  linesOf,
  markOf,
  type Query,
  showsUnclaimed,
  type SourceOutcome,
  type WhyAnswer,
} from "../why.ts";
import { type CommandOptions } from "./args.ts";
import { labelled } from "./check.ts";
import { optionsFor, within, configsOf, entriesOf, resolvedOutput } from "./configs.ts";
import { type CliIo } from "./io.ts";

/* Answers `frisket why` for each config, as lines under its name when the file
   exports a list, or with `--json` as one document. */
export async function explainQueries(options: CommandOptions, query: Query, io: CliIo): Promise<string[]> {
  const { entries, read } = await entriesOf(await configsOf(options, io), options, io);
  const lines: string[] = [];
  const configs: (WhyAnswer & { config: string | null })[] = [];

  for (const entry of entries) {
    const explain = () => explainQuery(optionsFor(options, entry), entry.config, query, io, read);
    // oxlint-disable-next-line no-await-in-loop -- one config at a time, as a build reads them
    const answered = await within(entry, explain);

    configs.push({ config: entry.label ?? null, ...answered });
    lines.push(...labelled(entry, linesOf(answered)));
  }

  // The query as a selector writes it, as `.card` or `.nav .item`.
  const asked = query.kind === "name" ? markOf(query.name) : query.selector;

  return options.isJson ? [JSON.stringify({ frisket: "why", query: asked, configs })] : lines;
}

/* Answers `frisket why` for one config: the same scan and trimming as a build,
   with what each file showed kept, and no stylesheet or report written. The
   output, when one is named, is left out of the files read, as a build leaves
   it out. */
async function explainQuery(
  options: CommandOptions,
  config: CheckedConfig,
  query: Query,
  io: CliIo,
  read: readonly FileContent[] | undefined,
): Promise<WhyAnswer> {
  assertNodeVersion(io.nodeVersion);

  const given = options.output ?? config.output?.trim();
  const found: [file: string, candidates: Candidates, text: string | undefined][] = [];
  const languages = languagesOf(config.languages ?? {}, "the config");
  const scan = fromDisk({
    entries: [...(config.content ?? []), ...options.content],
    files: [],
    read,
    cwd: io.cwd,
    output: given === undefined ? undefined : resolvedOutput(path.resolve(io.cwd, given)),
    given,
    walk: walkOf(config, reportOf(options, config, io.cwd)),
    nodeVersion: io.nodeVersion,
  });
  const engine = await scanProject(config, scan, (file, candidates, text) => found.push([file, candidates, text]));
  // Whether the query is a class no source claims, which the scan does not look for, so each file's runs of text are read for it again.
  const isUnclaimed =
    query.kind === "name" &&
    query.name.role === "class" &&
    !config.sources.some((source) => ask(source, () => source.isClass(query.name.name)));
  const shown: FileShown[] = found.map(([file, candidates, text]) => {
    const seen = engine.claims.shown(file, candidates);

    return { file, text, shown: seen, showsUnclaimed: isUnclaimed && showsUnclaimed(query, candidates, seen) };
  });
  const sources: SourceOutcome[] = [];
  // A stylesheet as the command line or the config named it, relative to the folder the command runs in.
  const nameOf = (source: Source): string => {
    const file = stylesheetOf(source)?.file;

    return file === undefined ? source.name : path.relative(io.cwd, file).replaceAll("\\", "/");
  };

  const decisions = new Map<Source, SourceOutcome["kept"]>();
  const { selectors } = await engine.emit(
    config.sources.map((source) => ({ source })),
    {
      isNoting: true,
      read: (trimmed) =>
        config.bundle === true ? mentionsInBundle(bundleOf(config, trimmed, { ...scan, output: undefined })) : [],
      onRules(source, tree, emptied) {
        const kept: SourceOutcome["kept"][number][] = [];
        const comments = stylesheetOf(source)?.keptByComment();

        eachSelector(tree, (selector, full, rule) => {
          const by = comments?.get(rule);

          kept.push({
            selector,
            resolved: full.text,
            isEmpty: emptied.has(rule),
            ...(by && { comment: `${by.comment} at ${nameOf(source)}:${by.line}` }),
          });
        });
        decisions.set(source, kept);
      },
    },
  );

  for (const source of config.sources) {
    const importers = shown.flatMap(({ file, shown: { modules } }) => {
      const reads = modules?.get(source);

      return reads === undefined ? [] : [{ file, reads }];
    });

    sources.push({
      name: nameOf(source),
      isStylesheet: stylesheetOf(source) !== undefined,
      kept: decisions.get(source)!,
      dropped: [...(selectors.get(source) ?? [])],
      isKeepingRendered: engine.isKeepingRendered(source),
      lost: engine.lost(source),
      ...(importers.length > 0 && { importers }),
    });
  }

  return answer(query, {
    cwd: io.cwd,
    files: shown,
    keep: config.keep ?? [],
    languages,
    found: engine.found(),
    components: engine.components(),
    claimants: (name) => engine.claims.claimants(name).map(nameOf),
    descriptions: (name) =>
      engine.claims.claimants(name).flatMap((source) => {
        const said = source.describe?.(name);

        return said === undefined ? [] : [`${nameOf(source)}: ${said}`];
      }),
    sources,
  });
}
