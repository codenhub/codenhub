import { describe, expect, it } from "vitest";

import { parseRoute, routeHref, type View } from "./route.ts";

describe("parseRoute", () => {
  it("opens the overview of the main checkout by default", () => {
    expect(parseRoute("")).toEqual({ view: { name: "overview" }, worktree: null });
    expect(parseRoute("#/")).toEqual({ view: { name: "overview" }, worktree: null });
  });

  it("reads the view and the worktree", () => {
    expect(parseRoute("#/packages/%40codenhub%2Fstyles?wt=C%3A%2Frepo%2Fwt")).toEqual({
      view: { name: "package", package: "@codenhub/styles" },
      worktree: "C:/repo/wt",
    });
    expect(parseRoute("#/github?wt=")).toEqual({ view: { name: "github" }, worktree: null });
    expect(parseRoute("#/servers")).toEqual({ view: { name: "servers" }, worktree: null });
  });

  it("falls back to the overview for an address it does not know, such as the old worktree page", () => {
    expect(parseRoute("#/worktree/C%3A%2Frepo").view).toEqual({ name: "overview" });
    expect(parseRoute("#/packages/%E0%A4%A").view).toEqual({ name: "packages" });
  });
});

describe("routeHref", () => {
  it("round-trips every view, with and without a worktree", () => {
    const views: View[] = [
      { name: "overview" },
      { name: "packages" },
      { name: "package", package: "@codenhub/vite-plugin-add-loader" },
      { name: "github" },
      { name: "servers" },
      { name: "output", id: "12" },
      { name: "runs" },
      { name: "run", id: "3" },
    ];
    for (const view of views) {
      for (const worktree of [null, "C:/Users/me/repo & co/wt?x=1"]) {
        expect(parseRoute(routeHref(view, worktree))).toEqual({ view, worktree });
      }
    }
  });

  it("leaves the worktree out for the main checkout", () => {
    expect(routeHref({ name: "packages" }, null)).toBe("#/packages");
  });
});
