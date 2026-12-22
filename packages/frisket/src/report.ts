import { mkdir, open, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { REPORT_HEAD, type Report } from "./core/report.ts";

export { REPORT_HEAD, reportOf } from "./core/report.ts";
export type { DroppedSelector, KeptName, KeptSelector, Report } from "./core/report.ts";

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
