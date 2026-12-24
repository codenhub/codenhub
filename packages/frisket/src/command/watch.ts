import path from "node:path";

import { assetsFolderOf } from "../assets.ts";
import { isExcluded, splitContent } from "../content.ts";
import { slashed } from "../core/paths.ts";
import { Reads } from "../core/reads.ts";
import { isLeftOut } from "../project.ts";
import { folderOf, type Watch, watch } from "../watch.ts";
import { type CommandOptions } from "./args.ts";
import { buildAndTell, buildEntryAndTell } from "./build.ts";
import { type Entry, type Entries, configsOf, entriesOf, stylesheetFiles } from "./configs.ts";
import { type CliIo, BIN } from "./io.ts";

/** A build again's line: the local time it started, how long it took, and the files that changed, relative to the project. */
function rebuiltLine(at: Date, ms: number, isBuilt: boolean, changed: readonly string[]): string {
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":");
  const what =
    changed.length === 0 ? "a file" : changed.length === 1 ? slashed(changed[0]!, path.sep) : `${changed.length} files`;

  return `${time} ${isBuilt ? "built again" : "failed to build again"} in ${Math.round(ms)} ms, after ${what} changed.`;
}

/* Watches the folders the build reads, then builds, then builds again on each
   change to a file the build read, until `io.signal` aborts, so a change made
   while the first build reads builds again after it. The config was loaded
   once, and Node.js keeps it, so a change to it asks for a restart. Each
   config of a list builds again only for a change in a folder it reads, one
   build at a time, the folders of the files its last bundle read included.
   The stylesheets the pages link build again together, from one read of the
   project. */
export async function watchAndBuild(options: CommandOptions, io: CliIo): Promise<void> {
  const configs = await configsOf(options, io);
  const { linked, file: configFile, label } = configs;
  // A watch for each config, or one for every stylesheet the pages link, which the read finds.
  const watched = linked === undefined ? configs.entries.map(({ config }) => config) : [linked.config];
  const includes = watched.map((config) => splitContent([...(config.content ?? []), ...options.content]).include);
  let entries: readonly Entry[] = [];
  let bundled: (readonly string[])[] = [];
  let building = Promise.resolve();
  // The place of each entry a watch builds again among every entry.
  const builtBy = (index: number): number[] => (linked === undefined ? [index] : entries.map((_, each) => each));
  // The files a watch's builds read: each stylesheet, and the files its last bundle read or copied.
  const readBy = (index: number): string[] =>
    builtBy(index).flatMap((each) => [...stylesheetFiles(entries[each]!.config), ...bundled[each]!]);
  const tell = (error: unknown): void => io.stderr(`${BIN}: ${error instanceof Error ? error.message : String(error)}`);
  // What each config's last build read, by the config and its output, so a build again reads only the files changed since.
  const reads = new Map<string, Reads>();
  const links = new Reads<readonly string[]>();
  const readsOf = (entry: Entry): Reads => {
    const key = JSON.stringify([entry.label, entry.output ?? options.output ?? entry.config.output]);
    let kept = reads.get(key);

    if (kept === undefined) {
      kept = new Reads();
      reads.set(key, kept);
    }

    return kept;
  };
  /* The configs again, as the first build loaded them, with their stylesheets read afresh, and the project read once.
     Whether every one built. */
  const buildAgain = async (indexes: readonly number[]): Promise<boolean> => {
    let again: Entries;
    let isBuilt = true;

    try {
      again = await entriesOf(await configsOf(options, io), options, io, { links });
    } catch (error) {
      tell(error);

      return false;
    }
    for (const index of indexes) {
      const { output } = entries[index]!;
      // A stylesheet a page links keeps its output, though a link added or removed moves it in the list.
      const entry =
        output === undefined
          ? again.entries[index]!
          : (again.entries.find((each) => each.output === output) ?? entries[index]!);

      try {
        // oxlint-disable-next-line no-await-in-loop -- one stylesheet at a time, so its lines stay together
        bundled[index] = await buildEntryAndTell(options, entry, io, { read: again.read, reads: readsOf(entry) });
      } catch (error) {
        tell(error);
        isBuilt = false;
      }
    }

    return isBuilt;
  };
  // Then says when it started, how long it took, and what changed.
  const buildAgainAndTell = async (indexes: readonly number[], changed: readonly string[]): Promise<void> => {
    const at = new Date();
    const start = performance.now();
    const isBuilt = await buildAgain(indexes);

    io.stdout(
      rebuiltLine(
        at,
        performance.now() - start,
        isBuilt,
        changed.map((file) => path.relative(io.cwd, file)),
      ),
    );
  };
  const watches: Watch[] = [];
  // Every watch, so that one that stops, or cannot start, leaves no other holding the process open.
  const closeAll = (): void => {
    for (const watching of watches) {
      watching.close();
    }
  };

  try {
    for (const index of watched.keys()) {
      watches.push(
        watch({
          // Unless scan is false, the build reads the project, so the watcher does too.
          folders: [
            ...(watched[index]!.scan === false ? [] : [io.cwd]),
            ...includes[index]!.map((entry) => folderOf(entry, io.cwd)),
          ],
          // Every watcher owns the file, so none builds again when it changes, and one asks for a restart.
          configFile,
          signal: io.signal ?? new AbortController().signal,
          // oxlint-disable-next-line promise/prefer-await-to-then -- a chain, so the watches build one at a time
          rebuild: (changed) => (building = building.then(() => buildAgainAndTell(builtBy(index), changed))),
          configChanged:
            index === 0
              ? () => io.stderr(`${BIN}: ${label!} changed; restart the command to use it.`)
              : () => undefined,
        }),
      );
    }
  } catch (error) {
    closeAll();
    throw error;
  }

  try {
    const first = await entriesOf(configs, options, io, { links });

    entries = first.entries;
    // Each stylesheet's folder, before the build reads the stylesheet, though only the read of the project found it.
    for (const [index, watching] of watches.entries()) {
      watching.add(
        builtBy(index).flatMap((each) => stylesheetFiles(entries[each]!.config).map((file) => path.dirname(file))),
      );
    }
    bundled = await buildAndTell(options, first, io, readsOf);
  } catch (error) {
    closeAll();
    throw error;
  }

  const outputs = entries.map(({ config, output }) =>
    path.resolve(io.cwd, output ?? options.output ?? config.output!.trim()),
  );
  // Every config's output and report, so that one config's write starts no build of another.
  const written = entries.flatMap(({ config }, index) => {
    const report = options.report ?? config.report?.trim();

    return [
      outputs[index]!,
      ...(config.sourceMap === true || options.isMapping ? [`${outputs[index]!}.map`] : []),
      ...(report === undefined ? [] : [path.resolve(io.cwd, report)]),
    ];
  });
  // And every bundling config's copies.
  const copiedTo = entries.flatMap(({ config }, index) =>
    config.bundle === true ? [assetsFolderOf(outputs[index]!)] : [],
  );

  io.stdout("watching for changes; press Ctrl+C to stop.");
  try {
    await Promise.all(
      watches.map((watching, index) =>
        watching.run({
          read: () => readBy(index).map((file) => path.dirname(file)),
          written,
          copiedTo,
          // A file the content names is read though the walk leaves it out. The glob matcher of `!` entries tells it.
          isSkipped:
            watched[index]!.scan === false
              ? undefined
              : (file) => !isExcluded(includes[index]!, io.cwd, file) && isLeftOut(file, io.cwd, readBy(index)),
        }),
      ),
    );
  } finally {
    closeAll();
  }
}
