import { describe, expect, it } from "vitest";

import { parseArguments } from "../cli/parse-arguments.ts";
import type { CommandContext } from "../commands/definition.ts";
import { childOutput, createEventOutput, EVENTS_SCHEMA_VERSION } from "./events.ts";
import { createReporter } from "./reporter.ts";

function readEvents(lines: readonly string[]): unknown[] {
  return lines.map((line) => JSON.parse(line) as unknown);
}

function createContext(events?: CommandContext["events"]): CommandContext {
  return {
    events,
    options: parseArguments(["test"]).options,
    passthrough: [],
    reporter: createReporter({ useColor: false, write: () => undefined, writeError: () => undefined }),
    selection: { isImplicit: false, targets: [], unownedPaths: [] },
    tokens: [],
    workspace: { packages: [], root: process.cwd() },
  };
}

describe("createEventOutput", () => {
  it("shouldWriteEachReportAsOneVersionedJsonLine", () => {
    const lines: string[] = [];
    const { events, reporter } = createEventOutput((line) => lines.push(line));

    reporter.step("test › 2 package(s)");
    reporter.warn("No packages matched the selection.");
    events.output({ package: "kbd", stream: "stderr", text: "a\nb\n" });
    events.end({ command: "test", outcome: "failed" });

    expect(lines.every((line) => !line.includes("\n"))).toBe(true);
    expect(readEvents(lines)).toEqual([
      { event: "log", level: "step", schemaVersion: EVENTS_SCHEMA_VERSION, text: "test › 2 package(s)" },
      { event: "log", level: "warn", schemaVersion: EVENTS_SCHEMA_VERSION, text: "No packages matched the selection." },
      { event: "output", package: "kbd", schemaVersion: EVENTS_SCHEMA_VERSION, stream: "stderr", text: "a\nb\n" },
      { command: "test", event: "end", outcome: "failed", schemaVersion: EVENTS_SCHEMA_VERSION },
    ]);
  });

  it("shouldLeaveOutWhatOnlySpacesOrRepeatsATerminalReport", () => {
    const lines: string[] = [];
    const { reporter } = createEventOutput((line) => lines.push(line));

    reporter.blank();
    reporter.tally([{ detail: "1s", label: "kbd", status: "passed" }]);
    reporter.summarize([]);

    expect(lines).toEqual([]);
  });

  it("shouldReportTheSummaryTableAsRows", () => {
    const lines: string[] = [];
    const { reporter } = createEventOutput((line) => lines.push(line));

    reporter.summarize([{ detail: "1s", label: "kbd", status: "failed" }]);

    expect(readEvents(lines)).toEqual([
      {
        event: "summary",
        rows: [{ detail: "1s", label: "kbd", status: "failed" }],
        schemaVersion: EVENTS_SCHEMA_VERSION,
      },
    ]);
  });
});

describe("childOutput", () => {
  it("shouldStreamOrCaptureAsAskedOutsideAnEventsRun", () => {
    expect(childOutput(createContext(), true)).toEqual({ stdio: "inherit" });
    expect(childOutput(createContext(), false)).toEqual({ stdio: "pipe" });
  });

  it("shouldForwardAChildsOutputAsEventsInsteadOfLettingItWriteToTheTerminal", () => {
    const lines: string[] = [];
    const { events } = createEventOutput((line) => lines.push(line));

    const options = childOutput(createContext(events), true, "kbd");
    options.onOutput?.("stdout", "ok\n");

    expect(options.stdio).toBe("pipe");
    expect(readEvents(lines)).toEqual([
      { event: "output", package: "kbd", schemaVersion: EVENTS_SCHEMA_VERSION, stream: "stdout", text: "ok\n" },
    ]);
  });

  it("shouldNameNoPackageForAChildThatRunsForNone", () => {
    const lines: string[] = [];
    const { events } = createEventOutput((line) => lines.push(line));

    childOutput(createContext(events), false).onOutput?.("stderr", "x");

    expect(readEvents(lines)).toEqual([
      { event: "output", schemaVersion: EVENTS_SCHEMA_VERSION, stream: "stderr", text: "x" },
    ]);
  });
});
