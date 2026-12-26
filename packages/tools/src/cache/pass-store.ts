import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const USER_ONLY = 0o700;

/** Which scripts passed, by fingerprint, shared by every worktree of this user. */
export interface PassStore {
  has(key: string): Promise<boolean>;
  /** Records a pass, and drops the records of the months before the last one. */
  add(key: string): Promise<void>;
}

/** Names the month of a date and the one before it, as `2026-12` and `2026-11`. */
function recentMonths(now: Date): [current: string, previous: string] {
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [now.toISOString().slice(0, 7), previous.toISOString().slice(0, 7)];
}

/**
 * Opens the store of passes. A record is an empty file under the month it was made in, so old
 * records are dropped a folder at a time.
 * @param directory Absolute folder of the store, created when a pass is first recorded.
 * @param now Clock, replaced in tests.
 * @returns The store.
 */
export function openPassStore(directory: string, now: () => Date = () => new Date()): PassStore {
  return {
    add: async (key) => {
      const kept = recentMonths(now());
      const month = join(directory, kept[0]);
      await mkdir(month, { mode: USER_ONLY, recursive: true });
      await writeFile(join(month, key), "");
      const outdated = (await readdir(directory)).filter((name) => !kept.includes(name));
      await Promise.all(outdated.map(async (name) => rm(join(directory, name), { force: true, recursive: true })));
    },
    has: async (key) => {
      const found = await Promise.all(
        recentMonths(now()).map(async (month) => {
          try {
            return (await stat(join(directory, month, key))).isFile();
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              return false;
            }
            throw error;
          }
        }),
      );
      return found.includes(true);
    },
  };
}
