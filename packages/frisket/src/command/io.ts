/* What the command reads from and writes to: its folder, Node.js version, and output streams. */

export interface CliIo {
  cwd: string;
  /** The running Node.js version, as `process.versions.node` gives it. */
  nodeVersion: string;
  stdout(line: string): void;
  stderr(line: string): void;
  /** Ends `--watch` when it aborts, as `Ctrl+C` does. */
  signal?: AbortSignal;
}

export const BIN = "frisket";
