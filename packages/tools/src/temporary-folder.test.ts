import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { setup } from "./temporary-folder.test-support.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the temporary folder of a test run", () => {
  it("is set up for this run, so what a test leaves behind goes with it", () => {
    expect(basename(tmpdir())).toMatch(/^hub-tests-/);
  });

  it("moves the temporary folder into one of its own and removes that with its contents", () => {
    const outer = tmpdir();
    for (const variable of ["TMPDIR", "TEMP", "TMP"]) {
      vi.stubEnv(variable, outer);
    }

    const remove = setup();
    const folder = tmpdir();
    const leftover = mkdtempSync(join(tmpdir(), "leftover-"));

    expect(dirname(folder)).toBe(outer);
    expect(dirname(leftover)).toBe(folder);
    remove();
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(outer)).toBe(true);
  });
});
