import path from "node:path";

import { describe, expect, it } from "vitest";

import { keptLine } from "./savings.ts";

const project = path.resolve("project");

describe("keptLine", () => {
  it("names the stylesheet from the build's folder, its sizes, and the share trimmed", () => {
    expect(keptLine({ file: path.join(project, "src", "app.css"), before: 200, after: 50 }, project)).toBe(
      "src/app.css: kept 50 of 200 bytes, 75% trimmed",
    );
  });

  it("names the stylesheet with / between its folders, where Windows writes \\", () => {
    expect(keptLine({ file: path.join(project, "src\\app.css"), before: 200, after: 50 }, project)).toBe(
      "src/app.css: kept 50 of 200 bytes, 75% trimmed",
    );
  });

  it("rounds down, so a stylesheet that kept a rule never reads as all trimmed", () => {
    expect(keptLine({ file: path.join(project, "app.css"), before: 1000, after: 1 }, project)).toBe(
      "app.css: kept 1 of 1000 bytes, 99% trimmed",
    );
  });

  it("never reads as a negative share trimmed", () => {
    expect(keptLine({ file: path.join(project, "app.css"), before: 78, after: 113 }, project)).toBe(
      "app.css: kept 113 of 78 bytes, 0% trimmed",
    );
  });

  it("reads an empty stylesheet as nothing trimmed", () => {
    expect(keptLine({ file: path.join(project, "empty.css"), before: 0, after: 0 }, project)).toBe(
      "empty.css: kept 0 of 0 bytes, 0% trimmed",
    );
  });
});
