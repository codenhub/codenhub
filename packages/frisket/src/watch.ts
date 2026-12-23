import {
  accessSync,
  constants,
  existsSync,
  type FSWatcher,
  realpathSync,
  statSync,
  watch as watchFolder,
} from "node:fs";
import path from "node:path";

import { isCopyName } from "./assets.ts";
import { slashed } from "./core/paths.ts";
import { systemReason } from "./output.ts";

export interface WatchOptions {
  /** The folders to watch, with every folder inside them. */
  readonly folders: readonly string[];
  /** The config file, if any, whose change asks for a restart rather than a build. */
  readonly configFile: string | undefined;
  readonly signal: AbortSignal;
  /** How long changes must settle, in milliseconds, before a build. */
  readonly delay?: number;
  /**
   * Builds again; reports its own failure. `changed` holds each file that changed since the last build,
   * once, and is empty when the system named none.
   */
  rebuild(changed: readonly string[]): Promise<void>;
  configChanged(): void;
}

/** What the first build wrote and read, which tells a change that builds again from one the build made. */
export interface Built {
  /** The folders of the files the last build read beyond the folders watched, asked for after each build and watched from then on. */
  read?(): readonly string[];
  /** The files the build writes, whose own changes, and their temporary files', start no build. */
  readonly written: readonly string[];
  /** The folders the bundle copies files into, whose copies, and their temporary files, start no build. */
  readonly copiedTo?: readonly string[];
  /** Whether a change to a file in a watched folder starts no build, as one the project's walk leaves out. */
  isSkipped?(file: string): boolean;
}

/** A watch started before the first build, which holds each change until `run` says what that build did. */
export interface Watch {
  /** Watches these folders too, with every folder inside them, from now on. */
  add(folders: readonly string[]): void;
  /**
   * Judges each change held since the watch started, then builds again each time a file in a watched
   * folder changes, once changes settle, until `signal` aborts or the watch closes. A change during a
   * build starts one more after it. Rejects when a folder cannot be watched.
   */
  run(built: Built): Promise<void>;
  /** Stops watching, as when the first build fails or another watch stops. */
  close(): void;
}

/**
 * Watches `folders` from now on, so a change made while the first build reads a file builds again
 * after it. Throws, watching nothing, when one cannot be watched.
 */
