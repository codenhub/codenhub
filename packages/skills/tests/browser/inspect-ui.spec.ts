import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "@playwright/test";

const run = promisify(execFile);
const scriptPath = fileURLToPath(new URL("../../skills/design/scripts/inspect-ui.mjs", import.meta.url));
const packageDir = fileURLToPath(new URL("../..", import.meta.url));

interface Issue {
  type: string;
  detail: string;
}
interface Capture {
  id: string;
  errors: Issue[];
  warnings: Issue[];
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "inspect-ui launches Chromium itself");
});

// Runs the real script on one page at 1280x800 in light and dark, plus its 320x640 reflow capture.
const inspect = async (body: string, head = ""): Promise<Capture[]> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "inspect-ui-browser-"));
  try {
    const page = path.join(dir, "index.html");
    await fs.writeFile(
      page,
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}</head><body>${body}</body></html>`,
    );
    const out = path.join(dir, "out");
    await run(
      process.execPath,
      [scriptPath, page, "--out", out, "--viewports", "1280x800", "--no-contrast", "--no-sheet", "--wait-ms", "0"],
      { cwd: packageDir },
    );
    const report = JSON.parse(await fs.readFile(path.join(out, "report.json"), "utf8")) as { captures: Capture[] };
    return report.captures;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};

const issuesOf = (captures: Capture[], kind: "errors" | "warnings", type: string) =>
  captures.flatMap((capture) => capture[kind].filter((issue) => issue.type === type).map((issue) => issue.detail));

test.describe("inspect-ui contrast", () => {
  test("measures a page without a dark mode against the white canvas it still paints in dark", async () => {
    const captures = await inspect(`<h1>Light only</h1><p style="color:#222">Dark text on white.</p>`);
    expect(issuesOf(captures, "errors", "contrast")).toEqual([]);
  });

  test("measures a page that opts into dark mode against the dark canvas", async () => {
    const declared = await inspect(
      `<p style="color:#222">Dark text on a dark canvas.</p>`,
      `<style>:root{color-scheme:light dark}</style>`,
    );
    expect(issuesOf(declared, "errors", "contrast")).toEqual([expect.stringContaining("p ratio")]);

    const meta = await inspect(
      `<p style="color:#222">Dark text on a dark canvas.</p>`,
      `<meta name="color-scheme" content="light dark">`,
    );
    expect(issuesOf(meta, "errors", "contrast")).toEqual([expect.stringContaining("p ratio")]);
  });

  test("reports text over a background image as unmeasured instead of failing it", async () => {
    const captures = await inspect(
      `<section style="background:linear-gradient(#111,#222);color:#fff;padding:40px"><h1>Ship faster</h1></section>`,
    );
    expect(issuesOf(captures, "errors", "contrast")).toEqual([]);
    expect(issuesOf(captures, "warnings", "contrast-unmeasured")).not.toEqual([]);
  });

  test("still measures text whose own opaque background covers a background image", async () => {
    const captures = await inspect(
      `<section style="background:linear-gradient(#111,#222);padding:40px"><p style="background:#fff;color:#ccc">Pale on white.</p></section>`,
    );
    expect(issuesOf(captures, "errors", "contrast")).toEqual(
      expect.arrayContaining([expect.stringContaining("p ratio")]),
    );
  });
});

test.describe("inspect-ui focus", () => {
  test("keeps probing past controls that share a selector", async () => {
    const captures = await inspect(
      `<button class="tb" style="width:40px;height:40px">B</button><button class="tb" style="width:40px;height:40px">I</button><input id="q" aria-label="Search" style="height:40px">`,
      `<style>#q:focus{outline:none}</style>`,
    );
    expect(issuesOf(captures, "errors", "focus")).toEqual([expect.stringContaining("#q")]);
  });

  test("does not take a resting shadow or a transparent outline for a focus ring", async () => {
    const captures = await inspect(
      `<a id="card" href="#x" style="display:inline-block;padding:12px;box-shadow:0 1px 3px #0003">Card</a><a id="ghost" href="#y" style="display:inline-block;padding:12px">Ghost</a>`,
      `<style>#card:focus{outline:none}#ghost:focus{outline:2px solid transparent}</style>`,
    );
    expect(issuesOf(captures, "errors", "focus").sort()).toEqual([
      expect.stringContaining("#card"),
      expect.stringContaining("#ghost"),
    ]);
  });

  test("accepts a focus ring drawn as a box shadow", async () => {
    const captures = await inspect(
      `<button id="b" style="width:60px;height:40px">Go</button>`,
      `<style>#b:focus{outline:none}#b:focus-visible{box-shadow:0 0 0 3px #1d4ed8}</style>`,
    );
    expect(issuesOf(captures, "errors", "focus")).toEqual([]);
  });
});

test.describe("inspect-ui target size", () => {
  test("passes an undersized target with room around it, and an inline link in running text", async () => {
    const captures = await inspect(`<button>Save</button><div>Read the <a href="#t">terms</a> first.</div>`);
    expect(issuesOf(captures, "errors", "target-size")).toEqual([]);
  });

  test("fails undersized targets packed together", async () => {
    const captures = await inspect(
      `<div style="display:flex"><button id="a" style="width:16px;height:16px;padding:0" aria-label="A"></button><button id="b" style="width:16px;height:16px;padding:0" aria-label="B"></button></div>`,
    );
    expect(issuesOf(captures, "errors", "target-size")).toEqual(
      expect.arrayContaining([expect.stringContaining("#a"), expect.stringContaining("#b")]),
    );
  });
});

test("points a host and port without a scheme to http", async () => {
  await expect(run(process.execPath, [scriptPath, "localhost:5173"], { cwd: packageDir })).rejects.toThrow(
    "http://localhost:5173",
  );
});
