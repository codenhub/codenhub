import type {
  PackageInfo,
  PullRequest,
  ReleaseCheck,
  ReleaseNextStep,
  Run,
  RunStep,
  Server,
  Worktree,
} from "../shared/types.ts";
import type { ServerRow } from "./model.ts";

/** A package's name without its scope, as labels and commit scopes write it: `@codenhub/styles` is `styles`. */
export function shortName(name: string): string {
  return name.slice(name.indexOf("/") + 1);
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Says how a worktree stands against `main`, for a column headed "Against main". */
export function describeDivergence(worktree: Pick<Worktree, "ahead" | "behind">): string {
  const { ahead, behind } = worktree;
  if (ahead === null || behind === null) {
    return "Not compared";
  }
  if (ahead === 0 && behind === 0) {
    return "Up to date";
  }
  const parts: string[] = [];
  if (ahead > 0) {
    parts.push(`${ahead} ahead`);
  }
  if (behind > 0) {
    parts.push(`${behind} behind`);
  }
  return parts.join(", ");
}

/** Says how many files a worktree has uncommitted, for a column headed "Uncommitted". */
export function describeChanges(changes: number): string {
  return changes === 0 ? "None" : plural(changes, "file");
}

/** Says how long ago an ISO timestamp was, coarsely: the page only needs to show whether a value is fresh or an issue is old. */
export function describeAge(iso: string | null, now: Date): string {
  if (iso === null) {
    return "Not read yet";
  }
  const seconds = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (seconds < 10) {
    return "just now";
  }
  if (seconds < 60) {
    return `${seconds} s ago`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours} h ago`;
  }
  return `${Math.floor(hours / 24)} d ago`;
}

/** A package's release position: what to show, and whether it has changes its version does not yet carry. */
export interface ReleaseDescription {
  text: string;
  isPending: boolean;
}

/** Says what a package has waiting for release, for a column headed "Since release". */
export function describeRelease(info: Pick<PackageInfo, "isPrivate" | "release">): ReleaseDescription {
  const { release } = info;
  if (info.isPrivate) {
    return { isPending: false, text: "Not published" };
  }
  if (release === null) {
    return { isPending: false, text: "Unknown" };
  }
  if (release.tag === null) {
    return { isPending: false, text: "Never released" };
  }
  if (release.commitsSince === 0) {
    return { isPending: false, text: "Nothing new" };
  }
  const version = release.tag.slice(release.tag.lastIndexOf("@") + 1);
  const commits = `${plural(release.commitsSince, "commit")} since ${version}`;
  return release.isVersionRaised
    ? { isPending: false, text: `${commits}, version raised` }
    : { isPending: true, text: `${commits}, version not raised` };
}

/** Says how a package's translations stand, for a column headed "Translations". */
export function describeTranslations(info: Pick<PackageInfo, "translations">): string {
  const { translations } = info;
  if (translations === null || translations.count === 0) {
    return "None";
  }
  const behind = translations.stale.length + translations.unsourced.length;
  return behind === 0 ? String(translations.count) : `${behind} of ${translations.count} behind`;
}

/**
 * Says which version npm serves for a public package, for a column headed "On npm"; `null` for a private one.
 * @param info The package.
 * @param versions What npm last answered, by package name.
 */
export function describeRegistry(
  info: Pick<PackageInfo, "isPrivate" | "package">,
  versions: Readonly<Record<string, string | null>>,
): string | null {
  if (info.isPrivate) {
    return null;
  }
  if (!(info.package in versions)) {
    return "Unknown";
  }
  return versions[info.package] ?? "Not published";
}

/** Formats a byte count the way size reports do. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} kB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Says how a size changed since the last release, such as `+100 B (+10.0%)`.
 * @param now Bytes now, or `null` when the entrypoint is gone or the package did not build.
 * @param released Bytes at the last release, or `null` when that release recorded none.
 */
export function describeSizeChange(now: number | null, released: number | null): string {
  if (now === null) {
    return released === null ? "" : "Not measured now";
  }
  if (released === null) {
    return "Not recorded at release";
  }
  const change = now - released;
  if (change === 0) {
    return "No change";
  }
  const sign = change > 0 ? "+" : "−";
  // A share that rounds to nothing is left out rather than shown as 0.0%.
  const share = released === 0 ? 0 : (Math.abs(change) / released) * 100;
  const percent = share < 0.05 ? "" : ` (${sign}${share.toFixed(1)}%)`;
  return `${sign}${formatBytes(Math.abs(change))}${percent}`;
}

/** Says the gzipped size of a package's entry points, summed, as `size.json` records it; `null` when not measured. */
export function describeSize(info: Pick<PackageInfo, "size">): string | null {
  if (info.size === null) {
    return null;
  }
  return formatBytes(Object.values(info.size.entrypoints).reduce((total, entry) => total + entry.gzip, 0));
}

/**
 * A duration as the page shows it, such as `850 ms`, `2.1 s`, or `3 min 5 s`.
 * @param ms Milliseconds.
 */
export function describeDuration(ms: number): string {
  if (ms < 1_000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1_000).toFixed(1)} s`;
  }
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * A status as the page words it, with its tone, which the view gives a color and an icon: `success`,
 * `warning`, and `danger` as they read; `pending` for something under way; `muted` and `faint` for
 * what needs no action, `faint` the quieter; `plain` for a value with no tone; and `live` for a server
 * listening, whose text names its ports.
 */
export type StatusKind = "success" | "warning" | "danger" | "pending" | "muted" | "faint" | "plain" | "live";

export interface Status {
  kind: StatusKind;
  text: string;
}

/** A worktree's name: its branch, or the commit it is detached at. */
export function describeWorktree(worktree: Pick<Worktree, "branch" | "head">): string {
  return worktree.branch ?? `Detached at ${worktree.head.slice(0, 7)}`;
}

/** Where a pull request's review stands; no words when the repository requires no review. */
export function describeReview(pull: Pick<PullRequest, "isDraft" | "reviewDecision">): Status {
  if (pull.isDraft) {
    return { kind: "muted", text: "Draft" };
  }
  switch (pull.reviewDecision) {
    case "APPROVED":
      return { kind: "success", text: "Approved" };
    case "CHANGES_REQUESTED":
      return { kind: "warning", text: "Changes requested" };
    case "REVIEW_REQUIRED":
      return { kind: "muted", text: "Review required" };
    default:
      // The repository requires no review, so saying so on every pull request says nothing.
      return { kind: "faint", text: "" };
  }
}

/** A package's status, or that a fact about it could not be read, for a column headed "Status". */
export function describePackageStatus(info: Pick<PackageInfo, "errors" | "status">): Status {
  if (info.errors.length > 0) {
    return { kind: "danger", text: "Fact unreadable" };
  }
  const status = info.status ?? "";
  return { kind: "muted", text: status.charAt(0).toUpperCase() + status.slice(1) };
}

/**
 * What a package has waiting for release, as a status: a warning only in the main checkout.
 * @param isMain Whether the package is seen from the main checkout.
 */
export function describeReleaseStatus(info: Pick<PackageInfo, "isPrivate" | "release">, isMain: boolean): Status {
  const release = describeRelease(info);
  // Every branch carries commits since the last release by design; only on main is that something to act on.
  if (release.isPending && isMain) {
    return { kind: "warning", text: release.text };
  }
  return { kind: release.text === "Nothing new" ? "faint" : "plain", text: release.text };
}

/** What a server runs, as people know it: the package and script `hub` recorded, or the command found. */
export function describeServer(server: Server): string {
  return server.package === null ? server.command : `${server.package} › ${server.script ?? "?"}`;
}

/** What a server row runs: the listed server's, or what the app started. */
export function describeServerRow({ server, started }: ServerRow): string {
  return server === null ? `${started!.package} › ${started!.script}` : describeServer(server);
}

/** Each state a server row can be in, which `describeServerState` words. */
const SERVER_STATUS = {
  listening: ({ server }: ServerRow): Status => ({
    kind: "live",
    text: server!.ports.map((port) => `:${port}`).join(", "),
  }),
  starting: (): Status => ({ kind: "pending", text: "Starting" }),
  stopped: (): Status => ({ kind: "muted", text: "Stopped" }),
  ended: (): Status => ({ kind: "muted", text: "Ended" }),
  // No exit code means it could not start or a signal ended it, which a stop from the app never reports.
  "ended without code": (): Status => ({ kind: "danger", text: "Ended without an exit code" }),
  "ended with code": ({ started }: ServerRow): Status => ({
    kind: "danger",
    text: `Ended with code ${started!.exitCode}`,
  }),
} as const;

export type ServerState = keyof typeof SERVER_STATUS;

/** Every state a server row can be in, so a check can ask that each one is shown somewhere. */
export const SERVER_STATES = Object.keys(SERVER_STATUS) as ServerState[];

/** Which state a server row is in: listening, starting, or ended, and how. */
export function serverStateOf({ server, started }: ServerRow): ServerState {
  if (server !== null && server.ports.length > 0) {
    return "listening";
  }
  if (started === null || started.exitedAt === null) {
    return "starting";
  }
  if (started.isStopped) {
    return "stopped";
  }
  if (started.exitCode === 0) {
    return "ended";
  }
  return started.exitCode === null ? "ended without code" : "ended with code";
}

/** Whether a server listens, starts, or ended, and how. */
export function describeServerState(row: ServerRow): Status {
  return SERVER_STATUS[serverStateOf(row)](row);
}

/** A run as the command it is, such as `hub test styles`. */
export function describeRun(run: Pick<Run, "command" | "packages">): string {
  return `hub ${run.command} ${run.packages.length === 0 ? "(all packages)" : run.packages.map(shortName).join(" ")}`;
}

type RunFacts = Pick<Run, "exitedAt" | "exitCode" | "isStopped" | "steps">;

/** Each state a run can be in, which `describeRunState` words. */
const RUN_STATUS = {
  // Before its first step, and for the whole of a run that reports none, such as a release readiness check.
  running: (): Status => ({ kind: "pending", text: "Running" }),
  "running steps": ({ steps }: RunFacts): Status => {
    const done = steps.filter(({ status }) => status !== "running").length;
    return { kind: "pending", text: `Running, ${done} of ${steps.length} done` };
  },
  // The app marks a run stopped at once, and ends it when its process exits.
  stopping: (): Status => ({ kind: "pending", text: "Stopping" }),
  stopped: (): Status => ({ kind: "muted", text: "Stopped" }),
  passed: (): Status => ({ kind: "success", text: "Passed" }),
  "failed without code": (): Status => ({ kind: "danger", text: "Failed" }),
  "failed with code": ({ exitCode }: RunFacts): Status => ({ kind: "danger", text: `Failed with code ${exitCode}` }),
} as const;

export type RunState = keyof typeof RUN_STATUS;

/** Every state a run can be in, so a check can ask that each one is shown somewhere. */
export const RUN_STATES = Object.keys(RUN_STATUS) as RunState[];

/** Which state a run is in: under way, stopping, or how it ended. */
export function runStateOf(run: RunFacts): RunState {
  if (run.exitedAt === null) {
    return run.isStopped ? "stopping" : run.steps.length === 0 ? "running" : "running steps";
  }
  if (run.isStopped) {
    return "stopped";
  }
  if (run.exitCode === 0) {
    return "passed";
  }
  return run.exitCode === null ? "failed without code" : "failed with code";
}

/** Whether a run is under way, with its progress, or how it ended. */
export function describeRunState(run: RunFacts): Status {
  return RUN_STATUS[runStateOf(run)](run);
}

/** How one package's script in a run stands. */
export function describeStepStatus(step: Pick<RunStep, "status">): Status {
  switch (step.status) {
    case "running":
      return { kind: "pending", text: "Running" };
    case "passed":
      return { kind: "success", text: "Passed" };
    case "skipped":
      return { kind: "muted", text: "Skipped" };
    case "warned":
      return { kind: "warning", text: "Warned" };
    default:
      return { kind: "danger", text: step.status === "timed-out" ? "Timed out" : "Failed" };
  }
}

/** How one publish precondition stands. */
export function describeReleaseCheck(check: Pick<ReleaseCheck, "status">): Status {
  switch (check.status) {
    case "ready":
      return { kind: "success", text: "Ready" };
    case "blocked":
      return { kind: "danger", text: "Blocked" };
    default:
      return { kind: "warning", text: "Unresolved" };
  }
}

const RELEASE_STAGES: Record<ReleaseNextStep["stage"], string> = {
  cut: "This version is released. The next release starts with a new version:",
  fix: "Not ready to publish. Fix each of these first:",
  tag: "Ready. To publish it:",
  unknown: "The next step cannot be told:",
};

/** What the next step towards publishing is, introducing the list of its steps. */
export function describeReleaseStage(stage: ReleaseNextStep["stage"]): string {
  return RELEASE_STAGES[stage];
}

/**
 * A release step split into its words and the command after its colon, when that is a `pnpm` or `git`
 * command, so the view can set it as something to copy. `text` ends with the colon when there is one.
 */
export function describeReleaseStep(step: string): { text: string; command: string | null } {
  const colon = step.indexOf(": ");
  const command = colon === -1 ? "" : step.slice(colon + 2);
  return /^(pnpm|git) /.test(command) ? { command, text: step.slice(0, colon + 1) } : { command: null, text: step };
}

/** One documentation file that needs work, what is wrong with it, and the English it follows, if any. */
export interface DocumentationRow {
  file: string;
  state: string;
  follows: string;
}

/**
 * The documentation files a package lacks or whose translation is behind, and what to say when there
 * are none.
 */
export function describeDocumentation(info: Pick<PackageInfo, "documentation" | "translations">): {
  rows: DocumentationRow[];
  summary: string;
} {
  const missing = info.documentation?.missing ?? [];
  const stale = info.translations?.stale ?? [];
  const unsourced = info.translations?.unsourced ?? [];
  const rows = [
    ...missing.map((file) => ({ file, follows: "", state: "Missing; hub check requires it" })),
    ...stale.map((file) => ({
      file,
      follows: info.translations?.staleSources?.[file] ?? "",
      state: "Behind its English",
    })),
    ...unsourced.map((file) => ({
      file,
      follows: "",
      state: "Records no English source, so its drift cannot be judged",
    })),
  ];
  const summary =
    info.documentation === undefined
      ? "This worktree's hub does not report missing documentation files."
      : info.documentation === null
        ? "No rule asks this package for documentation files."
        : "Every required file is present, and every translation follows its English.";
  return { rows, summary };
}

/** Why an action button is disabled when the page has no token. */
export const NO_TOKEN =
  "Open the app from the address it printed, which carries its token, to start or stop servers and checks, or open the editor.";