export function watch(options: WatchOptions): Watch {
  const { signal, delay = 100 } = options;
  const started = Date.now();
  const configFile = options.configFile === undefined ? undefined : realFileOf(options.configFile);
  // Each change seen before `run`, which only then knows what the build wrote.
  const held: (string | undefined)[] = [];
  let built: (Built & { written: readonly string[]; copiedTo: readonly string[] }) | undefined;
  let timer: NodeJS.Timeout | undefined;
  let building: Promise<void> | undefined;
  let isDirty = false;
  // Each file whose change makes the build dirty, which the next build is told.
  const dirtied = new Set<string>();
  let hasConfigChanged = false;
  // Why the watch stopped, when a folder could not be watched.
  let failure: Error | undefined;
  // Once closed, as when another watch stops while this one builds, a build that ends watches and builds no more.
  let isClosed = false;
  let end: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });

  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };
  const flush = async (): Promise<void> => {
    if (hasConfigChanged) {
      hasConfigChanged = false;
      options.configChanged();
    }
    if (!isDirty || building !== undefined || signal.aborted || isClosed) {
      return;
    }
    isDirty = false;
    const changedFiles = [...dirtied];

    dirtied.clear();
    building = options.rebuild(changedFiles);
    await building;
    building = undefined;
    if (signal.aborted || isClosed) {
      return;
    }
    watchOrStop(built?.read?.() ?? []);
    // Unless that stopped the watch.
    if (isDirty && !isClosed) {
      settle();
    }
  };
  const changed = (file: string | undefined): void => {
    if (built === undefined) {
      held.push(file);

      return;
    }
    if (file !== undefined && configFile !== undefined && isSame(file, configFile)) {
      hasConfigChanged = true;
    } else if (
      file === undefined ||
      (!isIgnored(file, built.written, built.copiedTo) && built.isSkipped?.(file) !== true)
    ) {
      isDirty = true;
      if (file !== undefined) {
        dirtied.add(file);
      }
    } else {
      return;
    }
    settle();
  };

  // Each folder watched with every folder inside it, and the config's folder alone.
  const watchers = new Map<string, FSWatcher>();
  let configWatcher: FSWatcher | undefined;
  const close = (): void => {
    isClosed = true;
    clearTimeout(timer);
    for (const watcher of [...watchers.values(), ...(configWatcher === undefined ? [] : [configWatcher])]) {
      watcher.close();
    }
    watchers.clear();
    end();
  };
  const stop = (error: Error): void => {
    failure ??= error;
    close();
  };
  // Each folder no watched folder holds yet, with every folder inside it.
  const watchAll = (folders: readonly string[]): void => {
    for (const folder of outermost(folders)) {
      if (![...watchers.keys()].some((other) => other === folder || isInside(folder, other))) {
        watchers.set(
          folder,
          watching(
            folder,
            { recursive: true, ignore: (name) => isUnreadable(path.join(folder, name)) },
            (event, name) => {
              if (event === "rename" && !existsSync(folder)) {
                deleted(folder);
              } else {
                changed(name === null ? undefined : path.join(folder, name));
              }
            },
          ),
        );
      }
    }
  };
  // As when a build again read a folder it cannot watch, which stops the watch rather than end the process.
  const watchOrStop = (folders: readonly string[]): void => {
    try {
      watchAll(folders);
    } catch (error) {
      stop(error as Error);
    }
  };
  /* Windows reports a deleted folder it watches as renamed, by its long name,
     over and over until the watch closes, so changes never settled and nothing
     built again; Linux reports it once and then sees nothing there. It builds
     again once, and watches from the nearest folder that exists, as for a
     folder missing at the start, so the folder is seen when it comes back. */
  const deleted = (folder: string): void => {
    const watcher = watchers.get(folder);

    if (watcher === undefined) {
      return;
    }
    watcher.close();
    watchers.delete(folder);
    changed(folder);
    watchOrStop([folder]);
  };
  const watching = (
    folder: string,
    recursive: { recursive: true; ignore: (name: string) => boolean } | undefined,
    listener: (event: string, name: string | null) => void,
  ): FSWatcher => {
    let watcher: FSWatcher;

    try {
      watcher = watchFolder(folder, { ...recursive, encoding: "utf8" }, (event, name) => {
        // A closed watch's last events, as Windows reports for a deleted folder.
        if (watchers.get(folder) === watcher || watcher === configWatcher) {
          listener(event, name);
        }
      });
    } catch (error) {
      throw cannotWatch(folder, error);
    }
    // Linux reports a folder inside it that can no longer be read this way, which would otherwise end the process.
    watcher.on("error", (error) => {
      if ((error as NodeJS.ErrnoException).code === "EACCES" && watchers.get(folder) === watcher) {
        // Watched afresh, which leaves that folder out.
        watcher.close();
        watchers.delete(folder);
        watchOrStop([folder]);
      } else {
        stop(cannotWatch(folder, error));
      }
    });

    return watcher;
  };

  try {
    watchAll(options.folders);
    // The config's own folder alone, which is often the project's root, so as not to watch all it holds.
    if (configFile !== undefined) {
      configWatcher = watching(path.dirname(configFile), undefined, (_event, name) => {
        if (name !== null && isSame(path.join(path.dirname(configFile), name), configFile)) {
          changed(configFile);
        }
      });
    }
  } catch (error) {
    close();
    throw error;
  }

  return {
    add: watchAll,
    async run(given) {
      /* Each path as the system resolves it, so a folder reached through a link
         still knows the output it holds, which the event names by the link. */
      built = { ...given, written: given.written.map(realFileOf), copiedTo: (given.copiedTo ?? []).map(realFileOf) };
      watchAll(given.read?.() ?? []);
      for (const file of held.splice(0)) {
        if (!isOnlyOpened(file, started)) {
          changed(file);
        }
      }
      if (signal.aborted) {
        close();
      } else {
        signal.addEventListener("abort", close, { once: true });
      }
      await ended;
      signal.removeEventListener("abort", close);
      close();
      await building;
      if (failure !== undefined) {
        throw failure;
      }
    },
    close,
  };
}

/* A file or folder the user may not read, which the watch leaves out: Linux
   watches each folder inside a watched one, and one it may not read, such as a
   container's data folder, would stop the whole watch, though `.gitignore`
   leaves it out. The build itself fails on one it reads. Asked again on each
   change to it, so one made readable is seen. Node.js before 24.14 does not
   ask, so there it still stops the watch, with an error naming the folder. */
