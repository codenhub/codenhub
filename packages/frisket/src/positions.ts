// A pass can drop a whole group after dropping its children. Keep only the outer edit.
interface Edit {
  start: number;
  anchor: number;
  end: number;
  length: number;
  generated: number;
}

/** One pass over a stylesheet. Offsets inside a replacement point to the start it replaced. */
export class Edits {
  readonly #edits: Edit[] = [];
  #sorted = false;

  replace(start: number, before: number, after = 0, anchor = start): void {
    this.#edits.push({ start, anchor, end: start + before, length: after, generated: 0 });
  }

  original(offset: number): number {
    if (!this.#sorted) {
      this.#sorted = true;
      this.#edits.sort((a, b) => a.start - b.start || b.end - a.end);
      let end = 0;
      let shift = 0;
      let count = 0;

      for (const edit of this.#edits) {
        if (edit.start >= end) {
          edit.generated = edit.start + shift;
          shift += edit.length - (edit.end - edit.start);
          end = edit.end;
          this.#edits[count++] = edit;
        }
      }
      this.#edits.length = count;
    }

    const edit = this.#edits[lastBefore(this.#edits, offset, (entry) => entry.generated)];

    if (edit === undefined) {
      return offset;
    }

    const past = offset - edit.generated - edit.length;

    return past < 0 ? edit.anchor : edit.end + past;
  }
}

// The last start at or before the offset, including consecutive deletions at the same output position.
function lastBefore<T>(items: T[], offset: number, start: (item: T) => number): number {
  let low = 0;
  let high = items.length;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);

    if (start(items[mid]!) <= offset) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low - 1;
}

/** Zero-based line and column, in UTF-16 code units as source maps count them. */
export function positionsIn(text: string) {
  const starts = [0];

  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    starts.push(index + 1);
  }

  return (offset: number) => {
    const line = lastBefore(starts, offset, (start) => start);

    return { line, column: offset - starts[line]!, offset };
  };
}

/** Follow the plugins' edits back through trimming to the text read before expansion. */
export class Positions {
  readonly text: string;
  readonly #passes: Edits[];
  readonly #at: ReturnType<typeof positionsIn>;

  constructor(text: string, expansion: Edits) {
    this.text = text;
    this.#passes = [expansion];
    this.#at = positionsIn(text);
  }

  pass(): Edits {
    const edits = new Edits();

    this.#passes.push(edits);
    return edits;
  }

  original(offset: number) {
    return this.#at(this.#passes.reduceRight((at, pass) => pass.original(at), offset));
  }
}
