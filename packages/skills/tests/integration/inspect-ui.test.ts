import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const scriptPath = fileURLToPath(new URL("../../skills/design/scripts/inspect-ui.mjs", import.meta.url));

const withSandbox = (run: (tempDir: string, mockBrowserPath: string, sampleHtmlPath: string) => void) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui-inspect-test-"));
  try {
    const sampleDir = path.join(tempDir, "my site");
    fs.mkdirSync(sampleDir, { recursive: true });
    const sampleHtml = path.join(sampleDir, "index.html");
    fs.writeFileSync(sampleHtml, "<!doctype html><html><body><h1>Hello</h1></body></html>", "utf8");

    const mockBrowser = path.join(tempDir, "mock-browser.mjs");
    fs.writeFileSync(
      mockBrowser,
      `import { writeFile } from "node:fs/promises";
export const chromium = {
  async launch() {
    if (process.env.MOCK_FAILURE === "launch") {
      throw new Error("Mock launch failed");
    }
    let shotCount = 0;
    let theme = "light";
    let contrast = "no-preference";
    let viewport = { width: 1280, height: 800 };
    return {
      async newContext() {
        return {
          async newPage() {
            return {
              setDefaultTimeout() {},
              on() {},
              off() {},
              async setViewportSize(vp) { viewport = vp; },
              async emulateMedia(media) {
                theme = media.colorScheme ?? "light";
                contrast = media.contrast ?? "no-preference";
              },
              async goto(url) {
                if (!url.startsWith("file://") && !url.startsWith("http")) {
                  throw new Error("Invalid URL: " + url);
                }
              },
              async waitForTimeout() {},
              async evaluate(fn, arg) {
                if (typeof arg === "object" && arg !== null && "theme" in arg) {
                  if (process.env.MOCK_FAILURE === "audit" && shotCount === 1) {
                    throw new Error("Mock audit failed");
                  }
                  const hasIssues = process.env.MOCK_ISSUES === "1";
                  const sameLum = process.env.MOCK_SAME_LUMINANCE === "1";
                  return {
                    theme: arg.theme,
                    contrast: arg.contrast,
                    loadedFonts: ["Public Sans"],
                    unloadedDeclaredFonts: hasIssues ? ["Missing Display"] : [],
                    overflowPx: hasIssues ? 24 : 0,
                    overflowingElements: hasIssues ? [{ selector: ".hero", right: 400, viewportWidth: 375 }] : [],
                    smallText: [],
                    contrastFailures: hasIssues ? [{ selector: ".muted", ratio: 2.1, minimum: 4.5, fontSize: 14, sample: "Low" }] : [],
                    unmeasuredContrast: [],
                    smallTargets: hasIssues ? [{ selector: "button.tiny", width: 18, height: 18, severity: "error" }] : [],
                    missingNames: [],
                    borderContrastFailures: [],
                    brokenImages: [],
                    clippedText: [],
                    rootBgLuminance: sameLum ? 0.95 : arg.theme === "dark" ? 0.02 : 0.98,
                    rootTextLuminance: sameLum ? 0.05 : arg.theme === "dark" ? 0.85 : 0.04,
                  };
                }
                if (fn.toString().includes("activeElement")) {
                  return null;
                }
                return undefined;
              },
              keyboard: { async press() {} },
              async screenshot({ path: outPath }) {
                shotCount += 1;
                await writeFile(outPath, "PNG:" + theme + ":" + contrast + ":" + viewport.width + "x" + viewport.height);
              },
            };
          },
        };
      },
      async newPage() {
        return {
          async setContent() {},
          async screenshot({ path: outPath }) {
            await writeFile(outPath, "SHEET");
          },
        };
      },
      async close() {
        if (process.env.CLOSE_LOG) {
          await writeFile(process.env.CLOSE_LOG, "closed");
        }
      },
    };
  },
};
`,
      "utf8",
    );

    run(tempDir, mockBrowser, sampleHtml);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
};