function isUnreadable(file: string): boolean {
  try {
    accessSync(file, constants.R_OK);

    return false;
  } catch (error) {
    // Any other failure, as of a deleted file, is a change to report.
    return (error as NodeJS.ErrnoException).code === "EACCES";
  }
}

/* The folder Node.js names, which on Linux is the one inside the watched
   folder that it cannot read, with the system's reason and what to do. */
function cannotWatch(folder: string, error: unknown): Error {
  const named = (error as { path?: unknown } | undefined)?.path;
  const file = slashed(typeof named === "string" && named !== "" ? named : folder, path.sep);
  const system = systemReason(error);
  const reason =
    system === undefined
      ? error instanceof Error
        ? error.message
        : String(error)
      : `${system.reason} (${system.code}); check that you can read it and every folder in it`;

  return new Error(`cannot watch ${file}: ${reason}.`, { cause: error });
}

/**
 * The folder a `content` entry reads from: the path before its first glob segment, or the folder
 * of a single file.
 */
export function folderOf(entry: string, cwd: string): string {
  const segments = entry.split(/[\\/]/);
  // Parentheses for an extglob, as `@(pages|views)`.
  const first = segments.findIndex((segment) => /[*?[\]{}()!]/.test(segment));
  const base = path.resolve(cwd, first === -1 ? entry : segments.slice(0, first).join("/") || ".");

  return first === -1 || (existsSync(base) && !statSync(base).isDirectory()) ? path.dirname(base) : base;
}

/* The nearest folder that exists to each, as the system resolves it, leaving
   out each one another already holds: a folder created later is still seen. */
function outermost(folders: readonly string[]): string[] {
  const existing = [...new Set(folders.map((folder) => realpathSync(nearestExisting(path.resolve(folder)))))];

  return existing.filter((folder) => !existing.some((other) => other !== folder && isInside(folder, other)));
}

function nearestExisting(folder: string): string {
  let current = folder;

  while (!existsSync(current) && path.dirname(current) !== current) {
    current = path.dirname(current);
  }

  return current;
}

// The file's folder resolved, the file itself not: an output that is a link is replaced, not followed.
function realFileOf(file: string): string {
  const folder = path.dirname(path.resolve(file));

  return path.join(existsSync(folder) ? realpathSync(folder) : folder, path.basename(file));
}

/* A file or folder that has not changed since `since`, which Windows reports
   as changed when the first build opens it, or a file in it, since that sets
   its access time. Writing, moving, or copying one sets its change time.
   File times come from a coarser clock than Date.now(), one tick of 1 to 16 ms,
   so a save in the tick after the watch starts can count as opened and build
   nothing; it is lost only when the first build read that file earlier in that tick.
   Elsewhere no open is reported, so each change builds: Linux stamps files a tick
   behind too, and judging there lost a save a fast first build made (#1155). */
function isOnlyOpened(file: string | undefined, since: number): boolean {
  if (process.platform !== "win32") {
    return false;
  }
  try {
    const stats = file === undefined ? undefined : statSync(file, { throwIfNoEntry: false });

    return stats !== undefined && Math.max(stats.mtimeMs, stats.ctimeMs) < since;
  } catch {
    // The build reports what it cannot read.
    return false;
  }
}

function isInside(file: string, folder: string): boolean {
  const relative = path.relative(folder, file);

  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/* A file the build writes, its temporary file (`app.css.<hex>.tmp`), a copy
   the bundle writes or its temporary file, one in `.git`, or a folder that
   holds them, which Windows reports as changed when the build writes into it.
   Any other folder's change still builds, as one moved into the project. */
function isIgnored(file: string, written: readonly string[], copiedTo: readonly string[]): boolean {
  return (
    file.split(/[\\/]/).includes(".git") ||
    written.some(
      (target) =>
        isSame(file, target) ||
        (isSame(path.dirname(file), path.dirname(target)) &&
          path.basename(file).startsWith(`${path.basename(target)}.`) &&
          file.endsWith(".tmp")),
    ) ||
    copiedTo.some((folder) => isSame(path.dirname(file), folder) && isCopyName(path.basename(file))) ||
    [...written.map((target) => path.dirname(target)), ...copiedTo].some((folder) => isSame(file, folder))
  );
}

export function isSame(a: string, b: string): boolean {
  const [left, right] = [path.resolve(a), path.resolve(b)];

  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
