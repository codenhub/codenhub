/* The guard's code in the page. `runGuard` is sent to the browser as its own
   text, through `Function.prototype.toString`, so it refers to nothing outside
   its body: no import, no module-level name, and only the page's objects it is
   given. The package has no DOM types, so the few it uses are written here. */

/** A selector the trim removed, as the page tests it. */
export interface GuardEntry {
  /** The removed selector with nesting resolved, as the report and `frisket check` name it. */
  readonly selector: string;
  readonly source: string;
  /** The names the report found missing, which is the `keep` entry that brings the rule back. */
  readonly missing: readonly string[];
  /** The selector as the page tests it: states such as `:hover` and pseudo-elements left out. */
  readonly test: string;
  /** Each missing name as the page holds it: `c:` a class, `e:` an element, `i:` an id, `a:` an attribute. */
  readonly keys: readonly string[];
}

/** What the page tells the dev server: which entry matched, where, and why it could not be tested. */
export interface GuardReport {
  readonly source: string;
  readonly selector: string;
  readonly page: string;
  readonly reason?: string;
}

export interface GuardElement {
  readonly nodeType: number;
  readonly localName: string;
  readonly id: string;
  readonly classList: Iterable<string>;
  readonly attributes: Iterable<{ readonly name: string }>;
  querySelectorAll(selector: string): Iterable<GuardElement>;
}

interface GuardRecord {
  readonly type: string;
  readonly target: GuardElement;
  readonly attributeName: string | null;
  readonly addedNodes: Iterable<GuardElement>;
}

export interface GuardPage {
  readonly document: {
    readonly documentElement: GuardElement;
    querySelector(selector: string): unknown;
    querySelectorAll(selector: string): Iterable<GuardElement>;
  };
  readonly location: { readonly pathname: string };
  readonly console: { warn(message: string): void };
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(timer: unknown): void;
  readonly MutationObserver: new (callback: (records: GuardRecord[]) => void) => {
    observe(
      target: GuardElement,
      options: { subtree: boolean; childList: boolean; attributes: boolean; characterData: boolean },
    ): void;
    disconnect(): void;
  };
}

/**
 * Tests the page now and after it changes, and reports each entry that matches an element, once.
 * An entry is tested once every name the report found missing has appeared on the page, and again
 * after each later change, at most once per `WAIT` milliseconds: a match can follow from a change
 * elsewhere in its selector, as a `.card` rendered inside a `.dark` already there. A selector the
 * page cannot parse counts as a match, with the reason. Returns what stops it.
 */
export function runGuard(
  entries: readonly GuardEntry[],
  send: (report: GuardReport) => void,
  page: GuardPage,
): () => void {
  const WAIT = 100;
  const byKey = new Map<string, number[]>();
  // For each entry, how many of its missing names the page has not shown yet.
  const unseen = new Map<number, number>();
  const seen = new Set<string>();
  // The entries whose missing names have all appeared and that have not matched yet.
  const ready = new Set<number>();
  let timer: unknown;

  entries.forEach((entry, index) => {
    const keys = new Set(entry.keys);

    unseen.set(index, keys.size);
    for (const key of keys) {
      const list = byKey.get(key);

      if (list === undefined) {
        byKey.set(key, [index]);
      } else {
        list.push(index);
      }
    }
  });

  const keysOf = (element: GuardElement, into: Set<string>): void => {
    into.add(`e:${element.localName.toLowerCase()}`);
    if (element.id !== "") {
      into.add(`i:${element.id}`);
    }
    for (const name of element.classList) {
      into.add(`c:${name}`);
    }
    for (const { name } of element.attributes) {
      into.add(`a:${name.toLowerCase()}`);
    }
  };
  const note = (keys: Set<string>): void => {
    for (const key of keys) {
      if (!seen.has(key)) {
        seen.add(key);
        for (const index of byKey.get(key) ?? []) {
          const left = unseen.get(index)! - 1;

          unseen.set(index, left);
          if (left === 0) {
            ready.add(index);
          }
        }
      }
    }
  };
  const report = (index: number, reason?: string): void => {
    const { selector, source, missing } = entries[index]!;
    const keep = missing.length === 0 ? "" : `; add to keep: ${JSON.stringify(missing)}`;
    const where = `${selector} (${source})`;

    ready.delete(index);
    page.console.warn(
      reason === undefined
        ? `frisket: ${where} was trimmed, and an element of this page matches it${keep}`
        : `frisket: ${where} cannot be tested in this page, so it counts as a match: ${reason}${keep}`,
    );
    send({ source, selector, page: page.location.pathname, ...(reason !== undefined && { reason }) });
  };
  const test = (): void => {
    timer = undefined;
    for (const index of ready) {
      try {
        if (page.document.querySelector(entries[index]!.test) !== null) {
          report(index);
        }
      } catch (error) {
        report(index, error instanceof Error ? error.message : String(error));
      }
    }
  };

  const atLoad = new Set<string>();

  for (const element of page.document.querySelectorAll("*")) {
    keysOf(element, atLoad);
  }
  note(atLoad);
  test();

  const observer = new page.MutationObserver((records) => {
    const keys = new Set<string>();

    for (const record of records) {
      if (record.type === "attributes" && record.attributeName !== null) {
        // The element's class or id as it is now, and the attribute's name.
        keysOf(record.target, keys);
      }
      for (const node of record.addedNodes) {
        // Elements only: text and comments hold no name.
        if (node.nodeType === 1) {
          keysOf(node, keys);
          for (const inner of node.querySelectorAll("*")) {
            keysOf(inner, keys);
          }
        }
      }
    }
    note(keys);
    if (ready.size > 0 && timer === undefined) {
      timer = page.setTimeout(test, WAIT);
    }
  });

  // Text too, which a selector such as `:empty` reads.
  observer.observe(page.document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });

  return () => {
    observer.disconnect();
    page.clearTimeout(timer);
  };
}
