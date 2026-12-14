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
// Verify steps that run repository-wide tools or in-process checks rather than package scripts,
// so hub never emits package-start/package-end for them directly.
const VERIFY_NON_SCRIPT_STEPS = new Set(["format", "lint", "check"]);
const VERIFY_STEP_PREFIX = "verify › ";

function isEndStatus(value: unknown): value is Exclude<RunStep["status"], "running"> {
  return END_STATUSES.includes(value);
}

function parseSummaryDuration(detail: unknown): number | null {
  if (!isText(detail)) {
    return null;
  }
  const ms = /^(\d+)ms$/.exec(detail.trim());
  if (ms !== null) {
    return Number(ms[1]);
  }
  const sec = /^(\d+(?:\.\d+)?)s$/.exec(detail.trim());
  if (sec !== null) {
    return Math.round(Number(sec[1]) * 1000);
  }
  return null;
}

export interface EventReaderOptions {
  /** Packages selected for a `verify` run, so non-script steps (`format`, `lint`, `check`) report progress too. */
  verifyPackages?: readonly string[];
  now?: () => number;
}

/**
 * Creates a reader for the output of `hub <command> --events`.
 *
 * A line that is not an event this app reads, such as a warning Node prints, is kept as text, so
 * nothing a run prints is lost.
 * @param handlers Where each kind of line goes: a step, a child's output, or a line of text.
 * @param options Optional `verify` context so repository-wide steps report per-package progress.
 * @returns The reader.
 */
export function createEventReader(
  handlers: {
    onStep(event: StepEvent): void;
    onOutput(name: string | null, text: string): void;
    onText(line: string): void;
  },
  options: EventReaderOptions = {},
): EventReader {
  const verifyPackages = options.verifyPackages ?? [];
  const now = options.now ?? (() => Date.now());
  let partial = "";
  let activeVerifyStep: { script: string; startedAt: number } | null = null;
  let expectingVerifySummary = false;
  const seenPackageScripts = new Set<string>();

  const emitForPackages = (event: (pkg: string) => StepEvent): void => {
    for (const pkg of verifyPackages) {
      handlers.onStep(event(pkg));
    }
  };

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
      if (verifyPackages.length > 0 && parsed.level === "step") {
        if (parsed.text.startsWith(VERIFY_STEP_PREFIX)) {
          const script = parsed.text.slice(VERIFY_STEP_PREFIX.length);
          if (activeVerifyStep !== null) {
            const elapsed = Math.max(0, now() - activeVerifyStep.startedAt);
            const finished = activeVerifyStep.script;
            activeVerifyStep = null;
            // `hub verify` advances to the next step only after the previous step passed.
            emitForPackages((pkg) => ({
              durationMs: elapsed,
              event: "package-end",
              package: pkg,
              script: finished,
              status: "passed",
            }));
          }
          if (VERIFY_NON_SCRIPT_STEPS.has(script)) {
            activeVerifyStep = { script, startedAt: now() };
            emitForPackages((pkg) => ({ event: "package-start", package: pkg, script }));
          }
        } else if (parsed.text === "verify") {
          expectingVerifySummary = true;
        }
      }
    } else if (event === "output" && isText(parsed.text)) {
      handlers.onOutput(isText(parsed.package) ? parsed.package : null, parsed.text);
    } else if (event === "package-start" && isText(parsed.package) && isText(parsed.script)) {
      seenPackageScripts.add(parsed.script);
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
      seenPackageScripts.add(parsed.script);
      handlers.onStep({
        durationMs: parsed.durationMs,
        event,
        package: parsed.package,
        script: parsed.script,
        status: parsed.status,
      });
    } else if (event === "summary" && expectingVerifySummary && Array.isArray(parsed.rows)) {
      expectingVerifySummary = false;
      const settled = activeVerifyStep;
      activeVerifyStep = null;
      for (const raw of parsed.rows) {
        if (raw === null || typeof raw !== "object") {
          continue;
        }
        const row = raw as Record<string, unknown>;
        if (!isText(row.label) || !isEndStatus(row.status)) {
          continue;
        }
        // Only fill in steps that had no per-package events of their own (format, lint, check, or skipped script steps).
        if (
          !VERIFY_NON_SCRIPT_STEPS.has(row.label) &&
          (seenPackageScripts.has(row.label) || row.status !== "skipped")
        ) {
          continue;
        }
        const durationMs =
          parseSummaryDuration(row.detail) ??
          (settled?.script === row.label ? Math.max(0, now() - settled.startedAt) : 0);
        const script = row.label;
        const status = row.status;
        emitForPackages((pkg) => ({ durationMs, event: "package-end", package: pkg, script, status }));
      }
    } else if (event === "log" || event === "output" || event === "package-start" || event === "package-end") {
      // An event this app reads, with a field it does not: kept as text, so nothing it printed is lost.
      handlers.onText(line);
    }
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
