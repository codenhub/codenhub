/* The one way a scan reads files, for the command, its watch, `build()`,
   `frisket/browser`, and both plugins: each file in order, read ahead, and a
   file whose stamp is the same as at the last scan shows what it showed then,
   whatever the stylesheets came to define. `Reads` holds what each file
   showed, and only the files the last scan read; for `dropUnreferenced`, that
   is the file's text in lower case, which takes half the memory a set of its
   words took. Stamps come from the host, so this module reads no file itself. */

import type { Candidates } from "./claims.ts";

export class Reads<Result = Candidates> {
  #files = new Map<string, { readonly stamp: string; readonly result: Result }>();

  // What the last scan found in `file`, when its stamp then was `stamp`.
  reuse(file: string, stamp: string | undefined): Result | undefined {
    const recorded = this.#files.get(file);

    return stamp !== undefined && recorded?.stamp === stamp ? recorded.result : undefined;
  }

  /* Takes what a scan found in each file, in place of what the last found. A
     file with no stamp is read again: one a write may yet change unseen, or
     one whose read depends on the sources, which the caller gives no stamp. */
  replace(files: Iterable<readonly [file: string, stamp: string | undefined, result: Result]>): void {
    const next = new Map<string, { readonly stamp: string; readonly result: Result }>();

    for (const [file, stamp, result] of files) {
      if (stamp !== undefined) {
        next.set(file, { stamp, result });
      }
    }
    this.#files = next;
  }

  // Forgets `file`, which changed since the last scan read it, so the next scan reads it again.
  forget(file: string): void {
    this.#files.delete(file);
  }
}

/** What reading one file gave: what the last scan found in it, or its text, with its stamp. */
type Read<Result> = { readonly stamp: string | undefined } & (
  | { readonly reused: Result; readonly text?: undefined }
  | { readonly reused?: undefined; readonly text: string | undefined }
);

/** How a scan reads an item: its file, its stamp, taken before its text, and its text, or nothing when it is gone. */
export interface ReadOf<Item> {
  file(item: Item): string;
  stamp(item: Item): string | undefined | Promise<string | undefined>;
  text(item: Item): string | undefined | Promise<string | undefined>;
}

/* Each item, in order, with what `reads` kept for its file while its stamp
   holds, or else its text, read ahead. The stamp is taken before the text, so
   a write while the file is read changes the stamp the next scan compares. */
export function readEach<Item, Result>(
  items: Iterable<Item>,
  reads: Reads<Result> | undefined,
  how: ReadOf<Item>,
): AsyncGenerator<[Item, Read<Result>]> {
  return readAhead(items, async (item): Promise<Read<Result>> => {
    const stamp = reads === undefined ? undefined : await how.stamp(item);
    const reused = reads?.reuse(how.file(item), stamp);

    return reused === undefined ? { stamp, text: await how.text(item) } : { stamp, reused };
  });
}

/* How many files a scan reads ahead of the one whose words it reads, so a
   disk slow to open a file, as Windows with a virus scanner, opens several at
   once; 2,000 small files read in a third of the time with 8. */
const READ_AHEAD = 8;

/* Each item with what `read` gave for it, in order, while the next items are
   read: a broad glob holds only the text of the files read ahead. A read that
   fails fails in its turn, and one started ahead of it is never awaited. */
async function* readAhead<Item, Read>(
  items: Iterable<Item>,
  read: (item: Item) => Promise<Read>,
): AsyncGenerator<[Item, Read]> {
  const iterator = items[Symbol.iterator]();
  const ahead: [Item, Promise<Read>][] = [];
  let next = iterator.next();
  const askAhead = (): void => {
    for (; next.done !== true && ahead.length < READ_AHEAD; next = iterator.next()) {
      const reading = read(next.value);

      // oxlint-disable-next-line promise/prefer-await-to-then -- awaited in its turn, which rethrows
      reading.catch(() => undefined);
      ahead.push([next.value, reading]);
    }
  };

  for (askAhead(); ahead.length > 0; askAhead()) {
    const [item, reading] = ahead.shift()!;

    // oxlint-disable-next-line no-await-in-loop -- one item at a time, in order
    yield [item, await reading];
  }
}
