/* The dev server's guard: the selectors the trim removed, sent to the page as
   a module that tests them, and the line the terminal prints for each one a
   page reports, once per server. */

import { forMatching, type RemovedSelector } from "../check.ts";
import { unescapeIdent } from "../trim.ts";
import { type GuardEntry, type GuardReport, runGuard } from "./guard-client.ts";

/** The module the guard is served as. */
export const GUARD_MODULE = "virtual:frisket-guard";
/** The event a page sends for a removed selector that matched. */
export const GUARD_EVENT = "frisket:match";

// A page's path is echoed to the terminal, so a longer one is cut.
const MAX_PAGE = 300;
const MAX_REASON = 300;
// As is a selector and its stylesheet's name, which a package's stylesheet writes.
const MAX_SELECTOR = 300;
const MAX_SOURCE = 300;

/**
 * The entries the page tests: each removed selector once per source, as the page can test it, and
 * none that lacks no name, which can never match, or that leaves nothing to test.
 */
export function guardEntriesOf(removed: readonly RemovedSelector[]): GuardEntry[] {
  const seen = new Set<string>();

  return removed.flatMap(({ source, selector, missing }) => {
    const test = forMatching(selector);
    const key = `${source}\n${selector}`;

    if (test === undefined || missing.length === 0 || seen.has(key)) {
      return [];
    }
    seen.add(key);

    return [{ selector, source, missing, test, keys: missing.map(keyOf) }];
  });
}

// A missing name as the report writes it, `.md\:grid` or `[data-state]`, as the page holds it.
function keyOf(name: string): string {
  if (name.startsWith(".")) {
    return `c:${unescapeIdent(name.slice(1))}`;
  }
  if (name.startsWith("#")) {
    return `i:${unescapeIdent(name.slice(1))}`;
  }
  if (name.startsWith("[")) {
    return `a:${name.slice(1, -1).toLowerCase()}`;
  }

  return `e:${name.toLowerCase()}`;
}

/** The guard's module: its code and the entries, which it tests again when the trim changes. */
export function guardModuleOf(entries: readonly GuardEntry[]): string {
  return [
    `const runGuard = ${runGuard.toString()};`,
    `const stop = runGuard(${JSON.stringify(entries)}, (report) => import.meta.hot?.send(${JSON.stringify(GUARD_EVENT)}, report), globalThis);`,
    "if (import.meta.hot) {",
    "  import.meta.hot.accept();",
    "  import.meta.hot.dispose(stop);",
    "}",
    "",
  ].join("\n");
}

/**
 * The line for a page's report, or none when it names no entry the guard sent or one already
 * reported. The page is any script the dev server serves to, so only the entry's own text reaches
 * the terminal, beside the page's path, each cut and stripped of control characters.
 */
export class GuardLog {
  readonly #reported = new Set<string>();

  lineFor(data: unknown, entries: readonly GuardEntry[]): string | undefined {
    if (typeof data !== "object" || data === null) {
      return undefined;
    }

    const { source, selector, page, reason } = data as Partial<Record<keyof GuardReport, unknown>>;
    // Strict equality, so a value the page sent is never converted, which could throw.
    const entry = entries.find((each) => each.source === source && each.selector === selector);

    if (entry === undefined || this.#reported.has(keyOfEntry(entry))) {
      return undefined;
    }
    this.#reported.add(keyOfEntry(entry));

    const where = `${clean(entry.selector, MAX_SELECTOR)} (${clean(entry.source, MAX_SOURCE)})`;
    // JSON escapes the C0 controls but writes U+007F–U+009F as they are, which a terminal reads as one.
    const missing = JSON.stringify(entry.missing).replaceAll(
      /[\u007f-\u009f]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    const keep = `; add to keep: ${missing}`;
    const at = typeof page === "string" ? ` at ${clean(page, MAX_PAGE)}` : "";

    return typeof reason === "string"
      ? `${where} cannot be tested in the page${at}, so it counts as a match: ${clean(reason, MAX_REASON)}${keep}`
      : `${where} matched an element${at}${keep}`;
  }

  // The entries no page has reported yet, which a page loading the guard now tests.
  unreported(entries: readonly GuardEntry[]): GuardEntry[] {
    return entries.filter((entry) => !this.#reported.has(keyOfEntry(entry)));
  }
}

function keyOfEntry({ source, selector }: GuardEntry): string {
  return `${source}\n${selector}`;
}

function clean(text: string, max: number): string {
  // oxlint-disable-next-line no-control-regex -- control characters are what it removes
  const plain = text.replaceAll(/[\u0000-\u001f\u007f-\u009f]/g, "");

  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}
