import type { AppState, PackageInfo, Run, Server, Worktree } from "../shared/types.ts";

/** A package with nothing to report, for tests to change one fact of. */
export function packageInfo(fields: Partial<PackageInfo> = {}): PackageInfo {
  return {
    environments: ["browser"],
    errors: [],
    isDocumented: true,
    isPrivate: false,
    location: "packages/error",
    package: "@codenhub/error",
    release: { commitsSince: 0, isVersionRaised: false, tag: "@codenhub/error@0.4.0" },
    size: null,
    status: "active",
    translations: null,
    version: "0.4.0",
    ...fields,
  };
}

/** A clean worktree, for tests to change one fact of. */
export function worktree(fields: Partial<Worktree> = {}): Worktree {
  return {
    ahead: 0,
    behind: 0,
    branch: "main",
    changes: 0,
    head: "abcdef0123",
    isMain: true,
    isReading: false,
    packages: [],
    packagesError: null,
    packagesUnavailable: null,
    packagesReadAt: null,
    path: "/repo",
    touched: null,
    ...fields,
  };
}

/** A run that passed, for tests to change one fact of. */
export function run(fields: Partial<Run> = {}): Run {
  return {
    command: "test",
    exitCode: 0,
    exitedAt: "2026-12-09T12:01:00.000Z",
    hasSteps: true,
    id: "1",
    isStopped: false,
    package: null,
    startedAt: "2026-12-09T12:00:00.000Z",
    steps: [],
    worktree: "/repo",
    ...fields,
  };
}

/** A server `hub` recorded in the main checkout, for tests to change one fact of. */
export function server(fields: Partial<Server> = {}): Server {
  return {
    command: "node vite.js",
    isRegistered: true,
    package: "@codenhub/error",
    pid: 4321,
    ports: [5185],
    script: "dev",
    startedAt: "2026-12-09T12:00:00.000Z",
    worktree: "/repo",
    ...fields,
  };
}

/** A state with nothing to report but what a test gives it. */
export function appState(fields: Partial<Omit<AppState, "attention">> = {}): Omit<AppState, "attention"> {
  return {
    github: { error: null, isReading: false, issues: [], pullRequests: [], readAt: null },
    registry: { error: null, isReading: false, readAt: null, versions: {} },
    releases: [],
    runs: [],
    servers: { error: null, isReading: false, readAt: null, servers: [], unavailable: null },
    started: [],
    updatedAt: "2026-12-09T12:00:00.000Z",
    worktrees: [worktree()],
    ...fields,
  };
}
