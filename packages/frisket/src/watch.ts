import { existsSync, type FSWatcher, realpathSync, statSync, watch as watchFolder } from "node:fs";
import path from "node:path";

import { isCopyName } from "./assets.ts";

export interface WatchOptions {
  /** The folders to watch, with every folder inside them. */
  readonly folders: readonly string[];
  /** The folders of the files the last build read beyond `folders`, asked for after each build and watched from then on. */
  read?(): readonly string[];
  /** The files the build writes, whose own changes, and their temporary files', start no build. */
  readonly written: readonly string[];
  /** The folders the bundle copies files into, whose copies, and their temporary files, start no build. */
  readonly copiedTo?: readonly string[];
  /** Whether a change to a file in a watched folder starts no build, as one the project's walk leaves out. */
  isSkipped?(file: string): boolean;
  /** The config file, if any, whose change asks for a restart rather than a build. */
  readonly configFile: string | undefined;
  readonly signal: AbortSignal;
  /** How long changes must settle, in milliseconds, before a build. */
  readonly delay?: number;
  /** Builds again; reports its own failure. */
  rebuild(): Promise<void>;
  configChanged(): void;
}

/**
 * Builds again each time a file in `folders` changes, once changes settle, until `signal` aborts.
 * A change during a build starts one more after it.
 */
export async function watch(options: WatchOptions): Promise<void> {
  const { signal, delay = 100 } = options;
  /* Each path as the system resolves it, so a folder reached through a link
     still knows the output it holds, which the event names by the link. */
  const written = options.written.map(realFileOf);
  const copiedTo = (options.copiedTo ?? []).map(realFileOf);
  const configFile = options.configFile === undefined ? undefined : realFileOf(options.configFile);
  let timer: NodeJS.Timeout | undefined;
  let building: Promise<void> | undefined;
  let isDirty = false;
  let hasConfigChanged = false;

  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };
  const flush = async (): Promise<void> => {
    if (hasConfigChanged) {
      hasConfigChanged = false;
      options.configChanged();
    }
    if (!isDirty || building !== undefined || signal.aborted) {
      return;
    }
    isDirty = false;
    building = options.rebuild();
    await building;
    building = undefined;
    if (!signal.aborted) {
      watchAll(options.read?.() ?? []);
    }
    if (isDirty) {
      settle();
    }
  };
  const changed = (file: string | undefined): void => {
    if (file !== undefined && configFile !== undefined && isSame(file, configFile)) {
      hasConfigChanged = true;
    } else if (file === undefined || (!isIgnored(file, written, copiedTo) && options.isSkipped?.(file) !== true)) {
      isDirty = true;
    } else {
      return;
    }
    settle();
  };

  const watchers: FSWatcher[] = [];
  const watched: string[] = [];
  // Each folder no watched folder holds yet, with every folder inside it.
  const watchAll = (folders: readonly string[]): void => {
    for (const folder of outermost(folders)) {
      if (!watched.some((other) => other === folder || isInside(folder, other))) {
        watched.push(folder);
        watchers.push(
          watchFolder(folder, { recursive: true }, (_event, name) =>
            changed(name === null ? undefined : path.join(folder, name.toString())),
          ),
        );
      }
    }
  };

  watchAll([...options.folders, ...(options.read?.() ?? [])]);

  // The config's own folder alone, which is often the project's root, so as not to watch all it holds.
  if (configFile !== undefined) {
    watchers.push(
      watchFolder(path.dirname(configFile), (_event, name) => {
        if (name !== null && isSame(path.join(path.dirname(configFile), name.toString()), configFile)) {
          changed(configFile);
        }
      }),
    );
  }

  await new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
    } else {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }
  });
  clearTimeout(timer);
  for (const watcher of watchers) {
    watcher.close();
  }
  await building;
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
