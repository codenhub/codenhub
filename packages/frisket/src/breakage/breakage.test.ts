import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { measure, readCases } from "./measure.ts";
import { runFrisket } from "./tools.ts";

describe.each(readCases())("breakage: $name", (item) => {
  it("keeps every rule an element of its pages matches", async () => {
    const result = await measure(item, await runFrisket(item));

    expect(result.needed).toBeGreaterThan(0);
    expect(result.lost).toEqual([]);
  });
});

describe("breakage: the run", () => {
  it("reads only the case's content, not the pages that hold its answers", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "frisket-breakage-"));

    try {
      await mkdir(path.join(dir, "src"));
      await mkdir(path.join(dir, "pages"));
      await writeFile(path.join(dir, "app.css"), ".seen{color:red}.answer{color:blue}");
      await writeFile(path.join(dir, "src", "app.html"), '<p class="seen">Hi</p>');
      await writeFile(path.join(dir, "pages", "open.html"), '<p class="seen answer">Hi</p>');

      const output = await runFrisket({
        name: "probe",
        dir,
        stack: "probe",
        stylesheet: "./app.css",
        content: ["src/**/*"],
        keep: [],
      });

      expect(output).toContain(".seen");
      expect(output).not.toContain(".answer");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
