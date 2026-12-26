import type { CommandContext } from "../commands/definition.ts";
import type { ExecuteOptions } from "../process/execute.ts";
import type { Reporter, SummaryRow, SummaryStatus } from "./reporter.ts";

/**
 * Version of the event shapes {@link HubEvent} describes.
 *
 * Raised when a field is removed or changes meaning, never when an event or a field is
 * added, so a consumer reading the `hub` of another branch can tell what to expect.
 */
export const EVENTS_SCHEMA_VERSION = 1;

/** A line of the report a person would read, as `hub` would print it without color. */
export interface LogEvent {
  event: "log";
  level: "step" | "info" | "detail" | "warn" | "error";
  text: string;
}

/** The table a run prints of what passed and what did not. */
export interface SummaryEvent {
  event: "summary";
  rows: SummaryRow[];
}

/** A chunk of what a child process printed, as it printed it. */
export interface OutputEvent {
  event: "output";
  /** Package the process runs for, when it runs for one. */
  package?: string;
  stream: "stdout" | "stderr";
  text: string;
}

/** A package's script starting. */
export interface PackageStartEvent {
  event: "package-start";
  package: string;
  script: string;
}

/** A package's script ending, or being skipped because an earlier one failed. */
export interface PackageEndEvent {
  event: "package-end";
  package: string;
  script: string;
  status: SummaryStatus;
  durationMs: number;
  /** Set when the script did not run, because nothing it reads has changed since it passed. */
  reused?: true;
}

/** The run ending; always the last line. */
export interface EndEvent {
  event: "end";
  /** Command name as typed. */
  command: string;
  /** Whether the command passed: the same answer as its exit code. */
  outcome: "passed" | "failed";
}

/** One line of `--events` output, without the `schemaVersion` every line carries. */
export type HubEvent = LogEvent | SummaryEvent | OutputEvent | PackageStartEvent | PackageEndEvent | EndEvent;

/** Where a command sends the events only it can tell: what its children print, and each package's run. */
export interface EventSink {
  output(event: Omit<OutputEvent, "event">): void;
  packageStart(event: Omit<PackageStartEvent, "event">): void;
  packageEnd(event: Omit<PackageEndEvent, "event">): void;
  end(event: Omit<EndEvent, "event">): void;
}

/**
 * Creates the reporter and event sink of an `--events` run, which print one JSON object
 * per line on standard output, and nothing else.
 * @param write Writes one line; standard output by default.
 * @returns The reporter commands report through, and the sink for the events they add.
 */
export function createEventOutput(write: (line: string) => void = (line) => process.stdout.write(`${line}\n`)): {
  reporter: Reporter;
  events: EventSink;
} {
  const emit = (event: HubEvent): void => {
    write(JSON.stringify({ schemaVersion: EVENTS_SCHEMA_VERSION, ...event }));
  };
  const log =
    (level: LogEvent["level"]) =>
    (text: string): void => {
      emit({ event: "log", level, text });
    };
  return {
    events: {
      end: (event) => emit({ event: "end", ...event }),
      output: (event) => emit({ event: "output", ...event }),
      packageEnd: (event) => emit({ event: "package-end", ...event }),
      packageStart: (event) => emit({ event: "package-start", ...event }),
    },
    reporter: {
      // A blank line spaces a terminal transcript; an event stream has nothing to space.
      blank: () => {},
      detail: log("detail"),
      error: log("error"),
      info: log("info"),
      step: log("step"),
      summarize: (rows) => {
        if (rows.length > 0) {
          emit({ event: "summary", rows: [...rows] });
        }
      },
      // The count repeats the package events; a consumer counts those.
      tally: () => {},
      warn: log("warn"),
    },
  };
}

/**
 * How a child process's output is handled: forwarded as events in an `--events` run,
 * otherwise streamed to the terminal or captured, as the command asked.
 *
 * An `--events` run never lets a child write to the terminal, which is its event stream.
 * @param context Command invocation.
 * @param streams Whether the command streams this child's output to the terminal.
 * @param packageName Package the child runs for, named in its output events.
 * @returns The output options to start the child with.
 */
export function childOutput(
  context: CommandContext,
  streams: boolean,
  packageName?: string,
): Pick<ExecuteOptions, "stdio" | "onOutput"> {
  const { events } = context;
  if (events === undefined) {
    return { stdio: streams ? "inherit" : "pipe" };
  }
  return {
    onOutput: (stream, text) =>
      events.output({ ...(packageName === undefined ? {} : { package: packageName }), stream, text }),
    stdio: "pipe",
  };
}
