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
  readonly MutationObserver: new (callback: (records: GuardRecord[]) => void) => {
    observe(target: GuardElement, options: { subtree: boolean; childList: boolean; attributes: boolean }): void;
    disconnect(): void;
  };
}

/**
 * Tests the page now and whenever an element is added or an attribute set, and reports each entry
 * that matches an element, once. Only entries that lack a name the change brought are tested. A
 * selector the page cannot parse counts as a match, with the reason. Returns what stops it.
 */
export function runGuard(
  entries: readonly GuardEntry[],
  send: (report: GuardReport) => void,
  page: GuardPage,
): () => void {
  const byKey = new Map<string, number[]>();
  const reported = new Set<number>();

  entries.forEach((entry, index) => {
    for (const key of entry.keys) {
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
  const report = (index: number, reason?: string): void => {
    const { selector, source, missing } = entries[index]!;
    const keep = missing.length === 0 ? "" : `; add to keep: ${JSON.stringify(missing)}`;
    const where = `${selector} (${source})`;

    reported.add(index);
    page.console.warn(
      reason === undefined
        ? `frisket: ${where} was trimmed, and an element of this page matches it${keep}`
        : `frisket: ${where} cannot be tested in this page, so it counts as a match: ${reason}${keep}`,
    );
    send({ source, selector, page: page.location.pathname, ...(reason !== undefined && { reason }) });
  };
  const test = (keys: Set<string>): void => {
    const candidates = new Set<number>();

    for (const key of keys) {
      for (const index of byKey.get(key) ?? []) {
        if (!reported.has(index)) {
          candidates.add(index);
        }
      }
    }
    for (const index of candidates) {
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
  test(atLoad);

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
    if (keys.size > 0) {
      test(keys);
    }
  });

  observer.observe(page.document.documentElement, { subtree: true, childList: true, attributes: true });

  return () => observer.disconnect();
}
