/**
 * What the server sends the page. Shared by both, and nothing else. Package facts
 * come from each worktree's own `hub`, which files a branch changed from `git`,
 * and issues and pull requests from GitHub, never from code here.
 */

/** A commit that touched a package after its last release. */
export interface UnreleasedCommit {
  hash: string;
  /** ISO 8601, with the committer's offset. */
  date: string;
  subject: string;
}

/** `codenhub` metadata, with `hub`'s defaults applied. */
export interface PackageMetadata {
  label: string;
  slug: string;
  status: string;
  /** Whether catalogs list it. */
  listed: boolean;
  /** Whether it declares `codenhub.docs`. */
  documented: boolean;
  description?: string;
  demoUrl?: string;
  logo?: string;
  docsVersions?: string[];
  order?: number;
}

/** One entrypoint's size as `size.json` records it. The page receives only these three. */
export interface EntrypointSize {
  minified: number;
  gzip: number;
  sha256?: string;
}

/** Minified bytes of a bundle by source file, each with the bytes of its largest top-level declarations. */
export type SourceBreakdown = Record<string, { bytes: number; declarations?: Record<string, number> }>;

/** What importing one export alone costs. */
export interface ExportSize {
  minified: number;
  gzip: number;
  files?: SourceBreakdown;
}

/** What `size.json` records, the cost of each export and the bytes per source file included. */
export interface SizeRecord {
  bundler: string;
  entrypoints: Record<string, EntrypointSize & { exports?: Record<string, ExportSize>; files?: SourceBreakdown }>;
}

/**
 * One package as `hub info --json` reports it. Fields marked optional are absent from a branch whose
 * `hub` predates them. `size` carries only each entrypoint's totals, and `release` leaves out the list
 * of unreleased commits: both are large, so the server keeps them and serves them at
 * `GET /api/packages/size` and `GET /api/packages/commits`.
 */
export interface PackageInfo {
  package: string;
  location: string;
  version: string | null;
  isPrivate: boolean;
  status: string | null;
  isDocumented: boolean;
  description?: string | null;
  homepage?: string | null;
  metadata?: PackageMetadata | null;
  /** Documentation files `hub check` requires that the package lacks; `null` when no rule asks for them. */
  documentation?: { missing: string[] } | null;
  environments: string[];
  release: {
    tag: string | null;
    commitsSince: number;
    isVersionRaised: boolean;
  } | null;
  translations: {
    count: number;
    stale: string[];
    unsourced: string[];
    /** The English each stale translation follows, keyed by the translation's path. */
    staleSources?: Record<string, string>;
  } | null;
  size: { bundler: string; entrypoints: Record<string, EntrypointSize> } | null;
  errors: string[];
}

/** Which version npm's `latest` tag serves for each public package, read from the checkout the app runs from. */
export interface RegistryState {
  /** Version by package name; `null` when the name is unpublished. A package npm could not answer for is absent. */
  versions: Record<string, string | null>;
  /** When they were last read, as an ISO timestamp; `null` before the first read. */
  readAt: string | null;
  /** Why the last read failed, in whole or for some packages; the versions keep what was last read. */
  error: string | null;
  isReading: boolean;
}

/** One git worktree and what is known about it. */
export interface Worktree {
  /** Absolute path, with forward slashes, as git prints it. */
  path: string;
  /** Branch name without `refs/heads/`, or `null` when the worktree is detached. */
  branch: string | null;
  /** Commit checked out. */
  head: string;
  /** Whether this is the repository's main checkout rather than an added worktree. */
  isMain: boolean;
  /** Commits on this worktree's HEAD that `main` lacks, or `null` when it could not be compared. */
  ahead: number | null;
  /** Commits on `main` that this worktree's HEAD lacks. */
  behind: number | null;
  /** Paths with uncommitted changes, untracked included. */
  changes: number;
  /**
   * Packages whose folders hold a file this branch changed since it left `main`, uncommitted files
   * included, by name; `null` until read, or while no checkout has reported where packages live.
   */
  touched: string[] | null;
  /** Packages as this worktree's `hub` reports them; `null` until read, or when they could not be. */
  packages: PackageInfo[] | null;
  /** Why reading `packages` failed: something to look at. */
  packagesError: string | null;
  /** Why `packages` cannot be read in this worktree as it stands, such as a branch older than `hub info`. Expected, not a fault. */
  packagesUnavailable: string | null;
  /** When `packages` was last read, as an ISO timestamp. */
  packagesReadAt: string | null;
  /** Whether `packages` is being read again right now. */
  isReading: boolean;
}

/** Something the maintainer should look at, with what it means. */
export interface AttentionItem {
  /** Stable identity across refreshes, so the page can keep what it shows steady. */
  id: string;
  severity: "warning" | "error";
  /** Worktree path it concerns. */
  worktree: string;
  /** What is wrong, in one line. */
  title: string;
  /** What it means or what can be done about it. */
  detail: string;
  /** What it is about, for the page to link to or act on, or `null` when it is about the worktree as a whole. */
  target: AttentionTarget | null;
}

