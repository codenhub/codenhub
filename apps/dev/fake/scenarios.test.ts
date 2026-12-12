import { describe, expect, it } from "vitest";

import { RUN_STATES, runStateOf, SERVER_STATES, serverStateOf } from "../client/describe.ts";
import { serverRowsOf } from "../client/model.ts";
import { findAttention, lastOutcomes } from "../server/attention.ts";
import type { AttentionItem, ReleaseCheck, ReleaseNextStep, RunStep } from "../shared/types.ts";
import { type FakeData, SCENARIOS } from "./scenarios.ts";

// Every state the page must handle shows in at least one scenario. Where a state is a union of the
// shared types, its list is typed against the union, so a new member fails type checking until a
// scenario shows it.

const built: FakeData[] = Object.values(SCENARIOS).map(({ build }) => build(new Date("2026-12-10T12:00:00Z")));
const states = built.map(({ state }) => state);
const runs = states.flatMap((state) => state.runs);

/** Lists the members of a union, typed so a member left out, or one the union lacks, fails type checking. */
const members = <T extends string>(record: Record<T, true>): T[] => Object.keys(record) as T[];

/** Which of `findAttention`'s items an item is, by the shape of its ID. */
function attentionKind({ id }: AttentionItem): string {
  if (id.startsWith("server:")) {
    return "leftover server";
  }
  if (id.includes(":run:")) {
    return "failed check";
  }
  if (id.includes(":error:")) {
    return "fact unreadable";
  }
  if (id.endsWith(":translations")) {
    return "translations behind";
  }
  if (id.endsWith(":unreleased")) {
    return "unreleased on main";
  }
  if (id.endsWith(":packages")) {
    return "packages unreadable";
  }
  return `unknown kind, id ${id}`;
}

const shown = (values: Iterable<string>): string[] => [...new Set(values)].sort();

describe("scenarios", () => {
  it("show every kind of item that needs attention", () => {
    const kinds = states.flatMap((state) => findAttention(state, lastOutcomes(state.runs)).map(attentionKind));
    expect(shown(kinds)).toEqual(
      shown([
        "failed check",
        "fact unreadable",
        "leftover server",
        "packages unreadable",
        "translations behind",
        "unreleased on main",
      ]),
    );
  });

  it("show every release stage and check state, and a report that could not be read", () => {
    const releases = states.flatMap((state) => state.releases);
    const stages = members<ReleaseNextStep["stage"]>({ cut: true, fix: true, tag: true, unknown: true });
    const checks = members<ReleaseCheck["status"]>({ blocked: true, ready: true, unknown: true });
    expect(shown(releases.flatMap(({ report }) => (report === null ? [] : [report.next.stage])))).toEqual(
      shown(stages),
    );
    expect(shown(releases.flatMap(({ report }) => report?.checks.map(({ status }) => status) ?? []))).toEqual(
      shown(checks),
    );
    expect(releases.some(({ error, report }) => error !== null && report === null)).toBe(true);
  });

  it("show every server state, and servers that could not be listed", () => {
    // Every state the page words, as `describe.ts` lists them, so a new wording needs a scenario.
    expect(shown(states.flatMap((state) => serverRowsOf(state).map(serverStateOf)))).toEqual(shown(SERVER_STATES));
    expect(states.some(({ servers }) => servers.unavailable !== null)).toBe(true);
    expect(states.some(({ servers }) => servers.error !== null && servers.servers.length > 0)).toBe(true);
  });

  it("show every run and step state, a run without steps, and a run over several packages", () => {
    const steps = members<RunStep["status"]>({
      failed: true,
      passed: true,
      running: true,
      skipped: true,
      "timed-out": true,
      warned: true,
    });
    expect(shown(runs.map(runStateOf))).toEqual(shown(RUN_STATES));
    expect(shown(runs.flatMap((run) => run.steps.map(({ status }) => status)))).toEqual(shown(steps));
    expect(runs.some(({ hasSteps }) => hasSteps === false)).toBe(true);
    expect(runs.some(({ packages }) => packages.length > 1)).toBe(true);
  });

  it("show release readiness runs as the app keeps them, without steps", () => {
    const releases = runs.filter(({ command }) => command === "release");
    expect(releases.length).toBeGreaterThan(0);
    for (const release of releases) {
      expect(release).toMatchObject({ hasSteps: null, steps: [] });
    }
  });

  it("show worktrees detached and not compared with main", () => {
    const worktrees = states.flatMap((state) => state.worktrees);
    expect(worktrees.some(({ branch }) => branch === null)).toBe(true);
    expect(worktrees.some(({ ahead, behind }) => ahead === null && behind === null)).toBe(true);
  });

  it("show a branch that raises a package's version and changes its size from the main checkout's", () => {
    const differs = states.some(({ worktrees }) => {
      const main = worktrees.find(({ isMain }) => isMain)?.packages ?? [];
      return worktrees
        .filter(({ isMain }) => !isMain)
        .flatMap(({ packages }) => packages ?? [])
        .some((info) => {
          const before = main.find(({ package: name }) => name === info.package);
          return (
            before !== undefined &&
            info.release?.isVersionRaised === true &&
            info.version !== before.version &&
            JSON.stringify(info.size) !== JSON.stringify(before.size)
          );
        });
    });
    expect(differs).toBe(true);
  });

  it("show GitHub read with nothing open, and pull requests in every review state", () => {
    const github = states.map((state) => state.github);
    expect(
      github.some(({ issues, pullRequests, readAt }) => readAt !== null && issues.length + pullRequests.length === 0),
    ).toBe(true);
    const pulls = github.flatMap(({ pullRequests }) => pullRequests);
    expect(pulls.some(({ isDraft }) => isDraft)).toBe(true);
    expect(
      shown(
        pulls.flatMap(({ isDraft, reviewDecision }) => (isDraft || reviewDecision === null ? [] : [reviewDecision])),
      ),
    ).toEqual(shown(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]));
  });

  it("show packages never released, with a preview, with metadata, and with what their documentation lacks", () => {
    const packages = states.flatMap((state) => state.worktrees.flatMap((worktree) => worktree.packages ?? []));
    expect(packages.some(({ isPrivate, release }) => !isPrivate && release?.tag === null)).toBe(true);
    expect(packages.some(({ environments }) => environments.includes("preview"))).toBe(true);
    expect(packages.some(({ description, metadata }) => description && metadata?.listed && metadata.demoUrl)).toBe(
      true,
    );
    expect(packages.some(({ metadata }) => metadata?.listed === false)).toBe(true);
    expect(packages.some(({ documentation }) => (documentation?.missing.length ?? 0) > 0)).toBe(true);
    expect(packages.some(({ documentation }) => documentation === null)).toBe(true);
  });
});
