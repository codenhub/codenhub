import { describe, expect, it } from "vitest";

import { parseLsof, parseNetstat, parsePs, parseSs, parseWindowsProcesses } from "./processes.ts";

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
  it("keeps the whole command line, spaces included", () => {
    expect(parsePs("  301     1 node /repo/node_modules/vite/bin/vite.js --port 5185\n  302   301 \n")).toEqual([
      { command: "node /repo/node_modules/vite/bin/vite.js --port 5185", pid: 301, ppid: 1 },
      { command: "", pid: 302, ppid: 301 },
    ]);
  });
});

describe("parseWindowsProcesses", () => {
  it("reads a list and a single object, with a missing command line as empty", () => {
    expect(
      parseWindowsProcesses(
        '[{"ProcessId":4,"ParentProcessId":0,"CommandLine":null},{"ProcessId":9,"ParentProcessId":4,"CommandLine":"node a.js"}]',
      ),
    ).toEqual([
      { command: "", pid: 4, ppid: 0 },
      { command: "node a.js", pid: 9, ppid: 4 },
    ]);
    expect(parseWindowsProcesses('{"ProcessId":9,"ParentProcessId":4,"CommandLine":"node a.js"}')).toEqual([
      { command: "node a.js", pid: 9, ppid: 4 },
    ]);
  });
});
