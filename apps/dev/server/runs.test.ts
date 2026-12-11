import { describe, expect, it } from "vitest";

import { createOutputLog } from "./launch.ts";
import { applyStep, createEventReader, createRunOutput, type StepEvent } from "./runs.ts";

function read(...chunks: string[]) {
  const seen: string[] = [];
  const reader = createEventReader({
    onOutput: (name, text) => seen.push(`output ${name ?? "-"} ${JSON.stringify(text)}`),
    onStep: (event) => seen.push(`${event.event} ${event.package}`),
    onText: (line) => seen.push(`text ${line}`),
  });
  for (const chunk of chunks) {
    reader.push(chunk);
  }
  reader.end();
  return seen;
}

describe("createEventReader", () => {
  it("reads events split across chunks, and keeps the last line once the run ends", () => {
    const start = JSON.stringify({ event: "package-start", package: "a", schemaVersion: 1, script: "test" });
    const log = JSON.stringify({ event: "log", level: "step", schemaVersion: 1, text: "test › 1 package(s)" });
    expect(read(start.slice(0, 10), `${start.slice(10)}\r\n${log}`)).toEqual([
      "package-start a",
      "text ▸ test › 1 package(s)",
    ]);
  });

  it("keeps what is not an event it reads as text", () => {
    const newer = JSON.stringify({ event: "log", schemaVersion: 2, text: "x" });
    expect(read(`plain\n${newer}\n\n`)).toEqual(["text plain", `text ${newer}`]);
  });

  it("keeps as text an event whose fields this app does not read", () => {
    const end = {
      durationMs: 5,
      event: "package-end",
      package: "a",
      schemaVersion: 1,
      script: "test",
      status: "passed",
    };
    const malformed = [
      { ...end, status: "exploded" },
      { ...end, durationMs: -1 },
      { ...end, durationMs: "5" },
      { ...end, package: 3 },
      { event: "package-start", package: "a", schemaVersion: 1 },
      { event: "output", schemaVersion: 1, text: 3 },
    ].map((event) => JSON.stringify(event));

    expect(read(`${malformed.join("\n")}\n`)).toEqual(malformed.map((line) => `text ${line}`));
  });

  it("passes a child's output on with its package", () => {
    const output = JSON.stringify({ event: "output", schemaVersion: 1, stream: "stderr", text: "a\nb" });
    expect(read(`${output}\n`)).toEqual(['output - "a\\nb"']);
  });
});

describe("applyStep", () => {
  const start: StepEvent = { event: "package-start", package: "a", script: "test" };
  const end: StepEvent = { durationMs: 5, event: "package-end", package: "a", script: "test", status: "failed" };

  it("adds a package when it starts and settles it when it ends", () => {
    expect(applyStep(applyStep([], start), end)).toEqual([
      { durationMs: 5, package: "a", script: "test", status: "failed" },
    ]);
  });

  it("adds a package that ended without starting, as a skipped one does", () => {
    expect(applyStep([], { ...end, status: "skipped" })).toEqual([
      { durationMs: 5, package: "a", script: "test", status: "skipped" },
    ]);
  });
});

describe("createRunOutput", () => {
  it("keeps each package's unfinished line apart, and marks the lines of other packages", () => {
    const log = createOutputLog();
    const output = createRunOutput(log, "a");
    output.output("a", "one");
    output.output("b", "two\nthr");
    output.output("a", " done\n");
    output.text("▸ step");
    output.end();
    expect(log.lines()).toEqual(["b │ two", "one done", "▸ step", "b │ thr"]);
  });
});