/** What an attention item is about: a package in its worktree, a run of a check, or a running server. */
export type AttentionTarget =
  | { kind: "package"; package: string }
  | { kind: "run"; run: string }
  | { kind: "server"; pid: number };

/** An open GitHub issue, reduced to what the page shows. */
export interface Issue {
  number: number;
  title: string;
  url: string;
  labels: string[];
  /** ISO timestamp. */
  updatedAt: string;
}

/** An open GitHub pull request, reduced to what the page shows. */
export interface PullRequest {
  number: number;
  title: string;
  url: string;
  labels: string[];
  /** Branch it was opened from, which ties it to a local worktree on that branch. */
  branch: string;
  isDraft: boolean;
  /** `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, or `null` when no review is required. */
  reviewDecision: string | null;
  /** ISO timestamp. */
  updatedAt: string;
}

/** Open issues and pull requests, as `gh` last read them. */
export interface GitHubState {
  issues: Issue[];
  pullRequests: PullRequest[];
  /** When they were last read, as an ISO timestamp; `null` before the first read. */
  readAt: string | null;
  /** Why the last read failed, such as `gh` missing or signed out; the lists keep what was last read. */
  error: string | null;
  isReading: boolean;
}

/** A development server, as `hub servers --json` reports it. */
export interface Server {
  /** Process `hub stop` takes: the root `hub` started, or the process found listening. */
  pid: number;
  /** Whether `hub` recorded it, rather than it being found listening. */
  isRegistered: boolean;
  /** Worktree path, with forward slashes, or `null` when it cannot be told. */
  worktree: string | null;
  /** Known only for a registered server. */
  package: string | null;
  /** Package script, known only for a registered server. */
  script: string | null;
  command: string;
  /** ISO timestamp, known only for a registered server. */
  startedAt: string | null;
  /** Ports it listens on, ascending; empty while it starts. */
  ports: number[];
}

/** Development servers on this machine, as `hub servers` last listed them. */
export interface ServersState {
  servers: Server[];
  /** When they were last listed, as an ISO timestamp; `null` before the first listing. */
  readAt: string | null;
  /** Why the last listing failed; the list keeps what was last read. */
  error: string | null;
  /** Why servers cannot be listed at all, such as a `hub` without `hub servers`. Expected, not a fault. */
  unavailable: string | null;
  isReading: boolean;
}

/** A server the app started, through the worktree's own `hub`, whose output it keeps. */
export interface StartedServer {
  /** Names its output, as the page follows it on the events stream. */
  id: string;
  /** Worktree path, as git prints it. */
  worktree: string;
  package: string;
  /** Package script: an environment the package defines, such as `dev`. */
  script: string;
  /** ISO timestamp. */
  startedAt: string;
  /** ISO timestamp, or `null` while it runs. */
  exitedAt: string | null;
  /** Exit code, or `null` while it runs or when it ended without one. */
  exitCode: number | null;
  /** Whether it ended because it was stopped from the app, so its exit code reports no fault. */
  isStopped: boolean;
}

/**
 * The checks the app runs, as `hub` commands. Report only: a fix rewrites files in a worktree an
 * agent may be working in, so it is not one click away.
 */
export const RUN_COMMANDS = [
  "format",
  "lint",
  "build",
  "typecheck",
  "test",
  "test:browser",
  "check",
  "verify",
] as const;

/**
 * Reports whether one package could be published, through `hub release --skip-verify --json`. It runs
 * like a check, one at a time in a worktree, because it builds the package; it is started from a
 * public package's page rather than offered beside the checks, and its result shows on that page.
 */
export const RELEASE_COMMAND = "release";

/** A check the app runs, or the release readiness report. */
export type RunCommand = (typeof RUN_COMMANDS)[number] | typeof RELEASE_COMMAND;

/** One package's script within a run, as `hub --events` reports it. */
export interface RunStep {
  package: string;
  /** Script it runs, which is `build` for the builds a run of `test` starts with. */
  script: string;
  /** `running` until it ends, then as `hub` reports it. */
  status: "running" | "passed" | "failed" | "warned" | "skipped" | "timed-out";
  /** Milliseconds it took; `null` while it runs. */
  durationMs: number | null;
}

/** A check the app ran, through the worktree's own `hub`, whose output it keeps. */
export interface Run {
  /** Names it and its output, as the page follows it on the events stream. */
  id: string;
  /** Worktree path, as git prints it. */
  worktree: string;
  command: RunCommand;
  /** Packages it runs for, each once and in the order asked; none for the whole worktree. */
  packages: string[];
  /** ISO timestamp. */
  startedAt: string;
  /** ISO timestamp, or `null` while it runs. */
  exitedAt: string | null;
  /** Exit code, or `null` while it runs or when it ended without one. */
  exitCode: number | null;
  /** Whether it ended because it was stopped from the app, so its exit code reports no fault. */
  isStopped: boolean;
  /**
   * Whether the worktree's `hub` reports each package as it runs; `null` until known. Without it,
   * a run shows only its output. A release readiness run stays `null` for its whole life: it reports
   * no step for each package, and its result is the report in `AppState.releases`.
   */
  hasSteps: boolean | null;
  /** Each package's script, in the order they started; always empty for a release readiness run. */
  steps: RunStep[];
}

