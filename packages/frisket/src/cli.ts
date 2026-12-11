#!/usr/bin/env node
import { run } from "./command.ts";

// Ends --watch, which then exits with 0. Without it, a signal ends the build as it would any process.
const stop = new AbortController();

if (process.argv.includes("--watch")) {
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
}

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  nodeVersion: process.versions.node,
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
  signal: stop.signal,
});
