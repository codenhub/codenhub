/* What a scan of files on disk read from each, for the next scan of the same
   files, as the command's watch builds again: a file whose stamp is the same
   shows what it showed, whatever the stylesheets came to define. It holds what
   each file shows, and only the files the last scan read; for `dropUnreferenced`,
   that is the file's text in lower case, which takes half the memory a set of
   its words took. */

import { type Candidates, NO_CANDIDATES } from "../claims.ts";

export class Reads {
  #files = new Map<string, { readonly stamp: string; readonly candidates: Candidates }>();

  // What the last scan found in `file`, when its stamp then was `stamp`.
  reuse(file: string, stamp: string | undefined): Candidates | undefined {
    const recorded = this.#files.get(file);

    return stamp !== undefined && recorded?.stamp === stamp ? recorded.candidates : undefined;
  }

  /* Takes what a scan found in each file, in place of what the last found. A
     file with no stamp, which a write may yet change unseen, is read again, as
     is one that showed nothing, as a copy of a source's stylesheet, which
     shows nothing only while it is one. */
  replace(files: Iterable<readonly [file: string, stamp: string | undefined, candidates: Candidates]>): void {
    const next = new Map<string, { readonly stamp: string; readonly candidates: Candidates }>();

    for (const [file, stamp, candidates] of files) {
      if (stamp !== undefined && candidates !== NO_CANDIDATES) {
        next.set(file, { stamp, candidates });
      }
    }
    this.#files = next;
  }
}

/* How many files a scan reads ahead of the one whose words it reads, so a
   disk slow to open a file, as Windows with a virus scanner, opens several at
   once; 2,000 small files read in a third of the time with 8. */
const READ_AHEAD = 8;

/* Each item with what `read` gave for it, in order, while the next items are
   read: a broad glob holds only the text of the files read ahead. A read that
   fails fails in its turn, and one started ahead of it is never awaited. */
export async function* readAhead<Item, Read>(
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
