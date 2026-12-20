/* What a scan of files on disk read from each, for the next scan of the same
   files, as the command's watch builds again: a file whose stamp is the same
   shows what it showed, whatever the stylesheets came to define. It holds what
   each file shows, never its text, and only the files the last scan read. */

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
