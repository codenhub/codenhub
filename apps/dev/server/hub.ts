import { access } from "node:fs/promises";
import { join } from "node:path";

import type { PackageInfo } from "../shared/types.ts";
import type { Runner } from "./run.ts";

/** Where `hub` lives in a worktree. Each worktree runs its own, since its branch may judge differently. */
const HUB_ENTRY = join("packages", "tools", "src", "cli.ts");

/** The envelope version this app reads. A newer `hub` adds fields; a higher version removed or changed one. */
const SUPPORTED_SCHEMA = 1;

/**
 * What reading a worktree's packages produced: the packages; why they cannot be
 * read in this worktree as it stands (`unavailable`, expected and nothing to
 * fix here, such as a branch older than `hub info`); or why reading them failed
 * (`error`, something to look at).
 */
export type PackagesResult = { packages: PackageInfo[] } | { unavailable: string } | { error: string };

function lastLine(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.at(-1) ?? "";
}

/**
 * Parses `hub info --json` output.
 *
 * The output is still read when `hub` failed, because a package whose fact
 * could not be read fails the run while every other fact is reported.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The packages, or why they could not be read.
 */
export function parseInfoOutput(stdout: string, stderr: string): PackagesResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    const reason = lastLine(stderr) || lastLine(stdout);
    // An older hub runs an unknown name as a package script, and fails with this when none defines it.
    if (/unknown command "info"/i.test(reason)) {
      return {
        unavailable:
          "This worktree's hub predates hub info, so its packages cannot be read. They show once its hub has the command.",
      };
    }
    return { error: reason === "" ? "hub info printed nothing." : `hub info failed: ${reason}` };
  }
  const envelope = parsed as { schemaVersion?: unknown; results?: unknown; error?: unknown };
  if (typeof envelope.schemaVersion !== "number" || !Array.isArray(envelope.results)) {
    return { error: "This branch's hub prints an output this app does not read." };
  }
  if (envelope.schemaVersion > SUPPORTED_SCHEMA) {
    return {
      unavailable: `This branch's hub prints schema ${envelope.schemaVersion}, newer than the ${SUPPORTED_SCHEMA} this app reads.`,
    };
  }
  if (typeof envelope.error === "string") {
    return { error: envelope.error };
  }
  return { packages: envelope.results as PackageInfo[] };
}

/**
 * Asks a worktree's own `hub` for every package it holds.
 * @param worktree Absolute worktree path.
 * @param run Program runner.
 * @returns The packages, or why they could not be read.
 */
export async function readPackages(worktree: string, run: Runner): Promise<PackagesResult> {
  const entry = join(worktree, HUB_ENTRY);
  try {
    await access(entry);
  } catch {
    return { unavailable: "This worktree has no hub." };
  }
  try {
    await access(join(worktree, "node_modules"));
  } catch {
    return { unavailable: "Dependencies are not installed. Run pnpm install in this worktree." };
  }
  const result = await run(process.execPath, [entry, "info", "--json"], worktree, 120_000);
  return parseInfoOutput(result.stdout, result.stderr);
}
