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
  screenshot: string;
  errors: Issue[];
  warnings: Issue[];
  // Read from the PNG header, since the report does not record the captured page height.
  height?: number;
}

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "inspect-ui launches Chromium itself");
});

// Runs the real script on one page at 1280x800 in light and dark, plus its 320x640 reflow capture.
const inspect = async (body: string, head = "", extraArgs: string[] = []): Promise<Capture[]> => {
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
      [
        scriptPath,
        page,
        "--out",
        out,
        "--viewports",
        "1280x800",
        "--no-contrast",
        "--no-sheet",
        "--wait-ms",
        "0",
        ...extraArgs,
      ],
      { cwd: packageDir, timeout: 15_000 },
    );
    const report = JSON.parse(await fs.readFile(path.join(out, "report.json"), "utf8")) as { captures: Capture[] };
    for (const capture of report.captures) {
      // oxlint-disable-next-line no-await-in-loop -- a handful of small reads.
      capture.height = (await fs.readFile(path.join(out, capture.screenshot))).readUInt32BE(20);
    }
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
    const lightFocus = issuesOf(
      captures.filter((c) => c.id === "light-1280x800"),
      "errors",
      "focus",
    );
    expect(lightFocus).toEqual([expect.stringContaining("#q")]);
  });

  test("does not take a resting shadow or a transparent outline for a focus ring", async () => {
    const captures = await inspect(
      `<a id="card" href="#x" style="display:inline-block;padding:12px;box-shadow:0 1px 3px #0003">Card</a><a id="ghost" href="#y" style="display:inline-block;padding:12px">Ghost</a>`,
      `<style>#card:focus{outline:none}#ghost:focus{outline:2px solid transparent}</style>`,
    );
    const lightFocus = issuesOf(
      captures.filter((c) => c.id === "light-1280x800"),
      "errors",
      "focus",
    );
    expect(lightFocus.sort()).toEqual([expect.stringContaining("#card"), expect.stringContaining("#ghost")]);
  });

  test("accepts a focus ring drawn as a box shadow and probes dark mode independently", async () => {
    const captures = await inspect(
      `<button id="b" style="width:60px;height:40px;background:#fff;color:#111">Go</button>`,
      `<style>body{background:#fff}#b:focus{outline:none}#b:focus-visible{box-shadow:0 0 0 3px #1d4ed8}@media(prefers-color-scheme:dark){body{background:#111}#b{background:#1c1c1e;color:#eee}#b:focus-visible{box-shadow:none;outline:2px solid #18181b}}</style>`,
    );
    expect(
      issuesOf(
        captures.filter((c) => c.id === "light-1280x800"),
        "errors",
        "focus",
      ),
    ).toEqual([]);
    expect(
      issuesOf(
        captures.filter((c) => c.id === "dark-1280x800"),
        "errors",
        "focus",
      ),
    ).toEqual([expect.stringContaining("#b")]);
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

test.describe("inspect-ui hardened checks", () => {
  test("loads offscreen lazy images and reports only the broken one", async () => {
    const captures = await inspect(
      `<div style="height:10000px"></div>
      <img loading="lazy" id="valid" alt="Valid" width="40" height="40" src="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='40'%20height='40'/%3E">
      <img loading="lazy" id="missing" alt="Missing" width="40" height="40" src="does-not-exist.png">`,
    );
    for (const capture of captures) {
      expect(issuesOf([capture], "errors", "broken-image")).toEqual([expect.stringContaining("#missing")]);
    }
  });

  test("scrolls a full-page capture so content revealed on scroll is inspected", async () => {
    // A late section fills in only once it intersects the viewport, as scroll-reveal effects do.
    const captures = await inspect(
      `<div style="height:3000px"></div>
      <section id="late" style="opacity:0;transition:opacity 400ms"></section>
      <script>
        const late = document.getElementById("late");
        new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) {
            late.innerHTML = '<img id="revealed" alt="Revealed" width="40" height="40" src="does-not-exist.png">';
            late.style.opacity = "1";
          }
        }).observe(late);
      </script>`,
      `<style>body{background:#fff}</style>`,
      ["--full-page"],
    );
    for (const capture of captures) {
      expect(issuesOf([capture], "errors", "broken-image")).toEqual([expect.stringContaining("#revealed")]);
    }
  });

  test("scrolls a full-page capture after the wait, so sections a page adds late are revealed too", async () => {
    // An app shell renders its sections after load; the pass must not finish on the empty shell.
    const captures = await inspect(
      `<main id="app"></main>
      <script>
        setTimeout(() => {
          document.getElementById("app").innerHTML = '<div style="height:3000px"></div><section id="late"></section>';
          const late = document.getElementById("late");
          new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) {
              late.innerHTML = '<img id="revealed" alt="Revealed" width="40" height="40" src="does-not-exist.png">';
            }
          }).observe(late);
        }, 300);
      </script>`,
      `<style>body{background:#fff}</style>`,
      ["--full-page", "--wait-ms", "600"],
    );
    for (const capture of captures) {
      expect(issuesOf([capture], "errors", "broken-image")).toEqual([expect.stringContaining("#revealed")]);
    }
  });

  test("scrolls a page that sets smooth scrolling all the way down instead of mid-animation", async () => {
    // With scroll-behavior: smooth, a plain scrollTo animates, and the pass moves on before arriving.
    const captures = await inspect(
      `<div style="height:3000px"></div>
      <section id="late"></section>
      <script>
        const late = document.getElementById("late");
        new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) {
            late.innerHTML = '<img id="revealed" alt="Revealed" width="40" height="40" src="does-not-exist.png">';
          }
        }).observe(late);
      </script>`,
      `<style>html{scroll-behavior:smooth}body{background:#fff}</style>`,
      ["--full-page"],
    );
    for (const capture of captures) {
      expect(issuesOf([capture], "errors", "broken-image")).toEqual([expect.stringContaining("#revealed")]);
    }
  });

  test("reveals a section that a whole-viewport step would skip past", async () => {
    // A negative bottom rootMargin shrinks the observed area, so a section just below the first
    // viewport is never inside it when the pass jumps one full viewport at a time.
    const captures = await inspect(
      `<div style="height:750px"></div>
      <section id="late" style="height:40px"></section>
      <div style="height:3000px"></div>
      <script>
        const late = document.getElementById("late");
        new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) {
            late.innerHTML = '<img id="revealed" alt="Revealed" width="40" height="40" src="does-not-exist.png">';
          }
        }, { rootMargin: "0px 0px -100px 0px" }).observe(late);
      </script>`,
      `<style>body{background:#fff;margin:0}</style>`,
      ["--full-page"],
    );
    for (const capture of captures) {
      expect(issuesOf([capture], "errors", "broken-image")).toEqual([expect.stringContaining("#revealed")]);
    }
  });

  test("stops a full-page pass at the page's starting height so an endless feed cannot grow it", async () => {
    // Each time the sentinel at the bottom comes into view, the feed appends another screen of items.
    const captures = await inspect(
      `<main id="feed"><div style="height:2000px"></div></main><div id="sentinel" style="height:1px"></div>
      <script>
        const feed = document.getElementById("feed");
        new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) {
            const more = document.createElement("div");
            more.style.height = "2000px";
            feed.append(more);
          }
        }).observe(document.getElementById("sentinel"));
      </script>`,
      `<style>body{background:#fff;margin:0}</style>`,
      ["--full-page"],
    );
    for (const capture of captures) {
      expect(capture.height).toBeLessThan(10_000);
    }
  });

  test("flags unverified font declarations and unchanged dark themes", async () => {
    const captures = await inspect(
      `<p style="color:#111">Static light page</p><p style="font-family:system-ui">System text</p>`,
      `<style>body{font-family:"Inter",sans-serif;background:#fff}</style>`,
    );
    expect(issuesOf(captures, "warnings", "font-not-loaded")).toEqual(
      expect.arrayContaining([expect.stringMatching(/Inter.*web fonts.*system font/)]),
    );
    expect(issuesOf(captures, "warnings", "font-not-loaded")).not.toEqual(
      expect.arrayContaining([expect.stringContaining("system-ui")]),
    );
    expect(issuesOf(captures, "warnings", "theme-unchanged")).toEqual([
      expect.stringContaining("dark capture rendered the same root background and text luminance as light"),
    ]);
  });

  test("checks non-text input border contrast against surrounding surface", async () => {
    const captures = await inspect(
      `<input id="faint" aria-label="Faint" style="background:#fff;border:1px solid #e5e5e5;height:36px"><input id="clear" aria-label="Clear" style="background:#fff;border:1px solid #767676;height:36px">`,
      `<style>body{background:#fff}</style>`,
    );
    const borderErrors = issuesOf(captures, "errors", "border-contrast");
    expect(borderErrors).toEqual(expect.arrayContaining([expect.stringContaining("#faint")]));
    expect(borderErrors).not.toEqual(expect.arrayContaining([expect.stringContaining("#clear")]));
  });

  test("inspects custom ARIA controls, broken images, and clipped overflow text", async () => {
    const captures = await inspect(
      `<div style="display:flex"><div id="t1" role="tab" style="width:16px;height:16px"></div><div id="t2" role="switch" aria-labelledby="missing-id" style="width:16px;height:16px"></div></div><img id="broken" src="does-not-exist.png" alt="Missing"><p id="clip" style="height:18px;overflow:hidden;line-height:20px">Line one<br>Line two<br>Line three</p>`,
    );
    expect(issuesOf(captures, "errors", "missing-name")).toEqual(
      expect.arrayContaining([expect.stringContaining("#t1"), expect.stringContaining("#t2")]),
    );
    expect(issuesOf(captures, "errors", "target-size")).toEqual(
      expect.arrayContaining([expect.stringContaining("#t1"), expect.stringContaining("#t2")]),
    );
    expect(issuesOf(captures, "errors", "broken-image")).toEqual(
      expect.arrayContaining([expect.stringContaining("#broken")]),
    );
    expect(issuesOf(captures, "warnings", "clipped-text")).toEqual(
      expect.arrayContaining([expect.stringContaining("#clip")]),
    );
  });

  test("handles @layer .dark transitions, aria-labelledby img alt, shadow borders, hidden broken images, inset focus, and mixed outline+shadow", async () => {
    const captures = await inspect(
      `<button id="b-img" aria-labelledby="lbl-img" style="width:40px;height:40px"></button><span id="lbl-img"><img src="data:image/svg+xml,%3Csvg%20xmlns%3D'http://www.w3.org/2000/svg'%20width%3D'16'%20height%3D'16'/%3E" alt="Search"></span><input id="shadow-in" aria-label="Shadow input" style="background:#fff;border:0;box-shadow:0 0 0 1px #767676;height:36px"><div style="display:none"><img id="hidden-broken" src="does-not-exist.png" alt="Hidden"></div><div style="overflow:hidden"><button id="inset-focus" style="width:50px;height:40px">Inset</button></div><button id="mixed-focus" style="width:50px;height:40px">Mixed</button>`,
      `<style>@layer base{body{background:#fff;color:#111;transition:background-color 300ms,color 300ms}}@layer theme{.dark{color-scheme:dark}.dark body{background:#111;color:#eee}.dark #inset-focus{background:#18181b;color:#eee}.dark #inset-focus:focus-visible{box-shadow:inset 0 0 0 3px #93c5fd}.dark #mixed-focus:focus-visible{outline:2px solid #333;box-shadow:0 0 0 4px #93c5fd}}#inset-focus{background:#fff}#inset-focus:focus{outline:none}#inset-focus:focus-visible{box-shadow:inset 0 0 0 3px #1d4ed8}#mixed-focus:focus-visible{outline:2px solid #eeeeee;box-shadow:0 0 0 4px #1d4ed8}</style>`,
    );
    expect(issuesOf(captures, "errors", "missing-name")).toEqual([]);
    expect(issuesOf(captures, "errors", "border-contrast")).toEqual([]);
    expect(issuesOf(captures, "errors", "broken-image")).toEqual([]);
    expect(issuesOf(captures, "errors", "focus")).toEqual([]);
    expect(issuesOf(captures, "warnings", "theme-unchanged")).toEqual([]);
  });
});
