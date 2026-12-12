import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  execute,
  formatCommand,
  listDescendants,
  quoteForWindows,
  resolveInvocation,
  stopProcessesAndWait,
  stopProcessTreeAndWait,
} from "./execute.ts";

const isWindows = process.platform === "win32";

describe("formatCommand", () => {
  it("shouldRenderACopyableCommandLine", () => {
    expect(formatCommand({ args: ["run", "test"], command: "pnpm", cwd: "/repo" })).toBe("pnpm run test");
  });

  it("shouldQuoteArgumentsContainingSpaces", () => {
    expect(formatCommand({ args: ["a b"], command: "pnpm", cwd: "/repo" })).toBe('pnpm "a b"');
  });
});

describe("resolveInvocation", () => {
  it.runIf(isWindows)("shouldRouteThroughTheCommandInterpreterOnWindows", () => {
    const invocation = resolveInvocation({ args: ["run", "test"], command: "pnpm", cwd: "/repo" });

    expect(invocation.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(invocation.args[3]).toContain("pnpm");
    expect(invocation.args[3]).not.toContain("run test");
    expect(invocation.useWindowsVerbatimArguments).toBe(true);
  });

  it.runIf(isWindows)("shouldQuoteWindowsArgumentsContainingSpaces", () => {
    const invocation = resolveInvocation({ args: ["a b"], command: "tool", cwd: "/repo" });

    expect(invocation.args[3]).not.toContain("a b");
    expect(invocation.args[3]).not.toContain("^");
    expect(Object.values(invocation.env ?? {})).toContain('^"a^ b^"');
  });

  it.runIf(isWindows)("shouldKeepPercentDelimitedArgumentsOutOfTheCommandString", () => {
    const invocation = resolveInvocation({ args: ["%TEMP%"], command: "tool", cwd: "/repo" });

    expect(invocation.args[3]).not.toContain("%TEMP%");
    expect(invocation.args[3]).not.toContain("^");
    expect(Object.values(invocation.env ?? {})).toContain('^"^%TEMP^%^"');
  });

  it.skipIf(isWindows)("shouldRunTheExecutableDirectlyElsewhere", () => {
    const invocation = resolveInvocation({ args: ["run", "test"], command: "pnpm", cwd: "/repo" });

    expect(invocation.file).toBe("pnpm");
    expect(invocation.args).toEqual(["run", "test"]);
    expect(invocation.useWindowsVerbatimArguments).toBe(false);
  });
});

describe("quoteForWindows", () => {
  it("shouldQuoteALongRunOfBackslashesWithoutBacktracking", () => {
    const backslashes = "\\".repeat(100_000);
    const startedAt = performance.now();

    expect(quoteForWindows(`${backslashes}x`)).toBe(`"${backslashes}x"`);
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});

describe("execute", () => {
  it("shouldReportSuccessAndCaptureOutput", async () => {
    const outcome = await execute(
      { args: ["-e", "console.log('hello')"], command: process.execPath, cwd: process.cwd() },
      { stdio: "pipe" },
    );

    expect(outcome.isSuccess).toBe(true);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.output).toContain("hello");
  });

  it("shouldHandEachChunkToTheCallerAsTheChildPrintsIt", async () => {
    const chunks: string[] = [];
    const outcome = await execute(
      {
        args: ["-e", "process.stdout.write('out'); process.stderr.write('err')"],
        command: process.execPath,
        cwd: process.cwd(),
      },
      { onOutput: (stream, text) => chunks.push(`${stream}:${text}`), stdio: "pipe" },
    );

    expect(chunks.toSorted()).toEqual(["stderr:err", "stdout:out"]);
    expect(outcome.output).toContain("out");
  });

  it("shouldReportTheProcessItStartedBeforeItEnds", async () => {
    // The root of the tree, which on Windows is the shell that runs the command.
    const pids: number[] = [];
    await execute(
      { args: ["-e", "setTimeout(() => {}, 100)"], command: process.execPath, cwd: process.cwd() },
      { onSpawn: (pid) => pids.push(pid), stdio: "pipe" },
    );

    expect(pids).toHaveLength(1);
    expect(pids[0]).toBeGreaterThan(0);
    expect(pids[0]).not.toBe(process.pid);
  });

  it("shouldReportFailureWithoutThrowing", async () => {
    const outcome = await execute(
      { args: ["-e", "process.exit(3)"], command: process.execPath, cwd: process.cwd() },
      { stdio: "pipe" },
    );

    expect(outcome.isSuccess).toBe(false);
    expect(outcome.exitCode).toBe(3);
  });

  it("shouldKillARunThatExceedsItsTimeout", async () => {
    const outcome = await execute(
      { args: ["-e", "setTimeout(() => {}, 30000)"], command: process.execPath, cwd: process.cwd() },
      { stdio: "pipe", timeoutMs: 200 },
    );

    expect(outcome.didTimeOut).toBe(true);
    expect(outcome.isSuccess).toBe(false);
  });

  it("shouldKillWhatAShellStartedWhenItTimesOut", { timeout: 20_000 }, async () => {
    // The shell cannot hand its process over to the last command, because a
    // second one follows it, so the sleeping child holds the output pipes.
    const outcome = await execute(
      {
        args: [],
        command: `"${process.execPath}" -e "setTimeout(() => {}, 30000)" && echo done`,
        cwd: process.cwd(),
        shell: true,
      },
      { stdio: "pipe", timeoutMs: 200 },
    );

    expect(outcome.didTimeOut).toBe(true);
    expect(outcome.durationMs).toBeLessThan(15_000);
  });

  it("shouldReportTheScriptsResultWhenAProcessItLeftBehindHoldsItsOutput", { timeout: 20_000 }, async () => {
    // The detached grandchild inherits the output pipes and outlives the script,
    // so the pipes stay open after the script itself has exited successfully.
    const outcome = await execute(
      {
        args: [
          "-e",
          "const { spawn } = require('node:child_process'); " +
            "spawn(process.execPath, ['-e', \"setTimeout(() => {}, 4000); console.log('grandchild line');\"], " +
            "{ stdio: 'inherit', detached: true }).unref(); console.log('root line');",
        ],
        command: process.execPath,
        cwd: process.cwd(),
      },
      { stdio: "pipe", timeoutMs: 1500 },
    );

    expect(outcome.didTimeOut).toBe(false);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.isSuccess).toBe(true);
    expect(outcome.output).toContain("root line");
    expect(outcome.durationMs).toBeLessThan(3000);
  });

  it("shouldReturnAFastScriptsOutputWellBeforeItsLimit", async () => {
    const outcome = await execute(
      { args: ["-e", "console.log('quick line')"], command: process.execPath, cwd: process.cwd() },
      { stdio: "pipe", timeoutMs: 10_000 },
    );

    expect(outcome.isSuccess).toBe(true);
    expect(outcome.output).toContain("quick line");
    expect(outcome.durationMs).toBeLessThan(5000);
  });

  it("shouldPreservePercentDelimitedArguments", async () => {
    const outcome = await execute(
      {
        args: ["-e", "process.stdout.write(process.argv[1])", "%TEMP%"],
        command: process.execPath,
        cwd: process.cwd(),
        env: { ...process.env, TEMP: "expanded" },
      },
      { stdio: "pipe" },
    );

    expect(outcome.stdout).toBe("%TEMP%");
  });

  it.runIf(isWindows)("shouldPreserveQuotesAndCommandOperatorsWithoutExecutingThemOnWindows", async () => {
    const argument = 'a" & echo injected & "';
    const outcome = await execute(
      {
        args: ["-e", "process.stdout.write(process.argv[1])", argument],
        command: process.execPath,
        cwd: process.cwd(),
      },
      { stdio: "pipe" },
    );

    expect(outcome.stdout).toBe(argument);
  });

  // Windows routes commands through the interpreter, which reports a missing
  // executable as a normal non-zero exit rather than a spawn failure.
  it.skipIf(isWindows)("shouldRejectWhenTheExecutableCannotBeStarted", async () => {
    await expect(
      execute({ args: [], command: "codenhub-missing-executable", cwd: process.cwd() }, { stdio: "pipe" }),
    ).rejects.toThrow(/Failed to run/);
  });
});

describe("shell invocations", () => {
  it("shouldHandTheWholeLineToTheInterpreter", () => {
    const invocation = resolveInvocation({ args: [], command: "tsc --noEmit", cwd: "/repo", shell: true });

    expect(invocation.args.some((argument) => argument.includes("tsc --noEmit"))).toBe(true);
  });

  it.runIf(isWindows)("shouldRouteAShellLineThroughTheInterpreterOnWindows", () => {
    const invocation = resolveInvocation({ args: [], command: "tsc --noEmit", cwd: "/repo", shell: true });

    expect(invocation.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(invocation.useWindowsVerbatimArguments).toBe(true);
  });

  it.skipIf(isWindows)("shouldRouteAShellLineThroughTheShellElsewhere", () => {
    const invocation = resolveInvocation({ args: [], command: "tsc --noEmit", cwd: "/repo", shell: true });

    expect(invocation.file).toBe("/bin/sh");
    expect(invocation.args[0]).toBe("-c");
  });

  it("shouldRenderAShellSpecAsItsOwnLine", () => {
    expect(formatCommand({ args: [], command: "a && b", cwd: "/repo", shell: true })).toBe("a && b");
  });

  it("shouldRenderArgumentsAfterAShellLine", () => {
    expect(formatCommand({ args: ["two words"], command: "tool", cwd: "/repo", shell: true })).toBe('tool "two words"');
  });

  it("shouldRunWithTheEnvironmentItWasGiven", async () => {
    const outcome = await execute(
      {
        args: ["-e", "process.stdout.write(process.env.CODENHUB_PROBE ?? '')"],
        command: process.execPath,
        cwd: process.cwd(),
        env: { ...process.env, CODENHUB_PROBE: "present" },
      },
      { stdio: "pipe" },
    );

    expect(outcome.output).toContain("present");
  });
});

describe("listDescendants", () => {
  it("shouldCollectEveryGenerationBelowTheRoot", () => {
    const table = ["  1     0", " 10     1", " 11    10", " 12    11", " 13    10", " 20     1", " 99    98", ""].join(
      "\n",
    );

    expect(listDescendants(10, table).sort((a, b) => a - b)).toEqual([11, 12, 13]);
  });

  it("shouldReturnNothingForALeafOrAnUnreadableTable", () => {
    expect(listDescendants(12, " 12 11\n")).toEqual([]);
    expect(listDescendants(10, "PID PPID\ngarbage")).toEqual([]);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Starts a Node process from a file, which survives `cmd.exe` quoting, and resolves once it runs. */
async function startNode(source: string): Promise<{ pid: number; cleanup: () => void }> {
  const directory = mkdtempSync(join(tmpdir(), "hub-stop-"));
  const file = join(directory, "probe.mjs");
  writeFileSync(file, source);
  const child = spawn(process.execPath, [file], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
  return {
    cleanup: () => {
      child.kill("SIGKILL");
      rmSync(directory, { force: true, recursive: true });
    },
    pid: child.pid as number,
  };
}

describe("stopProcessTreeAndWait", () => {
  it("shouldResolveOnceTheProcessIsGone", async () => {
    const probe = await startNode("console.log('ready'); setInterval(() => {}, 1000);");
    try {
      await expect(stopProcessTreeAndWait(probe.pid)).resolves.toBe(true);
      expect(isAlive(probe.pid)).toBe(false);
    } finally {
      probe.cleanup();
    }
  });

  it.skipIf(isWindows)("shouldKillAProcessThatIgnoresTheRequestToStop", async () => {
    const probe = await startNode(
      "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000);",
    );
    try {
      await expect(stopProcessTreeAndWait(probe.pid)).resolves.toBe(true);
      expect(isAlive(probe.pid)).toBe(false);
    } finally {
      probe.cleanup();
    }
  });
});

describe("stopProcessesAndWait", () => {
  it("shouldStopEveryProcessNamedAndResolveOnceAllAreGone", async () => {
    const probes = await Promise.all([
      startNode("console.log('ready'); setInterval(() => {}, 1000);"),
      startNode("console.log('ready'); setInterval(() => {}, 1000);"),
    ]);
    try {
      await expect(stopProcessesAndWait(probes.map(({ pid }) => pid))).resolves.toBe(true);
      expect(probes.map(({ pid }) => isAlive(pid))).toEqual([false, false]);
    } finally {
      probes.forEach(({ cleanup }) => cleanup());
    }
  });

  it.skipIf(isWindows)("shouldKillAProcessThatIgnoresTheRequestToStop", async () => {
    const probe = await startNode(
      "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000);",
    );
    try {
      await expect(stopProcessesAndWait([probe.pid])).resolves.toBe(true);
      expect(isAlive(probe.pid)).toBe(false);
    } finally {
      probe.cleanup();
    }
  });
});
