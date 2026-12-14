import { createHash, randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { stopProcessTree, stopProcessTreeAndWait } from "@codenhub/tools/process";

import { isStartedAs } from "../shared/servers.ts";
import {
  RELEASE_COMMAND,
  RUN_COMMANDS,
  type AppState,
  type EntrypointSize,
  type GitHubState,
  type PackageInfo,
  type RegistryState,
  type ReleaseReadiness,
  type ReleaseReport,
  type Run,
  type RunCommand,
  type Server,
  type ServersState,
  type SizeRecord,
  type StartedServer,
  type StartRunRequest,
  type StartServerRequest,
  type UnreleasedCommit,
  type Worktree,
} from "../shared/types.ts";
import { findAttention, isCheckOutcome, recordOutcome } from "./attention.ts";
import { createFolderOpener, type FolderOpener } from "./editor.ts";
import {
  listWorktrees,
  parseStatusPaths,
  readChangedFiles,
  readComparedStamp,
  readTagsStamp,
  readWorktreeStatus,
  samePath,
  touchedPackages,
  type WorktreeStatus,
} from "./git.ts";
import { readGitHub, type GitHubResult } from "./github.ts";
import {
  DEPENDENCIES_MISSING,
  parseReleaseOutput,
  readPackages,
  readRegistry,
  releaseCommand,
  readServers,
  readsEvents,
  runCommand,
  startCommand,
  stopServer,
  type EnvelopeResult,
  type HubPackageInfo,
  type PackagesResult,
  type RegistryResult,
} from "./hub.ts";
import { createOutputLog, spawnChild, type OutputLog, type Spawner } from "./launch.ts";
import type { Runner } from "./run.ts";
import { applyStep, createEventReader, createRunOutput, MAX_RUNS } from "./runs.ts";

/** What the tracker reads, replaceable in tests. */
export interface TrackerSources {
  root: string;
  run: Runner;
  readPackages?: (worktree: string, run: Runner) => Promise<PackagesResult>;
  readGitHub?: (root: string, run: Runner) => Promise<GitHubResult>;
  readRegistry?: (root: string, run: Runner) => Promise<RegistryResult>;
  readServers?: (root: string, run: Runner) => Promise<EnvelopeResult<Server>>;
  stopServer?: (root: string, pid: number, run: Runner) => Promise<string | null>;
  spawn?: Spawner;
  readsEvents?: (worktree: string, run: Runner) => Promise<boolean>;
  /** Stops a process the app started and every process it started. */
  stopTree?: (pid: number) => Promise<void>;
  /** Stops a process tree as `stopTree` does and waits for it to end; resolves whether it ended. */
  stopTreeAndWait?: (pid: number) => Promise<boolean>;
  /** Opens a folder in the maintainer's editor. */
  openFolder?: FolderOpener;
  /** The app's own port, whose server is left out so the list never offers to stop the app. */
  ownPort?: number;
  /** When a file was last written and how large it is, or `null` when it is gone. */
  stampFile?: (path: string) => Promise<string | null>;
  now?: () => Date;
}

async function stampFile(path: string): Promise<string | null> {
  try {
    const { mtimeMs, size } = await stat(path);
    return `${mtimeMs}:${size}`;
  } catch {
    return null;
  }
}

/** The file `pnpm install` writes last, whose stamp tells that an install finished. */
const INSTALL_STAMP = "node_modules/.modules.yaml";

/** Why a start is refused while the app stops what it started. */
const STOPPING = "The app is stopping.";

/** How long issues and pull requests are kept before a refresh reads them again; a forced refresh always does. */
export const GITHUB_MAX_AGE_MS = 3 * 60_000;

/**
 * How long the server list is kept before a refresh lists servers again. Listing takes a second or two
 * on Windows, so it does not run on every refresh; a forced refresh and a stop always list again.
 */
export const SERVERS_MAX_AGE_MS = 15_000;

/**
 * How long npm's versions are kept before a refresh asks again; a forced refresh always does. npm is slow
 * and limits request rates, and a version changes only when someone publishes.
 */
export const REGISTRY_MAX_AGE_MS = 10 * 60_000;

/** The whole of what `hub info` reported for a worktree's packages that the page asks for apart. */
interface PackageDetails {
  sizes: Map<string, SizeRecord>;
  commits: Map<string, UnreleasedCommit[]>;
}

/**
 * Splits what `hub info` reports from what the page receives: each entrypoint's totals and the release
 * position stay in the state, and the whole size record and the list of unreleased commits are kept apart.
 * Those make up most of `hub info`'s output, and the state goes to the page on every change.
 */
function splitPackages(packages: readonly HubPackageInfo[]): { packages: PackageInfo[]; details: PackageDetails } {
  const details: PackageDetails = { commits: new Map(), sizes: new Map() };
  const trimmed = packages.map((info): PackageInfo => {
    let release: PackageInfo["release"] = null;
    if (info.release !== null) {
      const { commits, ...position } = info.release;
      release = position;
      if (commits !== undefined) {
        details.commits.set(info.package, commits);
      }
    }
    if (info.size === null) {
      return { ...info, release, size: null };
    }
    details.sizes.set(info.package, info.size);
    const entrypoints = Object.fromEntries(
      Object.entries(info.size.entrypoints).map(([subpath, { gzip, minified, sha256 }]) => [
        subpath,
        sha256 === undefined ? { gzip, minified } : { gzip, minified, sha256 },
      ]),
    );
    return { ...info, release, size: { bundler: info.size.bundler, entrypoints } };
  });
  return { details, packages: trimmed };
}

/**
 * Worktrees whose git state is read at once. Each read starts two or three git processes, and a
 * refresh of every worktree would otherwise start them all together on a machine running agents.
 */
export const GIT_READS_AT_ONCE = 3;

/** Maps `items` through `map`, at most `limit` at a time, keeping their order. */
async function mapAtMost<Item, Result>(
  items: readonly Item[],
  limit: number,
  map: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  const work = async (): Promise<void> => {
    for (let index = next++; index < items.length; index = next++) {
      // oxlint-disable-next-line no-await-in-loop -- each worker reads one item after another
      results[index] = await map(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
  return results;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The most a release report may print before the app stops keeping it; one package's report is far smaller. */
const MAX_RELEASE_OUTPUT = 16 * 1024 * 1024;

function totals(size: EntrypointSize | undefined): EntrypointSize | null {
  if (size === undefined) {
    return null;
  }
  const { gzip, minified, sha256 } = size;
  return sha256 === undefined ? { gzip, minified } : { gzip, minified, sha256 };
}

/**
 * What the page receives of a release report: each entrypoint's totals now and at the last release,
 * since the whole of both size records is large and the state goes to the page on every change.
 */
function summarizeRelease(report: ReleaseReport): NonNullable<ReleaseReadiness["report"]> {
  const now = report.size.measured?.entrypoints ?? {};
  const released = report.size.released?.entrypoints ?? {};
  const subpaths = [...new Set([...Object.keys(now), ...Object.keys(released)])];
  return {
    checks: report.checks,
    next: report.next,
    releasedTag: report.size.releasedTag,
    sizes: Object.fromEntries(
      subpaths.map((subpath) => [subpath, { now: totals(now[subpath]), released: totals(released[subpath]) }]),
    ),
    version: report.version,
  };
}

/**
 * How long the server list is kept while a server the app started has no port yet, so the page
 * shows where it listens within a refresh or two rather than after the usual wait.
 */
export const STARTING_SERVERS_MAX_AGE_MS = 3_000;

/**
 * Which packages a worktree's changes touch, by the folders packages live in. The worktree's own packages
 * say where a package it adds lives; the main checkout's say it for a branch whose `hub` cannot report
 * packages, so an old branch still shows what it works on.
 */
function touchedBy(
  files: readonly string[] | null,
  own: readonly PackageInfo[] | null,
  main: readonly PackageInfo[] | null,
): string[] | null {
  if (files === null || (main === null && own === null)) {
    return null;
  }
  const folders = new Map<string, Pick<PackageInfo, "package" | "location">>();
  for (const info of [...(main ?? []), ...(own ?? [])]) {
    folders.set(info.package, info);
  }
  return touchedPackages(files, [...folders.values()]);
}

function sameStart(a: StartServerRequest, b: StartServerRequest): boolean {
  return a.worktree === b.worktree && a.package === b.package && a.script === b.script;
}

/** Keeps the state of every worktree current, and says when it changed. */
export interface Tracker {
  /** The latest state. */
  current(): AppState;
  /**
   * Lists the worktrees, reads git state for those named or new, and queues a package read where it changed.
   * Without `only`, it reads every worktree.
   */
  refresh(options?: { force?: boolean; only?: ReadonlySet<string> }): Promise<void>;
  /** Lists servers again, as soon as a running listing ends. */
  refreshServers(): Promise<void>;
  /**
   * Stops a server the list shows, then lists servers again.
   * @returns `null` once stopped, or why it was not.
   */
  stopServer(pid: number): Promise<string | null>;
  /**
   * Starts a package's environment in a worktree, through that worktree's `hub`.
   * @returns `null` once started, or why it was not.
   */
  startServer(request: StartServerRequest): string | null;
  /**
   * Runs a check in a worktree, through that worktree's `hub`. One run at a time per worktree,
   * since two would build the same packages at once.
   * @returns `null` once started, or why it was not.
   */
  startRun(request: StartRunRequest): Promise<string | null>;
  /**
   * Stops a run the app started, and every process it started.
   * @returns `null` once stopped, or why it was not.
   */
  stopRun(id: string): Promise<string | null>;
  /**
   * Opens a worktree in the editor. Only a worktree the app lists, so a request never names another folder.
   * @returns `null` once the editor started, or why it did not.
   */
  openInEditor(worktree: string): Promise<string | null>;
  /** A package's whole size record as a worktree's `hub` reported it, or `undefined` when it has none. */
  sizeRecord(worktree: string, name: string): SizeRecord | undefined;
  /**
   * The commits that touched a package since its last release, newest first, as a worktree's `hub`
   * reported them; `undefined` when that `hub` does not list them, or reports no such package.
   */
  unreleasedCommits(worktree: string, name: string): UnreleasedCommit[] | undefined;
  /** A package's last whole release report in a worktree, or `undefined` when none was read. */
  releaseReport(worktree: string, name: string): ReleaseReport | undefined;
  /** The output of a server or run the app started, or `undefined` for an ID it does not know. */
  output(id: string): OutputLog | undefined;
  /** Calls `listener` after every change; returns a function that stops it. */
  subscribe(listener: (state: AppState) => void): () => void;
  /**
   * Stops every run and server the app started that still runs, each with every process it started, for the
   * app's own exit. A tree that cannot be stopped is reported in the terminal, and the rest are still stopped.
   */
  stopAll(): Promise<void>;
  /** Resolves once no package read is queued or running. Used by tests. */
  idle(): Promise<void>;
}

/**
 * Creates the tracker.
 *
 * Git state is cheap and read on every refresh. `hub info` is not, so it runs
 * again only for a worktree whose HEAD, uncommitted changes, or changed files'
 * contents moved since it last ran, one worktree at a time, so a refresh never
 * starts a dozen `hub` processes at once on a machine that is also running agents.
 */
export function createTracker(sources: TrackerSources): Tracker {
  const read = sources.readPackages ?? readPackages;
  const readIssues = sources.readGitHub ?? readGitHub;
  const askRegistry = sources.readRegistry ?? readRegistry;
  const listServers = sources.readServers ?? readServers;
  const stop = sources.stopServer ?? stopServer;
  const spawn = sources.spawn ?? spawnChild;
  const checkEvents = sources.readsEvents ?? readsEvents;
  const stopTree = sources.stopTree ?? stopProcessTree;
  const stopTreeAndWait = sources.stopTreeAndWait ?? stopProcessTreeAndWait;
  const openFolder = sources.openFolder ?? createFolderOpener();
  const now = sources.now ?? (() => new Date());
  const stampOf = sources.stampFile ?? stampFile;
  const worktrees = new Map<string, Worktree>();
  /** Files each worktree changed, read again only when its fingerprint or the branches it is compared with move. */
  const changedFiles = new Map<string, string[] | null>();
  /** The branches each worktree was compared with when its changed files were last read, by `readComparedStamp`. */
  const comparedWith = new Map<string, string>();
  let github: GitHubState = { error: null, isReading: false, issues: [], pullRequests: [], readAt: null };
  let registry: RegistryState = { error: null, isReading: false, readAt: null, versions: {} };
  /** What each worktree's `hub info` reported that the page asks for apart, by package. */
  const packageDetails = new Map<string, PackageDetails>();
  let servers: ServersState = { error: null, isReading: false, readAt: null, servers: [], unavailable: null };
  let started: StartedServer[] = [];
  let runs: Run[] = [];
  /**
   * The last run of each check that ended with an outcome, by `checkKey`. Kept apart from `runs`, which drops
   * old runs, so a check that failed needs attention until it, or a run that covers it, passes, however many
   * other runs follow.
   */
  const outcomes = new Map<string, Run>();
  /** The last release readiness of each package checked, by worktree and package, with its whole report. */
  const releases = new Map<string, { readiness: ReleaseReadiness; report: ReleaseReport | null }>();
  const releaseKey = (worktree: string, name: string): string => `${worktree}\n${name}`;
  /** Process ID of each run while it runs. */
  const runProcesses = new Map<string, number>();
  /** Process ID of each server the app started while it runs. */
  const serverProcesses = new Map<string, number>();
  const outputs = new Map<string, OutputLog>();
  let lastId = 0;
  // Each start of the app numbers its runs and servers apart from the last start's, so a page left open
  // across a restart never takes a new run for the one its address names.
  const idPrefix = randomBytes(3).toString("hex");
  /** Whether the app is stopping what it started, before it exits. */
  let isStopping = false;
  /** What each worktree looked like when its packages were last read, but the tags. */
  const fingerprints = new Map<string, string>();
  /** The repository's tags when each worktree's packages were last read, by `readTagsStamp`. */
  const fingerprintTags = new Map<string, string>();
  /** Each worktree's last git state, kept for a refresh that does not read it again. */
  const statuses = new Map<string, WorktreeStatus>();
  /**
   * What identifies a worktree's state but the tags, which are kept apart: its HEAD, its uncommitted changes,
   * when each changed file was last written, and when `pnpm install` last finished. The status alone misses a
   * second edit to a file that already has changes, and an install changes only `node_modules`, which git
   * and the watcher leave out.
   */
  const fingerprintOf = async (path: string, head: string, status: string): Promise<string> => {
    const files = parseStatusPaths(status);
    const [installed, ...stamps] = await Promise.all([
      stampOf(join(path, INSTALL_STAMP)),
      ...files.map((file) => stampOf(join(path, file))),
    ]);
    return [
      head,
      `${INSTALL_STAMP} ${installed ?? "gone"}`,
      status,
      ...files.map((file, index) => `${file} ${stamps[index] ?? "gone"}`),
    ].join("\n");
  };
  const listeners = new Set<(state: AppState) => void>();
  /** Worktrees whose packages are read next, in order. */
  const queue: string[] = [];
  /**
   * Worktrees queued only because the tags moved, read after `queue`: a new release tag queues every worktree,
   * and one edited meanwhile would otherwise wait for all of them.
   */
  const tagsQueue: string[] = [];
  let updatedAt = now().toISOString();
  let draining: Promise<void> | undefined;

  /**
   * Assigns a worktree's changed files to packages again, or every worktree's when `path` is the main
   * checkout, whose folders the others fall back on. It runs only when those files or folders change, since
   * a branch can carry thousands of changed files and the state is built on every change.
   */
  const retouch = (path: string): void => {
    const mainPackages = [...worktrees.values()].find(({ isMain }) => isMain)?.packages ?? null;
    const isAll = worktrees.get(path)?.isMain === true;
    for (const worktree of worktrees.values()) {
      if (isAll || worktree.path === path) {
        worktrees.set(worktree.path, {
          ...worktree,
          touched: touchedBy(changedFiles.get(worktree.path) ?? null, worktree.packages, mainPackages),
        });
      }
    }
  };

  const current = (): AppState => {
    const list = [...worktrees.values()];
    const state = {
      github,
      registry,
      releases: [...releases.values()].map(({ readiness }) => readiness),
      runs,
      servers,
      started,
      updatedAt,
      worktrees: list,
    };
    return { ...state, attention: findAttention(state, [...outcomes.values()]) };
  };
  /** How many states were sent, so a read can tell whether one sent meanwhile showed it under way. */
  let emits = 0;
  const emit = (): void => {
    emits += 1;
    const state = current();
    for (const listener of listeners) {
      listener(state);
    }
  };

  /**
   * Runs the release readiness report. Its standard output is the report, kept apart and read once it
   * ends; what `hub` prints besides, such as warnings and build failures, goes to the run's output.
   */
  const startRelease = (
    run: Run,
    path: string,
    name: string,
    log: OutputLog,
    ended: (code: number | null) => void,
  ): void => {
    const [program, args] = releaseCommand(path, name);
    const child = spawn(program, args, path);
    if (child.pid !== undefined) {
      runProcesses.set(run.id, child.pid);
    }
    updateRun(run.id, (latest) => ({ ...latest, hasSteps: false }));
    let stdout = "";
    let isTooLong = false;
    child.onText((text, stream) => {
      if (stream !== "stdout") {
        log.append(text);
      } else if (stdout.length + text.length > MAX_RELEASE_OUTPUT) {
        isTooLong = true;
      } else {
        stdout += text;
      }
    });
    child.onExit((code) => {
      const isStopped = runs.find(({ id }) => id === run.id)?.isStopped === true;
      if (!isStopped) {
        const parsed = isTooLong
          ? { error: "hub release printed more than the app keeps, so its report was not read." }
          : parseReleaseOutput(name, stdout, "");
        const readiness: ReleaseReadiness = {
          error: "error" in parsed ? parsed.error : null,
          package: name,
          readAt: now().toISOString(),
          report: "report" in parsed ? summarizeRelease(parsed.report) : null,
          runId: run.id,
          worktree: path,
        };
        releases.set(releaseKey(path, name), { readiness, report: "report" in parsed ? parsed.report : null });
        log.append(
          "report" in parsed
            ? "The report is on the package's page.\n"
            : `No report could be read: ${readiness.error}\n`,
        );
      }
      log.end();
      ended(code);
    });
  };

  /**
   * Marks a read as under way, after its `isReading` is set. The page is told at once only when it asked for
   * the read, so a scheduled read that finds nothing new sends nothing. Returns what ends the read, after its
   * result is set: it sends the state when the result changed, or when a state sent meanwhile showed the read.
   */
  const beginRead = (isAsked: boolean): ((isChanged: boolean) => void) => {
    const before = emits;
    if (isAsked) {
      emit();
    }
    return (isChanged) => {
      if (isChanged || emits !== before) {
        emit();
      }
    };
  };
  /** Worktrees whose packages a forced refresh queued, whose reads the page asked for. */
  const askedReads = new Set<string>();
  /** A hash of what each worktree's last package read returned, to tell a read that found nothing new. */
  const readResults = new Map<string, string>();

  const readOne = async (path: string): Promise<PackagesResult> => {
    try {
      return await read(path, sources.run);
    } catch (error) {
      return { error: `Reading packages failed: ${messageOf(error)}` };
    }
  };

  const drain = async (): Promise<void> => {
    try {
      for (
        let path = queue.shift() ?? tagsQueue.shift();
        path !== undefined;
        path = queue.shift() ?? tagsQueue.shift()
      ) {
        const worktree = worktrees.get(path);
        if (worktree === undefined) {
          continue;
        }
        worktrees.set(path, { ...worktree, isReading: true });
        const end = beginRead(askedReads.delete(path));
        // oxlint-disable-next-line no-await-in-loop -- one worktree at a time, so hub processes never pile up
        const result = await readOne(path);
        const latest = worktrees.get(path);
        if (latest === undefined) {
          continue;
        }
        const hash = createHash("sha256").update(JSON.stringify(result)).digest("hex");
        const isChanged = readResults.get(path) !== hash;
        readResults.set(path, hash);
        // A read that failed, such as one timed out or in a half-installed worktree, or one that found no
        // dependencies, is read again on the next refresh: an install ends without changing the fingerprint.
        if ("error" in result || ("unavailable" in result && result.unavailable === DEPENDENCIES_MISSING)) {
          fingerprints.delete(path);
        }
        const split = "packages" in result ? splitPackages(result.packages) : undefined;
        if (split !== undefined) {
          packageDetails.set(path, split.details);
        } else if ("unavailable" in result) {
          packageDetails.delete(path);
        }
        worktrees.set(path, {
          ...latest,
          isReading: false,
          // A failed read keeps the last packages it had; a worktree that cannot be read at all has none.
          packages: split !== undefined ? split.packages : "unavailable" in result ? null : latest.packages,
          packagesError: "error" in result ? result.error : null,
          packagesUnavailable: "unavailable" in result ? result.unavailable : null,
          packagesReadAt: now().toISOString(),
        });
        retouch(path);
        end(isChanged);
      }
    } finally {
      draining = undefined;
    }
  };
  let readingGitHub: Promise<void> | undefined;
  const refreshGitHub = async (isAsked: boolean): Promise<void> => {
    github = { ...github, isReading: true };
    const end = beginRead(isAsked);
    try {
      const result = await readIssues(sources.root, sources.run).catch((error: unknown): GitHubResult => ({
        error: `Reading GitHub failed: ${messageOf(error)}`,
      }));
      const previous = github;
      github =
        "error" in result
          ? { ...github, error: result.error, isReading: false, readAt: now().toISOString() }
          : { ...result, error: null, isReading: false, readAt: now().toISOString() };
      end(
        previous.readAt === null ||
          previous.error !== github.error ||
          JSON.stringify([previous.issues, previous.pullRequests]) !==
            JSON.stringify([github.issues, github.pullRequests]),
      );
    } finally {
      readingGitHub = undefined;
    }
  };

  let readingRegistry: Promise<void> | undefined;
  const refreshRegistry = async (isAsked: boolean): Promise<void> => {
    registry = { ...registry, isReading: true };
    const end = beginRead(isAsked);
    try {
      const result = await askRegistry(sources.root, sources.run).catch((error: unknown): RegistryResult => ({
        error: `Asking npm failed: ${messageOf(error)}`,
      }));
      const readAt = now().toISOString();
      // A package npm did not answer for keeps the version it last had.
      const previous = registry;
      registry =
        "versions" in result
          ? { error: result.error, isReading: false, readAt, versions: { ...registry.versions, ...result.versions } }
          : { ...registry, error: result.error, isReading: false, readAt };
      end(
        previous.readAt === null ||
          previous.error !== registry.error ||
          JSON.stringify(previous.versions) !== JSON.stringify(registry.versions),
      );
    } finally {
      readingRegistry = undefined;
    }
  };

  /**
   * Names a server's worktree as the worktree list does, when they are the same folder: `hub` may record a
   * path with backslashes or a drive letter in another case than git prints. Paths are then compared as they
   * are everywhere else, on the page included.
   */
  const placeServer = (server: Server): Server => {
    if (server.worktree === null) {
      return server;
    }
    const folder = samePath(server.worktree);
    const listed = [...worktrees.keys()].find((path) => samePath(path) === folder);
    return listed === undefined || listed === server.worktree ? server : { ...server, worktree: listed };
  };

  const refreshServers = async (isAsked: boolean): Promise<void> => {
    const previous = servers;
    servers = { ...servers, isReading: true };
    const end = beginRead(isAsked);
    const result = await listServers(sources.root, sources.run).catch((error: unknown): EnvelopeResult<Server> => ({
      error: `Listing servers failed: ${messageOf(error)}`,
    }));
    const readAt = now().toISOString();
    servers =
      "results" in result
        ? {
            error: null,
            isReading: false,
            readAt,
            servers: result.results
              .filter(({ ports }) => sources.ownPort === undefined || !ports.includes(sources.ownPort))
              .map(placeServer),
            unavailable: null,
          }
        : "unavailable" in result
          ? { error: null, isReading: false, readAt, servers: [], unavailable: result.unavailable }
          : { ...servers, error: result.error, isReading: false, readAt };
    end(
      previous.readAt === null ||
        previous.error !== servers.error ||
        previous.unavailable !== servers.unavailable ||
        JSON.stringify(previous.servers) !== JSON.stringify(servers.servers),
    );
  };

  /**
   * The listing of servers under way, and the one queued after it. Listing takes a second or two on Windows,
   * with `hub`, `netstat`, and PowerShell, so requests made meanwhile share a single listing that follows.
   */
  let readingServers: Promise<void> | undefined;
  let queuedServers: Promise<void> | undefined;
  const startListing = (isAsked: boolean): Promise<void> => {
    const listing = (async () => {
      try {
        await refreshServers(isAsked);
      } finally {
        readingServers = undefined;
      }
    })();
    readingServers = listing;
    return listing;
  };
  const listServersAgain = (): Promise<void> => {
    if (readingServers === undefined && queuedServers === undefined) {
      return startListing(false);
    }
    queuedServers ??= (async () => {
      await readingServers;
      queuedServers = undefined;
      await startListing(false);
    })();
    return queuedServers;
  };

  /** Whether a server the app started runs without a port the list shows yet. */
  const isStarting = (): boolean =>
    started.some(
      (entry) =>
        entry.exitedAt === null &&
        !servers.servers.some((server) => isStartedAs(server, entry) && server.ports.length > 0),
    );

  /** Drops servers the app started, and their output. */
  const forgetStarted = (isForgotten: (entry: StartedServer) => boolean): void => {
    for (const entry of started.filter(isForgotten)) {
      outputs.delete(entry.id);
    }
    started = started.filter((entry) => !isForgotten(entry));
  };

  const updateRun = (id: string, change: (run: Run) => Run): void => {
    runs = runs.map((run) => (run.id === id ? change(run) : run));
    emit();
  };

  const enqueue = (path: string, { isTagsOnly }: { isTagsOnly: boolean }): void => {
    if (isTagsOnly) {
      if (!queue.includes(path) && !tagsQueue.includes(path)) {
        tagsQueue.push(path);
      }
    } else if (!queue.includes(path)) {
      const index = tagsQueue.indexOf(path);
      if (index !== -1) {
        tagsQueue.splice(index, 1);
      }
      queue.push(path);
    }
    draining ??= drain();
  };

  return {
    current,
    idle: async () => {
      while (draining !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- a drain can end while another refresh queues the next
        await draining;
      }
      await readingGitHub;
      await readingRegistry;
      while (readingServers !== undefined || queuedServers !== undefined) {
        // oxlint-disable-next-line no-await-in-loop -- a listing can end while another is queued
        await (queuedServers ?? readingServers);
      }
    },
    refreshServers: listServersAgain,
    refresh: async ({ force = false, only } = {}) => {
      const githubAge = github.readAt === null ? Infinity : now().getTime() - Date.parse(github.readAt);
      if (readingGitHub === undefined && (force || githubAge >= GITHUB_MAX_AGE_MS)) {
        readingGitHub = refreshGitHub(force);
      }
      const registryAge = registry.readAt === null ? Infinity : now().getTime() - Date.parse(registry.readAt);
      if (readingRegistry === undefined && (force || registryAge >= REGISTRY_MAX_AGE_MS)) {
        readingRegistry = refreshRegistry(force);
      }
      const serversAge = servers.readAt === null ? Infinity : now().getTime() - Date.parse(servers.readAt);
      const serversMaxAge = isStarting() ? STARTING_SERVERS_MAX_AGE_MS : SERVERS_MAX_AGE_MS;
      if (readingServers === undefined && queuedServers === undefined && (force || serversAge >= serversMaxAge)) {
        void startListing(force);
      }
      const listed = await listWorktrees(sources.root, sources.run);
      // A worktree not named is read anyway when it is new or its HEAD moved, which the list already shows.
      const reading = listed.filter(
        ({ path, head }) =>
          force || only === undefined || only.has(path) || !statuses.has(path) || worktrees.get(path)?.head !== head,
      );
      const [tags, compared] =
        reading.length === 0
          ? ["", ""]
          : await Promise.all([readTagsStamp(sources.root, sources.run), readComparedStamp(sources.root, sources.run)]);
      const read = await mapAtMost(reading, GIT_READS_AT_ONCE, async ({ path, head }) => {
        const status = await readWorktreeStatus(path, sources.run);
        return { fingerprint: await fingerprintOf(path, head, status.status), path, status };
      });
      const seen = new Set<string>();
      const moved: { path: string; status: string }[] = [];
      let changed = false;
      for (const { path, status } of read) {
        statuses.set(path, status);
      }
      const fresh = new Map(read.map(({ path, fingerprint }) => [path, fingerprint]));
      listed.forEach((entry) => {
        const status = statuses.get(entry.path)!;
        seen.add(entry.path);
        const previous = worktrees.get(entry.path);
        const next: Worktree = {
          ahead: status.ahead,
          behind: status.behind,
          branch: entry.branch,
          changes: status.changes,
          touched: previous?.touched ?? null,
          head: entry.head,
          isMain: entry.isMain,
          isReading: previous?.isReading ?? false,
          packages: previous?.packages ?? null,
          packagesError: previous?.packagesError ?? null,
          packagesUnavailable: previous?.packagesUnavailable ?? null,
          packagesReadAt: previous?.packagesReadAt ?? null,
          path: entry.path,
        };
        // Everything else is carried over from `previous`; packages, the largest part, by reference.
        if (
          previous === undefined ||
          previous.ahead !== next.ahead ||
          previous.behind !== next.behind ||
          previous.branch !== next.branch ||
          previous.changes !== next.changes ||
          previous.head !== next.head ||
          previous.isMain !== next.isMain
        ) {
          changed = true;
        }
        worktrees.set(entry.path, next);
        const fingerprint = fresh.get(entry.path);
        if (fingerprint === undefined) {
          return;
        }
        const isFilesMoved = force || fingerprints.get(entry.path) !== fingerprint;
        if (isFilesMoved || fingerprintTags.get(entry.path) !== tags) {
          fingerprints.set(entry.path, fingerprint);
          fingerprintTags.set(entry.path, tags);
          if (force) {
            askedReads.add(entry.path);
          }
          enqueue(entry.path, { isTagsOnly: !isFilesMoved });
        }
        // `hub info` reads nothing from the compared branches, and the changed files nothing from the tags.
        if (isFilesMoved || comparedWith.get(entry.path) !== compared) {
          moved.push({ path: entry.path, status: status.status });
        }
      });
      const files = await mapAtMost(moved, GIT_READS_AT_ONCE, ({ path, status }) =>
        readChangedFiles(path, status, sources.run),
      );
      moved.forEach(({ path }, index) => {
        changedFiles.set(path, files[index]!);
        comparedWith.set(path, compared);
        retouch(path);
        changed = true;
      });
      for (const path of worktrees.keys()) {
        if (!seen.has(path)) {
          worktrees.delete(path);
          fingerprints.delete(path);
          fingerprintTags.delete(path);
          readResults.delete(path);
          askedReads.delete(path);
          statuses.delete(path);
          changedFiles.delete(path);
          comparedWith.delete(path);
          packageDetails.delete(path);
          for (const [key, { readiness }] of releases) {
            if (readiness.worktree === path) {
              releases.delete(key);
            }
          }
          for (const [key, outcome] of outcomes) {
            if (outcome.worktree === path) {
              outcomes.delete(key);
            }
          }
          // A server still running there stays listed, to be followed and stopped, until it exits.
          forgetStarted((entry) => entry.worktree === path && entry.exitedAt !== null);
          changed = true;
        }
      }
      updatedAt = now().toISOString();
      if (changed) {
        // A server listed before its worktree was takes that worktree's spelling now.
        servers = { ...servers, servers: servers.servers.map(placeServer) };
        emit();
      }
    },
    stopServer: async (pid) => {
      const listed = servers.servers.find((server) => server.pid === pid);
      if (listed === undefined) {
        return `No server listed here has process ID ${pid}.`;
      }
      const marked = new Set(
        started.filter((entry) => isStartedAs(listed, entry) && !entry.isStopped).map(({ id }) => id),
      );
      started = started.map((entry) => (marked.has(entry.id) ? { ...entry, isStopped: true } : entry));
      const failure = await stop(sources.root, pid, sources.run);
      if (failure !== null) {
        // A server still running after a failed stop can be stopped again, rather than shown as stopping.
        started = started.map((entry) =>
          marked.has(entry.id) && entry.exitedAt === null ? { ...entry, isStopped: false } : entry,
        );
      }
      await listServersAgain();
      return failure;
    },
    startServer: ({ worktree: path, package: name, script }) => {
      if (isStopping) {
        return STOPPING;
      }
      const worktree = worktrees.get(path);
      if (worktree === undefined) {
        return "No worktree here has that path.";
      }
      const info = worktree.packages?.find(({ package: candidate }) => candidate === name);
      if (info === undefined) {
        return `This worktree's hub does not report ${name}.`;
      }
      if (!info.environments.includes(script)) {
        return `${name} has no ${script} environment in this worktree.`;
      }
      const request = { package: name, script, worktree: path };
      if (started.some((entry) => entry.exitedAt === null && sameStart(entry, request))) {
        return `${name} › ${script} is already starting or running from here.`;
      }
      const running = servers.servers.find((server) =>
        isStartedAs(server, { ...request, exitCode: null, exitedAt: null, id: "", isStopped: false, startedAt: "" }),
      );
      if (running !== undefined) {
        return `${name} › ${script} already runs in this worktree, as process ${running.pid}.`;
      }
      lastId += 1;
      const entry: StartedServer = {
        ...request,
        exitCode: null,
        exitedAt: null,
        id: `${idPrefix}-${lastId}`,
        isStopped: false,
        startedAt: now().toISOString(),
      };
      // Only the last start of an environment is kept, so the list stays as long as the environments in use.
      for (const previous of started.filter((candidate) => sameStart(candidate, request))) {
        outputs.delete(previous.id);
      }
      started = [...started.filter((candidate) => !sameStart(candidate, request)), entry];
      const log = createOutputLog();
      outputs.set(entry.id, log);
      const [command, args] = startCommand(path, name, script);
      const child = spawn(command, args, path);
      if (child.pid !== undefined) {
        serverProcesses.set(entry.id, child.pid);
      }
      child.onText((text) => log.append(text));
      child.onExit((code) => {
        serverProcesses.delete(entry.id);
        log.end();
        started = started.map((candidate) =>
          candidate.id === entry.id ? { ...candidate, exitCode: code, exitedAt: now().toISOString() } : candidate,
        );
        // Started in a worktree removed since, it has nothing left to show.
        if (!worktrees.has(path)) {
          forgetStarted(({ id }) => id === entry.id);
        }
        emit();
        void listServersAgain();
      });
      emit();
      return null;
    },
    openInEditor: async (path) => {
      if (!worktrees.has(path)) {
        return "No worktree here has that path.";
      }
      return openFolder(path);
    },
    sizeRecord: (worktree, name) => packageDetails.get(worktree)?.sizes.get(name),
    unreleasedCommits: (worktree, name) => packageDetails.get(worktree)?.commits.get(name),
    releaseReport: (worktree, name) => releases.get(releaseKey(worktree, name))?.report ?? undefined,
    startRun: async ({ command, packages: asked, worktree: path }) => {
      if (isStopping) {
        return STOPPING;
      }
      const worktree = worktrees.get(path);
      if (worktree === undefined) {
        return "No worktree here has that path.";
      }
      const isRelease = command === RELEASE_COMMAND;
      if (!isRelease && !(RUN_COMMANDS as readonly string[]).includes(command)) {
        return `The app does not run hub ${command}; it runs ${RUN_COMMANDS.join(", ")}, and ${RELEASE_COMMAND} for a public package.`;
      }
      const names = [...new Set(asked)];
      const unknown = names.find((name) => !worktree.packages?.some(({ package: candidate }) => candidate === name));
      if (unknown !== undefined) {
        return `This worktree's hub does not report ${unknown}.`;
      }
      const name = names.length === 1 ? names[0]! : null;
      const isPublic = worktree.packages?.some((info) => info.package === name && !info.isPrivate) === true;
      if (isRelease && !isPublic) {
        return `hub ${RELEASE_COMMAND} reports on one public package; name one this worktree's hub reports.`;
      }
      const running = runs.find((run) => run.worktree === path && run.exitedAt === null);
      if (running !== undefined) {
        return `hub ${running.command} is still running in this worktree. Stop it or wait for it to end.`;
      }
      lastId += 1;
      const run: Run = {
        command: command as RunCommand,
        exitCode: null,
        exitedAt: null,
        hasSteps: null,
        id: `${idPrefix}-${lastId}`,
        isStopped: false,
        packages: names,
        startedAt: now().toISOString(),
        steps: [],
        worktree: path,
      };
      // Only ended runs are dropped, oldest first: a running one must stay listed to be stopped and to
      // keep a second run out of its worktree. Runs still going can keep the list past the cap.
      const finished = runs.filter(({ exitedAt }) => exitedAt !== null);
      const dropped = new Set(finished.slice(0, Math.max(0, runs.length + 1 - MAX_RUNS)).map(({ id }) => id));
      for (const id of dropped) {
        outputs.delete(id);
      }
      runs = [...runs.filter(({ id }) => !dropped.has(id)), run];
      const log = createOutputLog();
      outputs.set(run.id, log);
      // Listed before the help is read, so a second request for this worktree is refused meanwhile.
      emit();

      // A help that cannot be read runs the check plainly, rather than leaving the worktree held by a run that never starts.
      const hasSteps = isRelease ? false : await checkEvents(path, sources.run).catch(() => false);
      const ended = (code: number | null): void => {
        runProcesses.delete(run.id);
        runs = runs.map((latest) =>
          latest.id === run.id ? { ...latest, exitCode: code, exitedAt: now().toISOString() } : latest,
        );
        const last = runs.find(({ id }) => id === run.id);
        if (last !== undefined && isCheckOutcome(last)) {
          recordOutcome(outcomes, last);
        }
        emit();
      };
      if (isStopping || runs.find(({ id }) => id === run.id)?.isStopped === true) {
        log.end();
        ended(null);
        return null;
      }
      if (isRelease && name !== null) {
        startRelease(run, path, name, log, ended);
        return null;
      }
      const [program, args] = runCommand(path, command, names, hasSteps);
      const child = spawn(program, args, path);
      if (child.pid !== undefined) {
        runProcesses.set(run.id, child.pid);
      }
      updateRun(run.id, (latest) => ({ ...latest, hasSteps }));
      const output = createRunOutput(log, name);
      const reader = createEventReader(
        {
          onOutput: output.output,
          onStep: (event) => updateRun(run.id, (latest) => ({ ...latest, steps: applyStep(latest.steps, event) })),
          onText: output.text,
        },
        {
          verifyPackages:
            command === "verify"
              ? names.length > 0
                ? names
                : (worktree.packages ?? []).map(({ package: pkg }) => pkg)
              : [],
        },
      );
      child.onText((text, stream) => {
        if (hasSteps && stream === "stdout") {
          reader.push(text);
        } else {
          output.output(null, text);
        }
      });
      child.onExit((code) => {
        reader.end();
        output.end();
        ended(code);
      });
      return null;
    },
    stopRun: async (id) => {
      const run = runs.find((candidate) => candidate.id === id);
      if (run === undefined) {
        return "The app has no run by that ID.";
      }
      if (run.exitedAt !== null) {
        return "That run has already ended.";
      }
      updateRun(id, (latest) => ({ ...latest, isStopped: true }));
      const pid = runProcesses.get(id);
      if (pid !== undefined) {
        await stopTree(pid);
      }
      return null;
    },
    stopAll: async () => {
      // Set first: a start accepted while the app waits on a process would outlive it.
      isStopping = true;
      const pids = [...runProcesses.values(), ...serverProcesses.values()];
      // Waited on: the app exits once this resolves, which would cancel a kill left on a timer.
      const results = await Promise.allSettled(pids.map(async (pid) => stopTreeAndWait(pid)));
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          console.error(`Could not stop process ${pids[index]}: ${messageOf(result.reason)}`);
        } else if (!result.value) {
          console.error(`Process ${pids[index]} is still running; stop it by hand.`);
        }
      });
    },
    output: (id) => outputs.get(id),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