describe("inspect-ui script", () => {
  it.each([
    ["missing target", [], /Usage: node inspect-ui\.mjs/],
    ["unsupported URL scheme", ["ftp://example.com/page.html"], /Unsupported URL scheme/],
    ["malformed viewport", ["http://localhost:3000", "--viewports", "1280"], /Invalid viewport/],
    ["too small viewport", ["http://localhost:3000", "--viewports", "100x800"], /viewport width must be an integer/],
    ["unknown theme", ["http://localhost:3000", "--themes", "sepia"], /Unsupported theme/],
    ["non-numeric timeout", ["http://localhost:3000", "--timeout", "10s"], /--timeout must be an integer/],
    ["negative wait-ms", ["http://localhost:3000", "--wait-ms=-1"], /--wait-ms must be an integer/],
  ])("should reject %s", (_, args, expectedMessage) => {
    expect(() => execFileSync(process.execPath, [scriptPath, ...args], { stdio: "pipe" })).toThrow(expectedMessage);
  });

  it("should reject a missing file or directory target", () => {
    withSandbox((tempDir) => {
      const missing = path.join(tempDir, "does-not-exist.html");
      expect(() => execFileSync(process.execPath, [scriptPath, missing], { stdio: "pipe" })).toThrow("not found");
      expect(() => execFileSync(process.execPath, [scriptPath, tempDir], { stdio: "pipe" })).toThrow("not a file");
    });
  });

  it("should resolve local paths with spaces, write report.json, PNGs, and contact-sheet.png", () => {
    withSandbox((tempDir, mockBrowser, sampleHtml) => {
      const outDir = path.join(tempDir, "out");
      const stdout = execFileSync(
        process.execPath,
        [
          scriptPath,
          sampleHtml,
          "--out",
          outDir,
          "--viewports",
          "375x812,1280x800",
          "--themes",
          "light,dark",
          "--browser-module",
          mockBrowser,
        ],
        { encoding: "utf8", stdio: "pipe" },
      );

      expect(stdout).toContain("Summary: 7 captures, 0 errors, 0 warnings");
      expect(fs.existsSync(path.join(outDir, "contact-sheet.png"))).toBe(true);

      const report = JSON.parse(fs.readFileSync(path.join(outDir, "report.json"), "utf8")) as {
        target: string;
        contactSheet: string | null;
        summary: { captures: number; errors: number; warnings: number };
        captures: Array<{ id: string; screenshot: string }>;
      };
      expect(report.target).toMatch(/^file:\/\//);
      expect(report.contactSheet).toBe("contact-sheet.png");
      expect(report.summary).toEqual({ captures: 7, errors: 0, warnings: 0 });
      for (const capture of report.captures) {
        expect(fs.existsSync(path.join(outDir, capture.screenshot))).toBe(true);
      }
    });
  });

  it("should honor --no-contrast, --no-sheet, and --fail-on-issues", () => {
    withSandbox((tempDir, mockBrowser, sampleHtml) => {
      const outDir = path.join(tempDir, "out-fail");
      let exitCode = 0;
      try {
        execFileSync(
          process.execPath,
          [
            scriptPath,
            sampleHtml,
            "--out",
            outDir,
            "--viewports",
            "400x700",
            "--themes",
            "dark",
            "--no-contrast",
            "--no-sheet",
            "--fail-on-issues",
            "--browser-module",
            mockBrowser,
          ],
          {
            encoding: "utf8",
            stdio: "pipe",
            env: { ...process.env, MOCK_ISSUES: "1" },
          },
        );
      } catch (error) {
        const err = error as { status?: number };
        exitCode = err.status ?? 0;
      }

      expect(exitCode).toBe(1);
      expect(fs.existsSync(path.join(outDir, "contact-sheet.png"))).toBe(false);
      const report = JSON.parse(fs.readFileSync(path.join(outDir, "report.json"), "utf8")) as {
        contactSheet: string | null;
        summary: { captures: number; errors: number; warnings: number };
      };
      expect(report.contactSheet).toBeNull();
      // dark-400x700 + dark-reflow-320x640 = 2 captures; 3 errors and 1 warning each.
      expect(report.summary).toEqual({ captures: 2, errors: 6, warnings: 2 });
    });
  });

  it.each(["launch", "audit"])("should close browser and clean up temp dir on %s failure", (failure) => {
    withSandbox((tempDir, mockBrowser, sampleHtml) => {
      const closeLog = path.join(tempDir, "close.log");
      const isolatedTmp = path.join(tempDir, "sys-tmp");
      fs.mkdirSync(isolatedTmp, { recursive: true });

      expect(() =>
        execFileSync(process.execPath, [scriptPath, sampleHtml, "--browser-module", mockBrowser], {
          stdio: "pipe",
          env: {
            ...process.env,
            MOCK_FAILURE: failure,
            CLOSE_LOG: closeLog,
            TMPDIR: isolatedTmp,
            TEMP: isolatedTmp,
            TMP: isolatedTmp,
          },
        }),
      ).toThrow(failure === "launch" ? /Mock launch failed/ : /Mock audit failed/);

      expect(fs.readdirSync(isolatedTmp)).toEqual([]);
      expect(fs.existsSync(closeLog)).toBe(failure === "audit");
    });
  });

  it("should warn when dark mode renders identical root luminance to light mode", () => {
    withSandbox((tempDir, mockBrowser, sampleHtml) => {
      const outDir = path.join(tempDir, "out-same-lum");
      execFileSync(
        process.execPath,
        [
          scriptPath,
          sampleHtml,
          "--out",
          outDir,
          "--viewports",
          "1280x800",
          "--themes",
          "light,dark",
          "--no-contrast",
          "--no-sheet",
          "--browser-module",
          mockBrowser,
        ],
        {
          stdio: "pipe",
          env: { ...process.env, MOCK_SAME_LUMINANCE: "1" },
        },
      );
      const report = JSON.parse(fs.readFileSync(path.join(outDir, "report.json"), "utf8")) as {
        captures: Array<{ id: string; warnings: Array<{ type: string; detail: string }> }>;
      };
      const darkDesktop = report.captures.find((c) => c.id === "dark-1280x800");
      expect(darkDesktop?.warnings).toEqual(
        expect.arrayContaining([expect.objectContaining({ type: "theme-unchanged" })]),
      );
    });
  });
});
