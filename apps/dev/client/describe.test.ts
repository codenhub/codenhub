import { describe, expect, it } from "vitest";

import { packageInfo } from "../server/fixtures.ts";
import {
  describeAge,
  describeChanges,
  describeDivergence,
  describeDuration,
  describeRegistry,
  describeRelease,
  describeSize,
  describeTranslations,
  describeSizeChange,
  formatBytes,
  shortName,
} from "./describe.ts";

describe("describeDivergence", () => {
  it("says how a worktree stands against main", () => {
    expect(describeDivergence({ ahead: 0, behind: 0 })).toBe("Up to date");
    expect(describeDivergence({ ahead: 1, behind: 0 })).toBe("1 ahead");
    expect(describeDivergence({ ahead: 0, behind: 4 })).toBe("4 behind");
    expect(describeDivergence({ ahead: 2, behind: 5 })).toBe("2 ahead, 5 behind");
    expect(describeDivergence({ ahead: null, behind: null })).toBe("Not compared");
  });
});

describe("describeChanges", () => {
  it("counts uncommitted files", () => {
    expect(describeChanges(0)).toBe("None");
    expect(describeChanges(1)).toBe("1 file");
    expect(describeChanges(3)).toBe("3 files");
  });
});

describe("describeAge", () => {
  const now = new Date("2026-12-09T12:00:00Z");

  it("says how long ago, coarsely", () => {
    expect(describeAge(null, now)).toBe("Not read yet");
    expect(describeAge("2026-12-09T11:59:55Z", now)).toBe("just now");
    expect(describeAge("2026-12-09T11:59:30Z", now)).toBe("30 s ago");
    expect(describeAge("2026-12-09T11:55:00Z", now)).toBe("5 min ago");
    expect(describeAge("2026-12-09T09:00:00Z", now)).toBe("3 h ago");
    expect(describeAge("2026-12-07T13:00:00Z", now)).toBe("47 h ago");
    expect(describeAge("2026-11-20T12:00:00Z", now)).toBe("19 d ago");
  });
});

describe("describeRelease", () => {
  const tag = "@codenhub/error@0.4.0";

  it("says what waits for release, and flags changes the version does not carry", () => {
    expect(describeRelease(packageInfo({ isPrivate: true }))).toEqual({ isPending: false, text: "Not published" });
    expect(describeRelease(packageInfo({ release: null }))).toEqual({ isPending: false, text: "Unknown" });
    expect(describeRelease(packageInfo())).toEqual({ isPending: false, text: "Nothing new" });
    expect(describeRelease(packageInfo({ release: { commitsSince: 2, isVersionRaised: false, tag: null } }))).toEqual({
      isPending: false,
      text: "Never released",
    });
    expect(describeRelease(packageInfo({ release: { commitsSince: 1, isVersionRaised: true, tag } }))).toEqual({
      isPending: false,
      text: "1 commit since 0.4.0, version raised",
    });
    expect(describeRelease(packageInfo({ release: { commitsSince: 12, isVersionRaised: false, tag } }))).toEqual({
      isPending: true,
      text: "12 commits since 0.4.0, version not raised",
    });
  });
});

describe("describeTranslations", () => {
  it("says whether translations are current", () => {
    expect(describeTranslations(packageInfo())).toBe("None");
    expect(describeTranslations(packageInfo({ translations: { count: 14, stale: [], unsourced: [] } }))).toBe("14");
    expect(describeTranslations(packageInfo({ translations: { count: 14, stale: ["a"], unsourced: ["b"] } }))).toBe(
      "2 of 14 behind",
    );
  });
});

describe("describeSize", () => {
  it("sums the gzipped size of every entry point", () => {
    expect(describeSize(packageInfo())).toBeNull();
    const entrypoints = { ".": { gzip: 1500, minified: 4000 }, "./x": { gzip: 548, minified: 900 } };
    expect(describeSize(packageInfo({ size: { bundler: "rolldown", entrypoints } }))).toBe("2.0 kB");
  });

  it("formats bytes in the largest unit under 1024", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(8_777_638)).toBe("8.4 MB");
  });
});

describe("describeDuration", () => {
  it("reads in the largest unit that keeps it short", () => {
    expect(describeDuration(850)).toBe("850 ms");
    expect(describeDuration(2_140)).toBe("2.1 s");
    expect(describeDuration(185_000)).toBe("3 min 5 s");
  });
});

describe("describeRegistry", () => {
  const versions = { "@codenhub/error": "0.4.0", "@codenhub/new": null };

  it("names the version npm serves, or says it is unpublished or unknown", () => {
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/error" }, versions)).toBe("0.4.0");
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/new" }, versions)).toBe("Not published");
    expect(describeRegistry({ isPrivate: false, package: "@codenhub/kbd" }, versions)).toBe("Unknown");
  });

  it("says nothing for a private package", () => {
    expect(describeRegistry({ isPrivate: true, package: "@codenhub/tools" }, versions)).toBeNull();
  });
});

describe("describeSizeChange", () => {
  it("says how much a size grew or shrank since the release, and by what share", () => {
    expect(describeSizeChange(1100, 1000)).toBe("+100 B (+10.0%)");
    expect(describeSizeChange(900, 1000)).toBe("−100 B (−10.0%)");
    expect(describeSizeChange(14_923, 14_929)).toBe("−6 B");
    expect(describeSizeChange(1000, 1000)).toBe("No change");
  });

  it("says when either side has no size", () => {
    expect(describeSizeChange(null, 1000)).toBe("Not measured now");
    expect(describeSizeChange(1000, null)).toBe("Not recorded at release");
    expect(describeSizeChange(null, null)).toBe("");
  });
});

describe("shortName", () => {
  it("drops the scope, and leaves an unscoped name alone", () => {
    expect([shortName("@codenhub/styles"), shortName("frisket")]).toEqual(["styles", "frisket"]);
  });
});
