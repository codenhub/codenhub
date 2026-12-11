import type { RunStep } from "../shared/types.ts";
import type { OutputLog } from "./launch.ts";

/** The event version this app reads. A newer `hub` adds events and fields; a higher version removed or changed one. */
const SUPPORTED_SCHEMA = 1;

/** Runs kept with their output; the oldest is dropped when another starts. */
export const MAX_RUNS = 20;

/** A package's script starting or ending, as a run reports it. */
export type StepEvent =
  | { event: "package-start"; package: string; script: string }
  | {
      event: "package-end";
      package: string;
      script: string;
      status: Exclude<RunStep["status"], "running">;
      durationMs: number;
    };

/** What a run's standard output carries, read line by line. */
export interface EventReader {
  /** Reads printed text; a line is read once it ends. */
  push(text: string): void;
  /** Reads a last line that never ended, once the run has. */
  end(): void;
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

const END_STATUSES: readonly unknown[] = ["passed", "failed", "warned", "skipped", "timed-out"];

function isEndStatus(value: unknown): value is Exclude<RunStep["status"], "running"> {
  return END_STATUSES.includes(value);
}

/**
 * Creates a reader for the output of `hub <command> --events`.
 *
 * A line that is not an event this app reads, such as a warning Node prints, is kept as text, so
 * nothing a run prints is lost.
 * @param handlers Where each kind of line goes: a step, a child's output, or a line of text.
 * @returns The reader.
 */
export function createEventReader(handlers: {
  onStep(event: StepEvent): void;
  onOutput(name: string | null, text: string): void;
  onText(line: string): void;
}): EventReader {
  let partial = "";
  const read = (line: string): void => {
    if (line.trim() === "") {
      return;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      handlers.onText(line);
      return;
    }
    if (parsed === null || typeof parsed !== "object" || parsed.schemaVersion !== SUPPORTED_SCHEMA) {
      handlers.onText(line);
      return;
    }
    const { event } = parsed;
    if (event === "log" && isText(parsed.text)) {
      handlers.onText(parsed.level === "step" ? `▸ ${parsed.text}` : parsed.text);
    } else if (event === "output" && isText(parsed.text)) {
      handlers.onOutput(isText(parsed.package) ? parsed.package : null, parsed.text);
    } else if (event === "package-start" && isText(parsed.package) && isText(parsed.script)) {
      handlers.onStep({ event, package: parsed.package, script: parsed.script });
    } else if (
      event === "package-end" &&
      isText(parsed.package) &&
      isText(parsed.script) &&
      isEndStatus(parsed.status) &&
      typeof parsed.durationMs === "number" &&
      Number.isFinite(parsed.durationMs) &&
      parsed.durationMs >= 0
    ) {
      handlers.onStep({
        durationMs: parsed.durationMs,
        event,
        package: parsed.package,
        script: parsed.script,
        status: parsed.status,
      });
    } else if (event === "log" || event === "output" || event === "package-start" || event === "package-end") {
      // An event this app reads, with a field it does not: kept as text, so nothing it printed is lost.
      handlers.onText(line);
    }
    // `summary` repeats the steps, and `end` the exit code, so neither adds anything here.
  };
  return {
    end: () => {
      const last = partial;
      partial = "";
      read(last);
    },
    push: (text) => {
      const lines = (partial + text).split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) {
        read(line);
      }
    },
  };
}

/**
 * Applies a step event to a run's steps.
 * @param steps Steps so far.
 * @param event What started or ended.
 * @returns The steps after it.
 */
export function applyStep(steps: readonly RunStep[], event: StepEvent): RunStep[] {
  const same = (step: RunStep): boolean => step.package === event.package && step.script === event.script;
  if (event.event === "package-start") {
    return [
      ...steps.filter((step) => !same(step)),
      { durationMs: null, package: event.package, script: event.script, status: "running" },
    ];
  }
  const ended: RunStep = {
    durationMs: event.durationMs,
    package: event.package,
    script: event.script,
    status: event.status,
  };
  // A package skipped before it started has no start, so its end adds it.
  return steps.some(same) ? steps.map((step) => (same(step) ? ended : step)) : [...steps, ended];
}

/**
 * Writes a run's output into its log, one line per line printed.
 *
 * Packages that run at once print in turns, so each one's unfinished line is kept apart until it
 * ends. A line from a package other than the one the run is for is marked with its name, since a
 * run of the whole worktree, or the builds before a package's tests, mix many.
 * @param log Log the lines are kept in.
 * @param ownPackage Package the run is for, whose lines need no mark; `null` for the whole worktree.
 * @returns What a reader's handlers call, and `end` to keep the unfinished lines once the run ends.
 */
export function createRunOutput(
  log: OutputLog,
  ownPackage: string | null,
): { text(line: string): void; output(name: string | null, text: string): void; end(): void } {
  const partials = new Map<string, string>();
  const write = (name: string | null, lines: readonly string[]): void => {
    const mark = name === null || name === ownPackage ? "" : `${name} │ `;
    for (const line of lines) {
      log.append(`${mark}${line}\n`);
    }
  };
  return {
    end: () => {
      for (const [key, partial] of partials) {
        if (partial !== "") {
          write(key === "" ? null : key, [partial]);
        }
      }
      partials.clear();
      log.end();
    },
    output: (name, text) => {
      const key = name ?? "";
      const lines = ((partials.get(key) ?? "") + text).split(/\r\n|\r|\n/);
      partials.set(key, lines.pop() ?? "");
      write(name, lines);
    },
    text: (line) => {
      log.append(`${line}\n`);
    },
  };
}
