/* How much of each plain stylesheet a trim kept, in the line the command
   prints and the Vite plugin logs after a build: both sizes are the engine's
   `Sizes`, measured alike on every route, so the share is what the trim removed. */
import path from "node:path";

export interface Kept {
  /** The stylesheet, as an absolute path. */
  readonly file: string;
  /** The stylesheet's source, named as the report names it. */
  readonly name: string;
  readonly before: number;
  readonly after: number;
}

/** The line for one stylesheet, naming it relative to `from`, the folder the build runs in, with `/` on every system. */
export function keptLine({ file, before, after }: Omit<Kept, "name">, from: string): string {
  // Down, so a stylesheet that kept a rule never reads as 100% trimmed, and never below none.
  const trimmed = before === 0 ? 0 : Math.max(0, Math.floor((1 - after / before) * 100));

  return `${path.relative(from, file).replaceAll("\\", "/")}: kept ${after} of ${before} bytes, ${trimmed}% trimmed`;
}
