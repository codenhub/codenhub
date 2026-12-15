import fs from "node:fs";
import path from "node:path";

/* A `content` entry that starts with `!` leaves out the files it matches, as
   stories and tests that name classes no page uses. */
export interface ContentEntries {
  // The entries that name files to read.
  include: string[];
  // The globs of the `!` entries, without the `!`.
  exclude: string[];
}

/* Splits `content` into what it reads and what it leaves out, and fails, in
   the words a message starts with, on a `!` entry with no glob after it, or a
   second `!`, which a glob would read as negating the first. */
export function splitContent(entries: readonly string[]): ContentEntries {
  const include: string[] = [];
  const exclude: string[] = [];

  for (const entry of entries) {
    if (!entry.startsWith("!")) {
      include.push(entry);
      continue;
    }

    const glob = entry.slice(1);

    if (glob.trim() === "") {
      throw new Error(`content "${entry}" leaves out nothing; write a glob after the !, as in "!**/*.stories.*".`);
    }
    if (glob.startsWith("!")) {
      throw new Error(
        `content "${entry}" starts with more than one !; write one, as in "!${glob.replace(/^!+/, "")}".`,
      );
    }
    exclude.push(glob);
  }

  return { include, exclude };
}

/* Whether a `!` entry leaves out `file`, an absolute path. A relative glob is
   matched against the path from `base`, the folder the entries are read from,
   with a leading `./` dropped, as a glob that reads files drops it. */
export function isExcluded(exclude: readonly string[], base: string, file: string): boolean {
  return exclude.some((glob) =>
    path.isAbsolute(glob)
      ? path.matchesGlob(file, glob)
      : path.matchesGlob(path.relative(base, file), glob.replace(/^(?:\.[\\/])+/, "")),
  );
}

/* A `!` entry that names a folder matches none of the files in it, so it
   fails, in the words a message starts with, with the glob that does. */
export function assertNoFolder(exclude: readonly string[], base: string): void {
  for (const glob of exclude) {
    if (fs.statSync(path.resolve(base, glob), { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(
        `content "!${glob}" is a folder, and leaves out no file; leave out the files in it, as in "!${trimSeparators(glob)}/**".`,
      );
    }
  }
}

/* A loop rather than `/[\\/]+$/`, which retries from every separator in a run
   of them and takes quadratic time on an entry of many slashes. */
function trimSeparators(glob: string): string {
  let end = glob.length;

  while (end > 0 && (glob[end - 1] === "/" || glob[end - 1] === "\\")) {
    end -= 1;
  }

  return glob.slice(0, end);
}
