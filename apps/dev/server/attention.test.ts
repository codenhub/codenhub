import { describe, expect, it } from "vitest";

import { findAttention } from "./attention.ts";
import { packageInfo, worktree } from "./fixtures.ts";

const unreleased = packageInfo({ release: { commitsSince: 3, isVersionRaised: false, tag: "@codenhub/error@0.4.0" } });

describe("findAttention", () => {
  it("finds nothing in a clean workspace", () => {
    expect(findAttention([worktree({ packages: [packageInfo()] })])).toEqual([]);
  });

  it("reports unreleased changes on the main checkout only", () => {
    const items = findAttention([
      worktree({ packages: [unreleased] }),
      worktree({ branch: "feat/x", isMain: false, packages: [unreleased], path: "/wt" }),
    ]);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ severity: "warning", worktree: "/repo" });
    expect(items[0]?.detail).toContain("3 commit(s) since 0.4.0, version not raised");
  });

  it("leaves out a package whose version was already raised", () => {
    const raised = packageInfo({ release: { commitsSince: 3, isVersionRaised: true, tag: "@codenhub/error@0.4.0" } });

    expect(findAttention([worktree({ packages: [raised] })])).toEqual([]);
  });

  it("puts errors before warnings, whatever their worktree", () => {
    const items = findAttention([
      worktree({ packages: [unreleased] }),
      worktree({ isMain: false, packages: null, packagesError: "no hub", path: "/wt" }),
      worktree({ isMain: false, packages: [packageInfo({ errors: ["size: unreadable"] })], path: "/wt2" }),
    ]);

    expect(items.map(({ severity, worktree: path }) => `${severity} ${path}`)).toEqual([
      "error /wt",
      "error /wt2",
      "warning /repo",
    ]);
  });

  it("leaves out a worktree whose packages cannot be read as it stands", () => {
    const old = worktree({ isMain: false, packages: null, packagesUnavailable: "predates hub info", path: "/wt" });

    expect(findAttention([old])).toEqual([]);
  });

  it("warns about translations behind their English", () => {
    const behind = packageInfo({ translations: { count: 2, stale: ["README.es.md"], unsourced: [] } });

    expect(findAttention([worktree({ isMain: false, packages: [behind] })])).toEqual([
      expect.objectContaining({ detail: expect.stringContaining("1 of 2 translation(s)"), severity: "warning" }),
    ]);
  });
});
