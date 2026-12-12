import { describe, expect, it } from "vitest";

import { SCENARIOS } from "../fake/scenarios.ts";
import { appState, run, worktree } from "../server/fixtures.ts";
import { applyPatch, diffState, type StatePatch } from "./patch.ts";
import type { AppState } from "./types.ts";

const NOW = new Date("2026-12-10T12:00:00Z");

const state = (fields: Partial<Omit<AppState, "attention">> = {}): AppState => ({ ...appState(fields), attention: [] });

const main = worktree({ branch: "main", path: "/repo" });
const branch = worktree({ branch: "fix", isMain: false, path: "/repo/.worktrees/fix" });
const other = worktree({ branch: "docs", isMain: false, path: "/repo/.worktrees/docs" });

describe("diffState", () => {
  it("finds nothing when no part changed, even when a part is a new but equal object", () => {
    const previous = state({ worktrees: [main, branch] });
    expect(diffState(previous, previous)).toBeNull();
    expect(
      diffState(previous, {
        ...previous,
        github: { ...previous.github },
        runs: [...previous.runs],
        worktrees: previous.worktrees.map((each) => ({ ...each })),
      }),
    ).toBeNull();
  });

  it("carries only the parts that changed", () => {
    const previous = state({ worktrees: [main] });
    const next = { ...previous, runs: [run()], updatedAt: "2026-12-10T12:00:01.000Z" };
    expect(diffState(previous, next)).toEqual({ runs: [run()], updatedAt: "2026-12-10T12:00:01.000Z" });
  });

  it("carries only the worktrees that changed, with every path in order", () => {
    const previous = state({ worktrees: [main, branch, other] });
    const changed = { ...branch, changes: 3 };
    const next = { ...previous, worktrees: [main, changed, { ...other }] };
    expect(diffState(previous, next)).toEqual({
      worktrees: { changed: [changed], paths: [main.path, branch.path, other.path] },
    });
  });

  it("carries the new order alone when only the order changed", () => {
    const previous = state({ worktrees: [main, branch, other] });
    expect(diffState(previous, { ...previous, worktrees: [main, other, branch] })).toEqual({
      worktrees: { changed: [], paths: [main.path, other.path, branch.path] },
    });
  });

  it("carries a removed worktree as its path left out, and an added one whole", () => {
    const previous = state({ worktrees: [main, branch] });
    expect(diffState(previous, { ...previous, worktrees: [main, other] })).toEqual({
      worktrees: { changed: [other], paths: [main.path, other.path] },
    });
  });
});

describe("applyPatch", () => {
  it("replaces the parts the patch carries and keeps the rest", () => {
    const previous = state({ worktrees: [main, branch] });
    const changed = { ...branch, changes: 2 };
    const next = applyPatch(previous, {
      runs: [run()],
      worktrees: { changed: [changed], paths: [branch.path, main.path] },
    });
    expect(next).toEqual({ ...previous, runs: [run()], worktrees: [changed, main] });
    expect(next.worktrees[1]).toBe(main);
    expect(next.github).toBe(previous.github);
  });

  it("refuses a patch naming a worktree it neither carries nor the state has", () => {
    expect(() =>
      applyPatch(state({ worktrees: [main] }), { worktrees: { changed: [], paths: [main.path, other.path] } }),
    ).toThrow(other.path);
  });
});

describe("a patch applied to the state it was taken from", () => {
  const scenarios = Object.entries(SCENARIOS).map(([name, { build }]) => [name, build(NOW).state] as const);

  /** Each state of one scenario that follows another, in both directions, so every part changes somewhere. */
  const pairs = scenarios.flatMap(([name, from], index) => {
    const [nextName, to] = scenarios[(index + 1) % scenarios.length]!;
    return [
      [`${name} to ${nextName}`, from, to],
      [`${nextName} to ${name}`, to, from],
    ] as const;
  });

  it.each(pairs)("gives the state it was taken to, %s", (_, from, to) => {
    const previous = { ...from, attention: [] };
    const next = { ...to, attention: [] };
    // Over JSON, as the page receives both.
    const patch = JSON.parse(JSON.stringify(diffState(previous, next) ?? {})) as StatePatch;
    expect(applyPatch(JSON.parse(JSON.stringify(previous)) as AppState, patch)).toEqual(
      JSON.parse(JSON.stringify(next)),
    );
  });

  it.each(scenarios)("gives the same state for a worktree's change, %s", (_, from) => {
    const previous = { ...from, attention: [] };
    const [first, ...rest] = previous.worktrees;
    const next = { ...previous, worktrees: [...rest, { ...first!, changes: first!.changes + 1 }] };
    const patch = diffState(previous, next)!;
    expect(patch.worktrees?.changed).toHaveLength(1);
    expect(applyPatch(previous, patch)).toEqual(next);
  });
});
