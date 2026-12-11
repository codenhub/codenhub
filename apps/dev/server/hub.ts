import { access } from "node:fs/promises";
import { join } from "node:path";

import type { PackageInfo, ReleaseReport, Server, SizeRecord, UnreleasedCommit } from "../shared/types.ts";
import type { Runner } from "./run.ts";
import { badField, PACKAGE_FIELDS, registryEntry, REPORT_FIELDS, server, type Check, type Fields } from "./shapes.ts";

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
export type PackagesResult = { packages: HubPackageInfo[] } | { unavailable: string } | { error: string };

/**
 * One package as `hub info --json` reports it. The page receives less of it, as `PackageInfo`: each
 * entrypoint's totals of the size record, and the release position without its list of commits.
 */
export type HubPackageInfo = Omit<PackageInfo, "release" | "size"> & {
  release: (NonNullable<PackageInfo["release"]> & { commits?: UnreleasedCommit[] }) | null;
  size: SizeRecord | null;
};

function lastLine(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.at(-1) ?? "";
}

/** What a `hub` command printed with `--json`: its results, why it cannot run here, or why it failed. */
export type EnvelopeResult<Result> = { results: Result[] } | { unavailable: string } | { error: string };

/**
 * Parses the envelope every `hub` command prints with `--json`.
 *
 * The output is still read when `hub` failed, because a command reports what it
 * could not do inside the envelope.
 * @param command Command name, for messages.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The results, or why they could not be read.
 */
export function parseEnvelope<Result>(command: string, stdout: string, stderr: string): EnvelopeResult<Result> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    const reason = lastLine(stderr) || lastLine(stdout);
    // An older hub runs an unknown name as a package script, and fails with this when none defines it.
    if (new RegExp(`unknown command "${command}"`, "i").test(reason)) {
      return { unavailable: `This hub predates hub ${command}.` };
    }
    return { error: reason === "" ? `hub ${command} printed nothing.` : `hub ${command} failed: ${reason}` };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { error: "This branch's hub prints an output this app does not read." };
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
  return { results: envelope.results as unknown as Result[] };
}

/**
 * Checks each result of an envelope against the fields this app reads.
 * @param describe Says what is wrong with a result, from its name and the field that failed.
 * @returns The results, or why one cannot be read.
 */
function checkResults<Result>(
  result: EnvelopeResult<unknown>,
  fields: Fields,
  describe: (name: string | null, field: string) => string,
): EnvelopeResult<Result> {
  if (!("results" in result)) {
    return result;
  }
  for (const entry of result.results) {
    const field = badField(fields, entry);
    if (field !== null) {
      const name = typeof entry === "object" && entry !== null && "package" in entry ? entry.package : null;
      return { error: describe(typeof name === "string" ? name : null, field) };
    }
  }
  return { results: result.results as Result[] };
}

function checkEach<Result>(result: EnvelopeResult<unknown>, check: Check, error: string): EnvelopeResult<Result> {
  if (!("results" in result)) {
    return result;
  }
  return result.results.every(check) ? { results: result.results as Result[] } : { error };
}

/**
 * Parses `hub info --json` output.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The packages, or why they could not be read.
 */
export function parseInfoOutput(stdout: string, stderr: string): PackagesResult {
  const result = checkResults<HubPackageInfo>(parseEnvelope("info", stdout, stderr), PACKAGE_FIELDS, (name, field) =>
    field === ""
      ? "This branch's hub reported a package this app does not read."
      : `This branch's hub reported ${name ?? "a package"} with a ${field} this app does not read.`,
  );
  if ("unavailable" in result && result.unavailable.startsWith("This hub predates")) {
    return {
      unavailable:
        "This worktree's hub predates hub info, so its packages cannot be read. They show once its hub has the command.",
    };
  }
  return "results" in result ? { packages: result.results } : result;
}

/** Why a worktree's packages cannot be read before `pnpm install`, which the app reads again for until it ends. */
export const DEPENDENCIES_MISSING = "Dependencies are not installed. Run pnpm install in this worktree.";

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
    return { unavailable: DEPENDENCIES_MISSING };
  }
  const result = await run(process.execPath, [entry, "info", "--json"], worktree, 120_000);
  return parseInfoOutput(result.stdout, result.stderr);
}

/** What npm serves, or why it could not be read. */
export type RegistryResult = { versions: Record<string, string | null>; error: string | null } | { error: string };

/**
 * Reads `registry` from `hub info --json --registry` output. A package npm could not answer for is left out,
 * and named in `error`.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The version of each package npm answered for.
 */
export function parseRegistryOutput(stdout: string, stderr: string): RegistryResult {
  const result = checkEach<{ package: string; isPrivate: boolean; registry?: { version: string | null } | null }>(
    parseEnvelope("info", stdout, stderr),
    registryEntry,
    "This branch's hub reported npm's answer in a shape this app does not read.",
  );
  if (!("results" in result)) {
    return { error: "unavailable" in result ? result.unavailable : result.error };
  }
  const versions: Record<string, string | null> = {};
  const unanswered: string[] = [];
  for (const info of result.results) {
    if (info.isPrivate) {
      continue;
    }
    if (info.registry === undefined || info.registry === null) {
      unanswered.push(info.package);
    } else {
      versions[info.package] = info.registry.version;
    }
  }
  return {
    error: unanswered.length === 0 ? null : `npm did not answer for ${unanswered.join(", ")}.`,
    versions,
  };
}

