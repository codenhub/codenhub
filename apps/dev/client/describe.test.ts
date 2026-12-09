import { describe, expect, it } from "vitest";

import { packageInfo } from "../server/fixtures.ts";
import {
  describeAge,
  describeChanges,
  describeDivergence,
  describeRelease,
  describeSize,
  describeTranslations,
} from "./describe.ts";

describe("describeDivergence", () => {
  it("says how a worktree stands against main", () => {
    expect(describeDivergence({ ahead: 0, behind: 0 })).toBe("same as main");
    expect(describeDivergence({ ahead: 1, behind: 0 })).toBe("1 commit ahead of main");
    expect(describeDivergence({ ahead: 2, behind: 5 })).toBe("2 commits ahead, 5 behind of main");
    expect(describeDivergence({ ahead: null, behind: null })).toBe("not compared with main");
  });
});

describe("describeChanges", () => {
  it("counts uncommitted files", () => {
    expect(describeChanges(0)).toBe("nothing uncommitted");
    expect(describeChanges(1)).toBe("1 uncommitted file");
    expect(describeChanges(3)).toBe("3 uncommitted files");
  });
});

describe("describeAge", () => {
  const now = new Date("2026-12-09T12:00:00Z");

  it("says how long ago, coarsely", () => {
    expect(describeAge(null, now)).toBe("not read yet");
    expect(describeAge("2026-12-09T11:59:55Z", now)).toBe("just now");
    expect(describeAge("2026-12-09T11:59:30Z", now)).toBe("30 s ago");
    expect(describeAge("2026-12-09T11:55:00Z", now)).toBe("5 min ago");
    expect(describeAge("2026-12-09T09:00:00Z", now)).toBe("3 h ago");
  });
});

describe("describeRelease", () => {
  it("says what waits for release", () => {
    expect(describeRelease(packageInfo({ isPrivate: true }))).toBe("not published");
    expect(describeRelease(packageInfo({ release: null }))).toBe("unknown");
    expect(describeRelease(packageInfo())).toBe("nothing since @codenhub/error@0.4.0");
    expect(
      describeRelease(
        packageInfo({ release: { commitsSince: 1, isVersionRaised: true, tag: "@codenhub/error@0.4.0" } }),
      ),
    ).toBe("1 commit since @codenhub/error@0.4.0, version raised");
    expect(describeRelease(packageInfo({ release: { commitsSince: 2, isVersionRaised: false, tag: null } }))).toBe(
      "never released",
    );
  });
});

describe("describeTranslations", () => {
  it("says whether translations are current", () => {
    expect(describeTranslations(packageInfo())).toBe("none");
    expect(describeTranslations(packageInfo({ translations: { count: 2, stale: [], unsourced: [] } }))).toBe(
      "2, current",
    );
    expect(describeTranslations(packageInfo({ translations: { count: 2, stale: ["a"], unsourced: ["b"] } }))).toBe(
      "2: 1 out of date, 1 without a source",
    );
  });
});

describe("describeSize", () => {
  it("sums the gzipped size of every entry point", () => {
    expect(describeSize(packageInfo())).toBe("not measured");
    const size = {
      bundler: "rolldown",
      entrypoints: { ".": { gzip: 1500, minified: 4000 }, "./x": { gzip: 548, minified: 900 } },
    };
    expect(describeSize(packageInfo({ size }))).toBe("2.0 kB gzipped");
  });
});
