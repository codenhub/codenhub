import { EventEmitter } from "node:events";
import { constants } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { createOutputLog, spawnChild, stopOnSignals } from "./launch.ts";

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

describe("stopOnSignals", () => {
  function setup(platform: NodeJS.Platform) {
    const host = Object.assign(new EventEmitter(), { exit: vi.fn(), platform });
    let finish = (): void => {};
    const stop = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    stopOnSignals(stop, host);
    return { finish: () => finish(), host, stop };
  }

  it.each([
    ["linux", ["SIGINT", "SIGTERM", "SIGHUP"]],
    ["win32", ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]],
  ] as const)("listens on %s for %j", (platform, signals) => {
    const { host } = setup(platform);
    expect(host.eventNames().sort()).toEqual([...signals].sort());
  });

  it("stops what the app started, then exits with 128 plus the signal's number", async () => {
    const { finish, host, stop } = setup("linux");
    host.emit("SIGTERM", "SIGTERM");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(host.exit).not.toHaveBeenCalled();

    finish();
    await vi.waitFor(() => expect(host.exit).toHaveBeenCalledWith(128 + constants.signals.SIGTERM));
  });

  it("exits at once on a second signal while stopping", () => {
    const { host, stop } = setup("linux");
    host.emit("SIGINT", "SIGINT");
    host.emit("SIGINT", "SIGINT");
    expect(stop).toHaveBeenCalledTimes(1);
    expect(host.exit).toHaveBeenCalledWith(128 + constants.signals.SIGINT);
  });

  it("exits even when stopping fails", async () => {
    const host = Object.assign(new EventEmitter(), { exit: vi.fn(), platform: "linux" as const });
    stopOnSignals(async () => {
      throw new Error("taskkill failed");
    }, host);
    host.emit("SIGHUP", "SIGHUP");
    await vi.waitFor(() => expect(host.exit).toHaveBeenCalledWith(128 + constants.signals.SIGHUP));
  });
});
