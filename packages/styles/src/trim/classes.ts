import * as fs from "node:fs/promises";

import { splitWords } from "@codenhub/scan";

/* How much of a file is read to tell whether this package or its command wrote it. */
export const HEAD_BYTES = 1024;
/* What every stylesheet the command has written starts with: the package's
   head comment, after Tailwind's banner (`scripts/head.mjs`). The complete
   compiled stylesheets carry it too. From 0.9.0 to 0.11.0 the comment went on
   with the checkbox marks' licences, so an output written then matches. */
export const WRITTEN_HEAD = /^\s*(?:\/\*! tailwindcss [^*]*\*\/\s*)?\/\*! @codenhub\/styles\b/;

/* Content is read as text and never run, as Tailwind reads it: every run of
   characters a class name can hold is a word, and a word counts when it is a
   class this package defines. A word that is not one is read again by its
   parts around each colon, so Svelte's `class:primary={isPrimary}` and a Ruby
   `btn: true` are found. A word may hold a dot or a slash, for a utility such
   as `px-1.5`; one that is not a class is read again by its parts around each,
   as the words they were before 0.12.0, so `styles.btn` still finds `btn` and
   every class without a dot or a slash is found where it was. No class starts
   or ends with either, so one at an end is punctuation, as the full stop in
   `// keeps px-1.5.`, and is left off first. */
export function* findClasses(content: string, known: ReadonlySet<string>): Generator<string, void, undefined> {
  for (const raw of splitWords(content, String.raw`\w:\-./`)) {
    const word = raw.replace(/^[./]+|[./]+$/g, "");

    if (known.has(word)) {
      yield word;
    } else if (!/[./]/.test(word)) {
      yield* findInWord(word, known);
    } else {
      // `class:px-1.5`: a part around a colon that is a class only with its dot, and is not read again.
      const parts = word.split(":");
      const dotted = parts.filter((part) => /[./]/.test(part) && known.has(part));
      const rest = parts.map((part) => (dotted.includes(part) ? "" : part)).join(":");

      yield* dotted;

      for (const part of rest.split(/[./]/)) {
        yield* findInWord(part, known);
      }
    }
  }
}

function* findInWord(word: string, known: ReadonlySet<string>): Generator<string, void, undefined> {
  if (known.has(word)) {
    yield word;
  } else if (word.includes(":")) {
    yield* word.split(":").filter((part) => known.has(part));
  }
}

/* A copy of what this package ships, or of what the command wrote, names
   every class it holds, so read as content it kept them all: Django's
   `collectstatic` copies the package's `dist/` into `staticfiles/`, and two
   builds over one folder read each other. A file that starts with the
   package's head is one of them; so is a JSON list of class names holding at
   least half of this version's, as a copy of `purge/classes.json`, which
   0.9.0 to 0.11.0 shipped, does and a safelist does not; so is either of the
   generator's tables, `utilities.json` and `classes.json`, from any version,
   which name every class they write; and so is a file the same as one this
   version ships, such as an aesthetic, which carries no head. */
export async function isPackageCopy(
  content: string,
  droppable: ReadonlySet<string>,
  shipped: ReadonlyMap<number, readonly string[]>,
): Promise<boolean> {
  if (WRITTEN_HEAD.test(content.slice(0, HEAD_BYTES))) {
    return true;
  }
  if (/^\s*\[/.test(content) && isClassList(content, droppable)) {
    return true;
  }
  if (/^\s*\{\s*"tailwind"\s*:/.test(content) && isTable(content, ["variants", "stride", "utilities", "rules"])) {
    return true;
  }
  if (/^\s*\{\s*"classes"\s*:/.test(content) && isTable(content, ["classes", "families", "rules", "at"])) {
    return true;
  }

  for (const file of shipped.get(Buffer.byteLength(content)) ?? []) {
    // oxlint-disable-next-line no-await-in-loop -- rarely more than one file of a size
    if ((await fs.readFile(file, "utf8")) === content) {
      return true;
    }
  }

  return false;
}

// The keys `scripts/build-utilities.mjs` or `scripts/build-classes.mjs` writes.
function isTable(content: string, keys: readonly string[]): boolean {
  let table: unknown;

  try {
    table = JSON.parse(content);
  } catch {
    return false;
  }

  return typeof table === "object" && table !== null && keys.every((key) => key in table);
}

function isClassList(content: string, droppable: ReadonlySet<string>): boolean {
  let list: unknown;

  try {
    list = JSON.parse(content);
  } catch {
    return false;
  }

  return (
    Array.isArray(list) &&
    list.every((item) => typeof item === "string") &&
    list.filter((item: string) => droppable.has(item)).length >= droppable.size / 2
  );
}
