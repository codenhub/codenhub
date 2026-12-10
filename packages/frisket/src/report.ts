import { mkdir, open, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import type { OnDrop } from "./tree.ts";
import type { Dropped } from "./unreferenced.ts";

/** A selector a build removed: the source it came from, the selector as written, and the names it lacks. */
export interface DroppedSelector {
  readonly source: string;
  readonly selector: string;
  /** The names no file shows, as a selector writes them; none when the selector can never match. */
  readonly missing: readonly string[];
}

/** What a report starts with, which marks it as one frisket wrote. */
export const REPORT_HEAD = /^\s*\{\s*"frisket"\s*:\s*"report"/;

/** What a build removed and why, as `--report` and the plugins' `report` option write it. */
export interface Report {
  /** Marks the file as a report, which no route reads back for the names it lists. */
  readonly frisket: "report";
  /** One line counting what was removed, as `Dropped 3 selectors and 1 custom property.` */
  readonly summary: string;
  readonly selectors: readonly DroppedSelector[];
  /** The custom properties, keyframes, and fonts `dropUnreferenced` removed. */
  readonly unreferenced: readonly Dropped[];
}

/** A hook for `cssOf` that adds each selector `source` drops to `selectors`. */
export function collectInto(selectors: DroppedSelector[], source: string): OnDrop {
  return (selector, missing) => selectors.push({ source, selector, missing });
}

export function reportOf(selectors: readonly DroppedSelector[], unreferenced: readonly Dropped[]): Report {
  const counts = [
    count(selectors.length, "selector"),
    count(unreferenced.filter(({ kind }) => kind === "property").length, "custom property", "custom properties"),
    count(unreferenced.filter(({ kind }) => kind === "keyframes").length, "@keyframes rule"),
    count(unreferenced.filter(({ kind }) => kind === "font-face").length, "@font-face rule"),
  ].filter((part, index) => index === 0 || !part.startsWith("0 "));
  const listed = counts.length === 1 ? counts[0]! : `${counts.slice(0, -1).join(", ")} and ${counts.at(-1)!}`;

  return { frisket: "report", summary: `Dropped ${listed}.`, selectors, unreferenced };
}

/** Writes the report as JSON to `file`, creating its folder. */
export async function writeReport(file: string, report: Report): Promise<void> {
  await assertReportReplaceable(file);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(report, undefined, 2)}\n`);
}

/* Fails unless `file` is missing, holds only whitespace, or is a report
   frisket wrote: a report path that names a page or a stylesheet by mistake
   would otherwise lose it to JSON. What is not a file is refused too. */
export async function assertReportReplaceable(file: string): Promise<void> {
  let head: string;

  try {
    if (!(await stat(file)).isFile()) {
      throw new Error("it is not a file; name a file for the report.");
    }

    const handle = await open(file);

    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(256), 0, 256, 0);

      head = buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") {
      return;
    }
    throw error;
  }
  if (head.trim() !== "" && !REPORT_HEAD.test(head)) {
    throw new Error("it holds something other than a report frisket wrote; name another file, or delete it first.");
  }
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
