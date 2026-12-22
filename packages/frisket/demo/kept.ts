import type { KeptSelector, Report } from "frisket/browser";

/* frisket's report lists every selector the trim kept and what kept it. The
   page shows in its table the ones the markup, a `keep` entry, or a comment
   kept, and lists apart those that need nothing frisket checks. */

/** The kept selectors, split as the page shows them. */
export interface KeptReport {
  /** The selectors the markup, a `keep` entry, or a `frisket keep` comment kept. */
  readonly selectors: readonly KeptSelector[];
  /** The selectors kept whatever the markup holds, as `:root`, `body`, and `[open]`, one to a line. */
  readonly unjudged: string;
}

// The reasons frisket gives for a name no file needs to show, as configuration.md lists them.
const NEEDS_NO_FILE = new Set(["is on every page", "is set by the browser"]);

/** The selectors `report` lists as kept, split into those something kept and those that need nothing. */
export function splitKept(report: Report): KeptReport {
  const needsNothing = ({ keptBy, names }: KeptSelector) =>
    keptBy === null && names.every(({ reason }) => NEEDS_NO_FILE.has(reason));

  return {
    selectors: report.kept.filter((selector) => !needsNothing(selector)),
    unjudged: report.kept
      .filter(needsNothing)
      .map(({ selector }) => selector)
      .join("\n"),
  };
}
