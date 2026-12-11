import { appState, packageInfo, run, server, worktree } from "../server/fixtures.ts";
import type {
  PackageInfo,
  ReleaseCheck,
  ReleaseReport,
  Run,
  SizeRecord,
  StartedServer,
  Worktree,
} from "../shared/types.ts";

// Named states for working on the page without the real app, typed against what the server sends,
// so a change to that shape breaks them at type checking. Times are relative to `now`, so ages read
// as they would live.

/** What a scenario starts from. */
export interface FakeData {
  /** The state but what needs attention, which the fake server reads from it as the app does. */
  state: ReturnType<typeof appState>;
  /** Output kept for runs and servers, by ID. */
  output: Record<string, string[]>;
  /** IDs of runs and servers whose output keeps growing while the scenario is shown. */
  streaming: string[];
  /** Whole release reports by worktree, of which the state carries only the totals. */
  releaseReports: { worktree: string; report: ReleaseReport }[];
}

export interface Scenario {
  description: string;
  build: (now: Date) => FakeData;
}

export const ROOT = "/work/codenhub";

const ago = (now: Date, minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();

const sized = (minified: number, gzip: number, sha256: string): PackageInfo["size"] => ({
  bundler: "rolldown",
  entrypoints: { ".": { gzip, minified, sha256 } },
});

const published = (name: string, location: string, version: string, fields: Partial<PackageInfo>): PackageInfo =>
  packageInfo({
    homepage: `https://coden.agency/${location}`,
    location,
    package: name,
    release: { commitsSince: 0, isVersionRaised: false, tag: `${name}@${version}` },
    version,
    ...fields,
  });

/** The workspace's packages, each with nothing to report. */
const PACKAGES: readonly PackageInfo[] = [
  published("@codenhub/styles", "packages/styles", "0.9.2", {
    environments: ["dev", "debug", "demo"],
    size: sized(48_210, 9_804, "styles-1"),
    translations: { count: 3, stale: [], unsourced: [] },
  }),
  published("@codenhub/icons", "packages/icons", "0.5.0", {
    environments: ["dev", "debug", "demo"],
    size: sized(3_120, 1_402, "icons-1"),
  }),
  published("@codenhub/theme", "packages/theme", "0.6.1", {
    environments: ["dev", "debug", "demo"],
    size: sized(5_870, 2_311, "theme-1"),
  }),
  published("@codenhub/toaster", "packages/toaster", "0.3.0", {
    environments: ["dev", "debug", "demo"],
    size: sized(7_402, 2_960, "toaster-1"),
  }),
  published("@codenhub/error", "packages/error", "0.4.0", { environments: [], size: sized(1_210, 610, "error-1") }),
  published("frisket", "packages/frisket", "0.5.0", { environments: [], size: sized(12_400, 4_100, "frisket-1") }),
  packageInfo({
    environments: [],
    isPrivate: true,
    location: "packages/tools",
    package: "@codenhub/tools",
    release: null,
    size: null,
    version: "0.0.1",
  }),
  packageInfo({
    environments: ["dev"],
    isPrivate: true,
    location: "apps/docs",
    package: "@codenhub/docs",
    release: null,
    size: null,
    version: "0.0.1",
  }),
];

/** The packages, with the named ones changed. */
function packages(changes: Record<string, Partial<PackageInfo>> = {}): PackageInfo[] {
  return PACKAGES.map((info) => ({ ...info, ...changes[info.package] }));
}

function mainCheckout(now: Date, fields: Partial<Worktree> = {}): Worktree {
  return worktree({ packages: packages(), packagesReadAt: ago(now, 1), path: ROOT, touched: [], ...fields });
}

function branch(now: Date, name: string, fields: Partial<Worktree> = {}): Worktree {
  return worktree({
    ahead: 2,
    branch: name,
    changes: 1,
    head: "0123456789abcdef",
    isMain: false,
    packages: packages(),
    packagesReadAt: ago(now, 2),
    path: `${ROOT}-wt/${name.replace(/\//g, "-")}`,
    touched: ["@codenhub/styles"],
    ...fields,
  });
}

/** GitHub and npm read recently, with a little open work. */
function fresh(now: Date): Pick<FakeData["state"], "github" | "registry"> {
  return {
    github: {
      error: null,
      isReading: false,
      issues: [
        {
          labels: ["pkg:styles", "type:bug"],
          number: 412,
          title: "styles: .compact does not apply inside a dialog",
          updatedAt: ago(now, 300),
          url: "https://github.com/codenhub/codenhub/issues/412",
        },
        {
          labels: [],
          number: 398,
          title: "icons: add the brand marks",
          updatedAt: ago(now, 4_000),
          url: "https://github.com/codenhub/codenhub/issues/398",
        },
      ],
      pullRequests: [
        {
          branch: "feat/styles-density",
          isDraft: false,
          labels: ["pkg:styles"],
          number: 931,
          reviewDecision: "REVIEW_REQUIRED",
          title: "feat(styles): a denser table",
          updatedAt: ago(now, 45),
          url: "https://github.com/codenhub/codenhub/pull/931",
        },
      ],
      readAt: ago(now, 2),
    },
    registry: {
      error: null,
      isReading: false,
      readAt: ago(now, 4),
      versions: Object.fromEntries(
        PACKAGES.filter(({ isPrivate }) => !isPrivate).map(({ package: name, version }) => [name, version]),
      ),
    },
  };
}

/** A scenario with no output, nothing streaming, and no release report. */
const quiet = (state: FakeData["state"]): FakeData => ({ output: {}, releaseReports: [], state, streaming: [] });

/** Lines a check prints while it runs, repeated for as long as it streams. */
export const CHECK_LINES = [
  "> vitest run",
  "",
  " RUN  v4.0.8 /work/codenhub/packages/styles",
  "",
  " ✓ src/compact.test.ts (12 tests) 41ms",
  " ✓ src/table.test.ts (31 tests) 88ms",
  " ✓ src/tokens.test.ts (7 tests) 12ms",
  "",
  " Test Files  3 passed (3)",
  "      Tests  50 passed (50)",
];

const releaseChecks = (blocked: boolean): ReleaseCheck[] => [
  { detail: "This version is not on npm yet.", name: "version", status: "ready" },
  blocked
    ? { detail: "2 files are uncommitted: src/table.css, package.json.", name: "clean", status: "blocked" }
    : { detail: "Nothing is uncommitted.", name: "clean", status: "ready" },
  { detail: "The tarball holds 41 files, all declared.", name: "tarball", status: "ready" },
  blocked
    ? { detail: "docs/pt-BR/README.md follows an older English README.", name: "translations", status: "blocked" }
    : { detail: "Every translation follows its English.", name: "translations", status: "ready" },
  blocked
    ? { detail: "size.json does not match a fresh build: . grew 1.2 kB gzipped.", name: "size", status: "blocked" }
    : { detail: "size.json matches a fresh build.", name: "size", status: "ready" },
];

/** A readiness report for a package, whole and as the state carries it. */
export function releaseOf(
  info: PackageInfo,
  run: Pick<Run, "id" | "worktree" | "exitedAt">,
  blocked: boolean,
): { report: ReleaseReport; readiness: FakeData["state"]["releases"][number] } {
  const short = info.package.slice(info.package.indexOf("/") + 1);
  const next = blocked
    ? { stage: "fix" as const, steps: ["Fix the blocked checks above, then check again."] }
    : {
        stage: "cut" as const,
        steps: [
          `pnpm hub release:cut ${short} patch`,
          `Merge the release pull request, then run pnpm hub publish ${short}.`,
        ],
      };
  const released: SizeRecord = info.size ?? { bundler: "rolldown", entrypoints: {} };
  const measured: SizeRecord = {
    ...released,
    entrypoints: Object.fromEntries(
      Object.entries(released.entrypoints).map(([subpath, { gzip, minified }]) => [
        subpath,
        blocked ? { gzip: Math.round(gzip * 1.12), minified: Math.round(minified * 1.1) } : { gzip, minified },
      ]),
    ),
  };
  const releasedTag = info.release?.tag ?? null;
  const report: ReleaseReport = {
    checks: releaseChecks(blocked),
    location: info.location,
    next,
    package: info.package,
    size: { measured, released, releasedTag },
    version: info.version,
  };
  return {
    readiness: {
      error: null,
      package: info.package,
      readAt: run.exitedAt ?? new Date(0).toISOString(),
      report: {
        checks: report.checks,
        next,
        releasedTag,
        sizes: Object.fromEntries(
          Object.entries(released.entrypoints).map(([subpath, entry]) => [
            subpath,
            { now: measured.entrypoints[subpath] ?? null, released: entry },
          ]),
        ),
        version: info.version,
      },
      runId: run.id,
      worktree: run.worktree,
    },
    report,
  };
}

function startedServer(fields: Partial<StartedServer> & Pick<StartedServer, "id" | "startedAt">): StartedServer {
  return {
    exitCode: null,
    exitedAt: null,
    isStopped: false,
    package: "@codenhub/styles",
    script: "dev",
    worktree: ROOT,
    ...fields,
  };
}

const SERVER_LINES = ["", "  VITE v7.2.2  ready in 412 ms", "", "  ➜  Local:   http://localhost:5183/", ""];

export const SCENARIOS: Record<string, Scenario> = {
  calm: {
    build: (now) =>
      quiet(
        appState({
          ...fresh(now),
          updatedAt: now.toISOString(),
          worktrees: [mainCheckout(now), branch(now, "feat/styles-density")],
        }),
      ),
    description: "Everything read, nothing needs attention.",
  },
  attention: {
    build: (now) => {
      const failed = run({
        command: "lint",
        exitCode: 1,
        exitedAt: ago(now, 8),
        id: "1",
        packages: ["@codenhub/theme"],
        startedAt: ago(now, 9),
        steps: [{ durationMs: 3_100, package: "@codenhub/theme", script: "lint", status: "failed" }],
        worktree: ROOT,
      });
      return {
        ...quiet(
          appState({
            ...fresh(now),
            runs: [failed],
            servers: {
              error: null,
              isReading: false,
              readAt: ago(now, 0.2),
              servers: [server({ pid: 7311, worktree: `${ROOT}-wt/removed-branch` })],
              unavailable: null,
            },
            updatedAt: now.toISOString(),
            worktrees: [
              mainCheckout(now, {
                packages: packages({
                  "@codenhub/icons": {
                    release: { commitsSince: 12, isVersionRaised: false, tag: "@codenhub/icons@0.5.0" },
                  },
                  "@codenhub/styles": {
                    translations: {
                      count: 3,
                      stale: ["docs/pt-BR/README.md"],
                      staleSources: { "docs/pt-BR/README.md": "README.md" },
                      unsourced: [],
                    },
                  },
                }),
              }),
              branch(now, "feat/styles-density"),
              branch(now, "fix/theme-flash", {
                packages: null,
                packagesError: "hub info exited with code 1: Cannot find module 'packages/tools/src/cli.ts'.",
                touched: ["@codenhub/theme"],
              }),
            ],
          }),
        ),
        output: {
          "1": ["> oxlint packages/theme", "", "  × eqeqeq: expected === and instead saw ==", "Found 1 error."],
        },
      };
    },
    description: "A package to release, a stale translation, a failed check, a leftover server, and a failed read.",
  },
  "github-signed-out": {
    build: (now) =>
      quiet(
        appState({
          ...fresh(now),
          github: {
            error: "gh is not signed in. Run gh auth login, then refresh.",
            isReading: false,
            issues: [],
            pullRequests: [],
            readAt: null,
          },
          updatedAt: now.toISOString(),
          worktrees: [mainCheckout(now), branch(now, "feat/styles-density")],
        }),
      ),
    description: "GitHub cannot be read: gh is missing or signed out.",
  },
  "npm-stale": {
    build: (now) => {
      const base = fresh(now);
      return quiet(
        appState({
          ...base,
          registry: {
            error: "npm did not answer: request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND.",
            isReading: false,
            readAt: ago(now, 190),
            versions: { ...base.registry.versions, "@codenhub/styles": "0.9.1" },
          },
          updatedAt: now.toISOString(),
          worktrees: [mainCheckout(now)],
        }),
      );
    },
    description: "npm unreachable, with versions read three hours ago.",
  },
  "old-hub": {
    build: (now) =>
      quiet(
        appState({
          ...fresh(now),
          updatedAt: now.toISOString(),
          worktrees: [
            mainCheckout(now),
            branch(now, "chore/old-branch", {
              ahead: 3,
              behind: 140,
              packages: null,
              packagesUnavailable: "This branch's hub predates hub info, so its packages cannot be read here.",
              touched: ["@codenhub/icons", "frisket"],
            }),
          ],
        }),
      ),
    description: "A worktree whose hub predates hub info, so its packages are unavailable.",
  },
  reading: {
    build: (now) =>
      quiet(
        appState({
          github: { error: null, isReading: true, issues: [], pullRequests: [], readAt: null },
          registry: { error: null, isReading: true, readAt: null, versions: {} },
          servers: { error: null, isReading: true, readAt: null, servers: [], unavailable: null },
          updatedAt: now.toISOString(),
          worktrees: [
            mainCheckout(now, { isReading: true, packages: null, packagesReadAt: null, touched: null }),
            branch(now, "feat/styles-density", {
              isReading: true,
              packages: null,
              packagesReadAt: null,
              touched: null,
            }),
          ],
        }),
      ),
    description: "The first seconds after the app starts: nothing read yet.",
  },
  running: {
    build: (now) => {
      const going = run({
        command: "test",
        exitCode: null,
        exitedAt: null,
        id: "2",
        packages: ["@codenhub/styles"],
        startedAt: ago(now, 0.5),
        steps: [
          { durationMs: 2_300, package: "@codenhub/tools", script: "build", status: "passed" },
          { durationMs: 4_200, package: "@codenhub/styles", script: "build", status: "passed" },
          { durationMs: null, package: "@codenhub/styles", script: "test", status: "running" },
        ],
        worktree: ROOT,
      });
      const failed = run({
        command: "typecheck",
        exitCode: 1,
        exitedAt: ago(now, 6),
        id: "1",
        packages: [],
        startedAt: ago(now, 7),
        steps: [
          { durationMs: 2_100, package: "@codenhub/icons", script: "typecheck", status: "passed" },
          { durationMs: 2_900, package: "@codenhub/styles", script: "typecheck", status: "failed" },
          { durationMs: 1_800, package: "frisket", script: "typecheck", status: "passed" },
        ],
        worktree: `${ROOT}-wt/feat-styles-density`,
      });
      return {
        output: {
          "1": [
            "[@codenhub/styles] src/table.ts(41,7): error TS2322: Type 'string' is not assignable to type 'number'.",
          ],
          "2": [],
        },
        releaseReports: [],
        state: appState({
          ...fresh(now),
          runs: [failed, going],
          updatedAt: now.toISOString(),
          worktrees: [mainCheckout(now), branch(now, "feat/styles-density")],
        }),
        streaming: ["2"],
      };
    },
    description: "A check streaming output in the main checkout, and a failed one in a branch.",
  },
  servers: {
    build: (now) => {
      const running = startedServer({ id: "s1", startedAt: ago(now, 30) });
      const starting = startedServer({ id: "s2", package: "@codenhub/icons", startedAt: ago(now, 0.05) });
      const stopped = startedServer({
        exitedAt: ago(now, 12),
        id: "s3",
        isStopped: true,
        package: "@codenhub/theme",
        startedAt: ago(now, 50),
      });
      const failed = startedServer({
        exitCode: 1,
        exitedAt: ago(now, 3),
        id: "s4",
        package: "@codenhub/toaster",
        script: "demo",
        startedAt: ago(now, 4),
      });
      return {
        output: {
          s1: SERVER_LINES,
          s2: [],
          s3: SERVER_LINES,
          s4: ["Error: Port 5202 is already in use", "    at httpServerStart (vite/dist/node/chunks/dep.js:1:1)"],
        },
        releaseReports: [],
        state: appState({
          ...fresh(now),
          servers: {
            error: null,
            isReading: false,
            readAt: ago(now, 0.1),
            servers: [
              server({
                pid: 9101,
                ports: [5183],
                startedAt: running.startedAt,
                worktree: ROOT,
                package: "@codenhub/styles",
              }),
              server({
                package: "@codenhub/icons",
                pid: 9102,
                ports: [],
                startedAt: starting.startedAt,
                worktree: ROOT,
              }),
              server({
                command: "node astro.js dev",
                isRegistered: false,
                package: null,
                pid: 9200,
                ports: [4321],
                script: null,
                startedAt: null,
                worktree: `${ROOT}-wt/feat-styles-density`,
              }),
              server({
                command: "node server.js",
                isRegistered: false,
                package: null,
                pid: 9300,
                ports: [3000],
                script: null,
                startedAt: null,
                worktree: null,
              }),
            ],
            unavailable: null,
          },
          started: [running, starting, stopped, failed],
          updatedAt: now.toISOString(),
          worktrees: [mainCheckout(now), branch(now, "feat/styles-density")],
        }),
        streaming: ["s1"],
      };
    },
    description: "Servers starting, running, stopped, failed, found without hub, and from no worktree.",
  },
  "release-blocked": {
    build: (now) => {
      const styles = { ...PACKAGES[0]!, version: "0.9.3" };
      const check: Run = run({
        command: "release",
        exitCode: 1,
        exitedAt: ago(now, 2),
        id: "1",
        packages: ["@codenhub/styles"],
        startedAt: ago(now, 3),
        steps: [{ durationMs: 41_000, package: "@codenhub/styles", script: "build", status: "passed" }],
        worktree: ROOT,
      });
      const blocked = releaseOf(styles, check, true);
      return {
        output: { "1": ["Warning: release tags could not be fetched; the local ones were used."] },
        releaseReports: [{ report: blocked.report, worktree: ROOT }],
        state: appState({
          ...fresh(now),
          releases: [blocked.readiness],
          runs: [check],
          updatedAt: now.toISOString(),
          worktrees: [
            mainCheckout(now, {
              changes: 2,
              packages: packages({
                "@codenhub/styles": {
                  release: { commitsSince: 7, isVersionRaised: true, tag: "@codenhub/styles@0.9.2" },
                  version: "0.9.3",
                },
              }),
            }),
          ],
        }),
        streaming: [],
      };
    },
    description: "A release readiness check that found blocked preconditions, on @codenhub/styles.",
  },
  many: {
    build: (now) =>
      quiet(
        appState({
          ...fresh(now),
          updatedAt: now.toISOString(),
          worktrees: [
            mainCheckout(now),
            ...Array.from({ length: 19 }, (_, index) =>
              branch(now, `agent/task-${String(index + 1).padStart(2, "0")}`, {
                ahead: index % 5,
                behind: (index * 7) % 30,
                changes: index % 4,
                isReading: index % 6 === 0,
                touched: [PACKAGES[index % PACKAGES.length]!.package],
              }),
            ),
          ],
        }),
      ),
    description: "Twenty worktrees, for density.",
  },
};

export const DEFAULT_SCENARIO = "calm";
