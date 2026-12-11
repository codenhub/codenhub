import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseLsof,
  parseNetstat,
  parsePs,
  parseSs,
  parseWindowsProcesses,
  psEnvironment,
  readSystem,
} from "./processes.ts";

describe("parseNetstat", () => {
  it("reads listening TCP sockets on IPv4 and IPv6, in any language, and skips the rest", () => {
    const output = [
      "Active Connections",
      "",
      "  Proto  Local Address          Foreign Address        State           PID",
      "  TCP    127.0.0.1:5185         0.0.0.0:0              LISTENING       4120",
      "  TCP    [::1]:5186             [::]:0                 LISTENING       4121",
      "  TCP    127.0.0.1:5185         127.0.0.1:50000        ESTABLISHED     4120",
      "  TCP    127.0.0.1:5187         0.0.0.0:0              ABHÖREN         4122",
      "  UDP    0.0.0.0:5353           *:*                                    4123",
    ].join("\r\n");
    expect(parseNetstat(output)).toEqual([
      { pid: 4120, port: 5185 },
      { pid: 4121, port: 5186 },
      { pid: 4122, port: 5187 },
    ]);
  });
});

describe("parseSs", () => {
  it("reads every process sharing a socket", () => {
    const output = [
      'LISTEN 0 511 127.0.0.1:5185 0.0.0.0:* users:(("node",pid=301,fd=20))',
      'LISTEN 0 511 [::]:4321 [::]:* users:(("node",pid=302,fd=21),("node",pid=303,fd=21))',
    ].join("\n");
    expect(parseSs(output)).toEqual([
      { pid: 301, port: 5185 },
      { pid: 302, port: 4321 },
      { pid: 303, port: 4321 },
    ]);
  });
});

describe("parseLsof", () => {
  it("pairs each address with the process line before it", () => {
    expect(parseLsof("p301\nn127.0.0.1:5185\nn[::1]:5185\np302\nn*:4321\n")).toEqual([
      { pid: 301, port: 5185 },
      { pid: 301, port: 5185 },
      { pid: 302, port: 4321 },
    ]);
  });
});

describe("parsePs", () => {
  it("keeps the whole command line, spaces included, and reads when each process started", () => {
    const output = [
      "  301     1 Wed Dec  9 10:00:00 2026 node /repo/node_modules/vite/bin/vite.js --port 5185",
      "  302   301 Thu Dec 10 23:59:59 2026 ",
      "",
    ].join("\n");
    expect(parsePs(output)).toEqual([
      {
        command: "node /repo/node_modules/vite/bin/vite.js --port 5185",
        pid: 301,
        ppid: 1,
        startedAt: new Date(2026, 11, 9, 10, 0, 0).getTime(),
      },
      { command: "", pid: 302, ppid: 301, startedAt: new Date(2026, 11, 10, 23, 59, 59).getTime() },
    ]);
  });

  it("leaves out a start it cannot read rather than guessing one", () => {
    expect(parsePs("  301     1 Wed Foo  9 10:00:00 2026 node a.js\n")).toEqual([
      { command: "node a.js", pid: 301, ppid: 1 },
    ]);
  });
});

describe("parseWindowsProcesses", () => {
  it("reads a list and a single object, with a missing command line as empty", () => {
    expect(
      parseWindowsProcesses(
        '[{"ProcessId":4,"ParentProcessId":0,"CommandLine":null,"StartedAt":null},{"ProcessId":9,"ParentProcessId":4,"CommandLine":"node a.js","StartedAt":1796945870943}]',
      ),
    ).toEqual([
      { command: "", pid: 4, ppid: 0 },
      { command: "node a.js", pid: 9, ppid: 4, startedAt: 1796945870943 },
    ]);
    expect(parseWindowsProcesses('{"ProcessId":9,"ParentProcessId":4,"CommandLine":"node a.js"}')).toEqual([
      { command: "node a.js", pid: 9, ppid: 4 },
    ]);
  });
});

describe("psEnvironment", () => {
  // `LC_ALL=C` kept the start in English but made Linux `ps` print `ação` as `a????o`.
  it.each([
    { env: { LANG: "en_US.UTF-8" }, platform: "linux" as const, ctype: "en_US.UTF-8" },
    { env: { LC_ALL: "pt_BR.utf8" }, platform: "linux" as const, ctype: "pt_BR.utf8" },
    { env: { LANG: "en_US.UTF-8", LC_CTYPE: "C" }, platform: "linux" as const, ctype: "C.UTF-8" },
    { env: { LC_ALL: "C" }, platform: "linux" as const, ctype: "C.UTF-8" },
    { env: {}, platform: "linux" as const, ctype: "C.UTF-8" },
    { env: { LANG: "POSIX" }, platform: "darwin" as const, ctype: "UTF-8" },
  ])("keeps characters in UTF-8 and the start in English for $env on $platform", ({ env, platform, ctype }) => {
    const result = psEnvironment({ ...env, PATH: "/bin" }, platform);
    expect(result).toMatchObject({ LC_CTYPE: ctype, LC_TIME: "C", PATH: "/bin" });
    expect(result).not.toHaveProperty("LC_ALL");
  });
});

describe("readSystem", () => {
  // PowerShell 5.1 writes in the console's code page unless told otherwise, which turned
  // a path outside ASCII into one no worktree matched.
  it("reads a command line outside ASCII as it was typed, and when the process started", async () => {
    const directory = join(mkdtempSync(join(tmpdir(), "hub-processes-")), "ação");
    mkdirSync(directory);
    const script = join(directory, "srv.js");
    writeFileSync(script, "console.log('ready'); setInterval(() => {}, 1000);");
    const before = Date.now();
    const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
      const found = (await readSystem()).processes.find(({ pid }) => pid === child.pid);
      expect(found?.command).toContain(script);
      // Linux adds the process's age to a boot time cut to the second, then prints the sum cut
      // to the second again, so the start can read up to two seconds early.
      expect(found?.startedAt).toBeGreaterThanOrEqual(before - 2000);
      expect(found?.startedAt).toBeLessThanOrEqual(Date.now());
    } finally {
      child.kill();
      rmSync(join(directory, ".."), { force: true, recursive: true });
    }
  });
});
