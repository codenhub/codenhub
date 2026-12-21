import path from "node:path";

import { slashed } from "../core/paths.ts";

// Every message starts with the entry point, as `frisket/vite`, so a reader of a bundler's output knows which plugin stopped the build.
export function pluginError(label: string, message: string, cause?: unknown): Error {
  return new Error(`${label}: ${message}`, cause === undefined ? undefined : { cause });
}

interface CannotRead {
  label: string;
  file: string;
  error: unknown;
  // What makes the plugin stop reading the file, when its permissions cannot change.
  remedy: string;
}

// Node.js's code says why, such as EACCES or EMFILE, without the paths its message repeats.
export function cannotRead({ label, file, error, remedy }: CannotRead): Error {
  const { code } = error as { code?: unknown };

  return pluginError(
    label,
    `cannot read "${slashed(file, path.sep)}"${typeof code === "string" ? ` (${code})` : ""}; fix its permissions or ${remedy}.`,
    error,
  );
}
