import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Vitest calls this once per run, before it starts the workers, which inherit the environment, and calls
// what it returns at the end. A test that fails or forgets its cleanup then leaves nothing behind.
export function setup(): () => void {
  const folder = mkdtempSync(join(tmpdir(), "hub-tests-"));
  // `tmpdir()` reads the first on Linux and macOS and the other two on Windows.
  for (const variable of ["TMPDIR", "TEMP", "TMP"]) {
    process.env[variable] = folder;
  }
  return () => rmSync(folder, { force: true, maxRetries: 3, recursive: true });
}