/**
 * Asks npm, through the `hub` of the checkout the app runs from, which version each public package serves.
 * npm's answer is the same from every worktree, so one read covers them all.
 * @param root Checkout the app runs from.
 * @param run Program runner.
 * @returns The versions, or why they could not be read.
 */
export async function readRegistry(root: string, run: Runner): Promise<RegistryResult> {
  const result = await run(process.execPath, [join(root, HUB_ENTRY), "info", "--json", "--registry"], root, 180_000);
  return parseRegistryOutput(result.stdout, result.stderr);
}

/**
 * Lists development servers through the `hub` of the checkout the app runs from,
 * whose output always matches what this app reads. Servers are a fact about the
 * machine, so any worktree's `hub` would list the same ones.
 * @param root Checkout the app runs from.
 * @param run Program runner.
 * @returns The servers, or why they could not be listed.
 */
export async function readServers(root: string, run: Runner): Promise<EnvelopeResult<Server>> {
  const result = await run(process.execPath, [join(root, HUB_ENTRY), "servers", "--json"], root, 60_000);
  return parseServersOutput(result.stdout, result.stderr);
}

/**
 * Parses `hub servers --json` output.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The servers, or why they could not be listed.
 */
export function parseServersOutput(stdout: string, stderr: string): EnvelopeResult<Server> {
  return checkEach<Server>(
    parseEnvelope("servers", stdout, stderr),
    server,
    "hub servers listed a server this app does not read.",
  );
}

/**
 * The command that starts a package's environment through a worktree's own `hub`, which knows
 * that branch's scripts and records the server it starts.
 * @param worktree Absolute worktree path.
 * @param name Package name.
 * @param script Environment script, such as `dev`.
 * @returns The program and its arguments.
 */
export function startCommand(worktree: string, name: string, script: string): [string, string[]] {
  return [process.execPath, [join(worktree, HUB_ENTRY), script, name]];
}

/**
 * Whether a worktree's `hub` reports a run as events, read from its help, since a `hub` that
 * predates `--events` would hand the flag to the tool it runs.
 * @param worktree Absolute worktree path.
 * @param run Program runner.
 * @returns `true` when its help lists `--events`.
 */
export async function readsEvents(worktree: string, run: Runner): Promise<boolean> {
  const result = await run(process.execPath, [join(worktree, HUB_ENTRY), "--help"], worktree, 60_000);
  return /^\s*--events\b/m.test(result.stdout);
}

/**
 * The command that runs a check through a worktree's own `hub`, which knows that branch's checks.
 * @param worktree Absolute worktree path.
 * @param command `hub` command, from the app's fixed list.
 * @param name Package to run it for, or `null` for the whole worktree.
 * @param hasEvents Whether to ask for events, which the worktree's `hub` must support.
 * @returns The program and its arguments.
 */
export function runCommand(
  worktree: string,
  command: string,
  name: string | null,
  hasEvents: boolean,
): [string, string[]] {
  return [
    process.execPath,
    [join(worktree, HUB_ENTRY), command, ...(name === null ? [] : [name]), ...(hasEvents ? ["--events"] : [])],
  ];
}

/**
 * The command that reports whether a package could be published, through a worktree's own `hub`.
 * Verification is left out: it is its own check, and it would print into the report.
 * @param worktree Absolute worktree path.
 * @param name Package name.
 * @returns The program and its arguments.
 */
export function releaseCommand(worktree: string, name: string): [string, string[]] {
  return [process.execPath, [join(worktree, HUB_ENTRY), "release", name, "--skip-verify", "--json"]];
}

/**
 * Reads `hub release --skip-verify --json` output for one package.
 * @param name Package the report was asked for.
 * @param stdout Standard output.
 * @param stderr Standard error, for the reason when nothing parses.
 * @returns The package's report, or why there is none.
 */
export function parseReleaseOutput(
  name: string,
  stdout: string,
  stderr: string,
): { report: ReleaseReport } | { error: string } {
  // A hub that predates `release --json` prints its text report, which starts with no brace.
  if (stdout.trim() !== "" && !stdout.trimStart().startsWith("{")) {
    return { error: "This worktree's hub predates hub release --json, so it cannot report readiness to the app." };
  }
  const result = checkResults<ReleaseReport>(
    parseEnvelope("release", stdout, stderr),
    REPORT_FIELDS,
    (reported, field) =>
      field === ""
        ? "hub release reported a package this app does not read."
        : `hub release reported ${reported ?? "a package"} with a ${field} this app does not read.`,
  );
  if (!("results" in result)) {
    return { error: "unavailable" in result ? result.unavailable : result.error };
  }
  const report = result.results.find(({ package: candidate }) => candidate === name);
  return report === undefined ? { error: `hub release reported nothing for ${name}.` } : { report };
}

/**
 * Stops a server `hub servers` lists, through the same `hub`, which refuses any other process.
 * @param root Checkout the app runs from.
 * @param pid Process ID as listed.
 * @param run Program runner.
 * @returns `null` once stopped, or why it was not.
 */
export async function stopServer(root: string, pid: number, run: Runner): Promise<string | null> {
  const result = await run(process.execPath, [join(root, HUB_ENTRY), "stop", String(pid), "--json"], root, 60_000);
  const parsed = parseEnvelope<Server>("stop", result.stdout, result.stderr);
  return "results" in parsed ? null : "error" in parsed ? parsed.error : parsed.unavailable;
}