/** One publish precondition, as `hub release` reports it. */
export interface ReleaseCheck {
  /** Stable identifier, such as `version` or `size`. */
  name: string;
  status: "ready" | "blocked" | "unknown";
  detail: string;
}

/**
 * The next step towards publishing a package: cut a new version (`cut`), fix the blockers (`fix`), tag
 * the merge (`tag`), or `unknown` when git could not list the release tags.
 */
export interface ReleaseNextStep {
  stage: "cut" | "fix" | "tag" | "unknown";
  /** What to do, in order, with the exact commands. */
  steps: string[];
}

/** One package as `hub release --skip-verify --json` reports it. */
export interface ReleaseReport {
  package: string;
  version: string | null;
  location: string;
  checks: ReleaseCheck[];
  size: {
    /** What the build measured now, or `null` when it did not build. */
    measured: SizeRecord | null;
    /** The newest release tag, or `null` for a package never released. */
    releasedTag: string | null;
    /** The `size.json` that tag carries, or `null` when there is none. */
    released: SizeRecord | null;
  };
  next: ReleaseNextStep;
}

/**
 * The last release readiness report for a package in a worktree. Sizes carry each entrypoint's totals
 * only; the whole report is kept by the server and served at `GET /api/packages/release`.
 */
export interface ReleaseReadiness {
  worktree: string;
  package: string;
  /** The run that produced it, whose output holds what `hub` printed besides the report. */
  runId: string;
  /** When the run ended, as an ISO timestamp. */
  readAt: string;
  /** Why no report could be read, or `null` when one was. */
  error: string | null;
  /** The report, or `null` when `error` says why there is none. */
  report: {
    version: string | null;
    checks: ReleaseCheck[];
    next: ReleaseNextStep;
    releasedTag: string | null;
    /** Each entrypoint's totals now and at the last release; `null` where that side has none. */
    sizes: Record<string, { now: EntrypointSize | null; released: EntrypointSize | null }>;
  } | null;
}

/** Everything the page shows. */
export interface AppState {
  worktrees: Worktree[];
  attention: AttentionItem[];
  github: GitHubState;
  registry: RegistryState;
  servers: ServersState;
  /** Servers the app started, running or ended; the last start of each environment in each worktree. */
  started: StartedServer[];
  /** Checks the app ran since it started, oldest first. */
  runs: Run[];
  /** The last release readiness report of each package the app checked, in each worktree. */
  releases: ReleaseReadiness[];
  /** When the worktree list was last read, as an ISO timestamp. */
  updatedAt: string;
}

/** `POST /api/servers`: starts a package's environment in a worktree, through that worktree's `hub`. */
export interface StartServerRequest {
  worktree: string;
  package: string;
  /** Package script: an environment the package defines, such as `dev`. */
  script: string;
}

/** `POST /api/servers/stop`: stops a server the server list shows. */
export interface StopServerRequest {
  /** Process ID, as the server list shows it. */
  pid: number;
}

/** `POST /api/runs`: runs a check, or the release readiness report, in a worktree. */
export interface StartRunRequest {
  worktree: string;
  /** A command of `RUN_COMMANDS`, or `RELEASE_COMMAND`; the app refuses any other. */
  command: string;
  /**
   * Packages to run it for, as `hub <command> <package>...` takes them; none for the whole worktree.
   * `RELEASE_COMMAND` takes exactly one public package.
   */
  packages: string[];
}

/** `POST /api/runs/stop`: stops a run the app started. */
export interface StopRunRequest {
  id: string;
}

/** `POST /api/open`: opens a worktree the app lists in the editor. */
export interface OpenRequest {
  worktree: string;
}

/** A run's or a server's output, as the page follows it. */
export interface OutputRef {
  kind: "runs" | "servers";
  /** The run's ID, or the ID of the server's start. */
  id: string;
}

/** `POST /api/events/follow`: sets the outputs an open events stream sends, replacing those it sent before. */
export interface FollowRequest {
  /** The stream's ID, as its `hello` event names it. */
  stream: string;
  outputs: OutputRef[];
}

/** The `lines` event of the events stream: new lines of a followed output, or, with `reset`, every line kept. */
export interface LinesEvent extends OutputRef {
  lines: string[];
  reset?: true;
}

/** The body each action takes, by its address. */
export interface ActionRequests {
  "/api/servers": StartServerRequest;
  "/api/servers/stop": StopServerRequest;
  "/api/runs": StartRunRequest;
  "/api/runs/stop": StopRunRequest;
  "/api/open": OpenRequest;
}

/** The address of an action that starts or stops something. */
export type ActionPath = keyof ActionRequests;
