import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createOutputLog, spawnChild } from "./launch.ts";

describe("spawnChild", () => {
  it("ends once, saying why, when the program cannot start", async () => {
    const child = spawnChild(process.execPath, ["--version"], join(import.meta.dirname, "no-such-folder"));
    const texts: string[] = [];
    const codes: (number | null)[] = [];
    child.onText((text, stream) => texts.push(`${stream}: ${text}`));
    child.onExit((code) => codes.push(code));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(codes).toEqual([null]);
    expect(texts).toEqual([expect.stringMatching(/^stderr: .*ENOENT.*\n$/s)]);
  });

  it("reports what a program printed, then its exit code, once", async () => {
    const child = spawnChild(process.execPath, ["-e", "console.log('hi'); process.exit(3)"], import.meta.dirname);
    const seen: string[] = [];
    child.onText((text, stream) => seen.push(`${stream}: ${text.trim()}`));
    const code = await new Promise((resolve) => child.onExit(resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(seen).toEqual(["stdout: hi"]);
    expect(code).toBe(3);
  });
});

describe("createOutputLog", () => {
  it("keeps a line once it ends, whatever the chunks it arrived in", () => {
    const log = createOutputLog();
    log.append("VITE ready\r\n  Local: http://localhost:");
    expect(log.lines()).toEqual(["VITE ready"]);
    log.append("5185/\n");
    expect(log.lines()).toEqual(["VITE ready", "  Local: http://localhost:5185/"]);
  });

  it("removes terminal colors and ends a line at a lone carriage return", () => {
    const log = createOutputLog();
    log.append("\u001b[32m➜\u001b[39m  Local\rbuilding 50%\n");
    expect(log.lines()).toEqual(["➜  Local", "building 50%"]);
  });

  it("keeps only the last lines", () => {
    const log = createOutputLog(2);
    log.append("one\ntwo\nthree\n");
    expect(log.lines()).toEqual(["two", "three"]);
  });

  it("keeps a last line that never ended once the process does", () => {
    const log = createOutputLog();
    log.append("Error: port taken");
    expect(log.lines()).toEqual([]);
    log.end();
    expect(log.lines()).toEqual(["Error: port taken"]);
  });

  it("tells listeners about new lines until they stop listening", () => {
    const log = createOutputLog();
    const batches: string[][] = [];
    const stop = log.subscribe((lines) => batches.push(lines));
    log.append("a\nb\n");
    stop();
    log.append("c\n");
    expect(batches).toEqual([["a", "b"]]);
  });
});
