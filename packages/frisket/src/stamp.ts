import fs from "node:fs";

import { DiskPace } from "@codenhub/file-scanner";

/* How much older than the scan that read it a file's last change must be for
   a scan to trust its stamp. A file rewritten in the same tick of its
   system's clock, to the same size, keeps its times; once its times are older
   than the scan by more than any common filesystem's tick, FAT's two seconds,
   a write after the read shows in them. A file written that close to a scan
   is read again on the next. */
const SETTLED_MS = 2000;

const stats = new DiskPace();

/* What a file's metadata says of its content, as a scan that started at
   `startedAt` takes it before reading the file: any write changes its change
   time, or its size. Nothing when it changed too close to the scan for a
   later write to show, or when it cannot be read, which reading it says. */
export async function stampOfAsync(file: string, startedAt: number): Promise<string | undefined> {
  try {
    return stampFrom(
      await stats.run(
        () => fs.statSync(file, { bigint: true }),
        () => fs.promises.stat(file, { bigint: true }),
      ),
      startedAt,
    );
  } catch {
    return undefined;
  }
}

function stampFrom(stats: fs.BigIntStats, startedAt: number): string | undefined {
  const changedAt = Number((stats.mtimeNs > stats.ctimeNs ? stats.mtimeNs : stats.ctimeNs) / 1_000_000n);

  return changedAt < startedAt - SETTLED_MS
    ? `${stats.size} ${stats.mtimeNs} ${stats.ctimeNs} ${stats.ino}`
    : undefined;
}
