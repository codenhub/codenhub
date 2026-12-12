import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { Plugin } from "vite";

import { canStop } from "../client/model.ts";
import { findAttention, lastOutcomes } from "../server/attention.ts";
import { server as listedServer, run as fakeRun } from "../server/fixtures.ts";
import { diffState } from "../shared/patch.ts";
import {
  INVALID_FOLLOW_REQUEST,
  INVALID_REQUEST,
  isActionPath,
  readActionRequest,
  readFollowRequest,
} from "../shared/requests.ts";
import { isStartedAs } from "../shared/servers.ts";
import type {
  ActionPath,
  ActionRequests,
  AppState,
  OutputRef,
  PackageInfo,
  Run,
  SizeRecord,
  StartedServer,
  StartRunRequest,
  StartServerRequest,
  StopRunRequest,
  StopServerRequest,
  UnreleasedCommit,
} from "../shared/types.ts";
import { RELEASE_COMMAND, RUN_COMMANDS } from "../shared/types.ts";
import { CHECK_LINES, DEFAULT_SCENARIO, type FakeData, releaseOf, SCENARIOS } from "./scenarios.ts";

// Serves fake data over the endpoints the page uses, for `dev:ui`. It runs only in Vite's dev server
// and never checks the token or the origin: it acts on nothing but its own copy of a scenario.

/** How often streamed output gains a line, and a started run or server moves on. */
export const TICK_MS = 400;
/** Ticks a started run takes to end. */
const RUN_TICKS = 8;
/** Ticks a started server takes to listen. */
const LISTEN_TICKS = 4;
/** Ticks a stopped run or server takes to exit. */
const STOP_TICKS = 2;
/** How often, at the live pace, the state is sent with what moved on, as the app sends it while worktrees change. */
export const LIVE_MS = 1_500;
/** How long, at the live pace, an action waits for its answer, as the app waits for `hub`. */
export const ACTION_DELAY_MS = 1_000;
/** Lines kept of each output, as the app keeps. */
const OUTPUT_LIMIT = 5_000;

type Next = (error?: unknown) => void;

interface Output {
  lines: string[];
  listeners: Set<(lines: string[]) => void>;
}

/** How fast the fake app moves, by name, with what it does. */
const PACES = {
  instant: "Answers each action at once, and sends the state only when something is started or stopped.",
  live: `Sends the state every ${LIVE_MS / 1_000} s with what moved on, and answers each action and refresh after ${ACTION_DELAY_MS / 1_000} s, as the app does.`,
} as const;

export type Pace = keyof typeof PACES;

export interface FakeApp {
  handle: (request: IncomingMessage, response: ServerResponse, next: Next) => void;
  /** The scenario shown. */
  scenario: () => string;
  /** The pace it moves at. */
  pace: () => Pace;
  /** Stops every timer and closes every stream. */
  close: () => void;
}

/** Lists the scenarios, one per line, as the terminal and an unknown name's answer show them. */
export function describeScenarios(): string {
  return Object.entries(SCENARIOS)
    .map(([name, { description }]) => `  ${name.padEnd(18)} ${description}`)
    .join("\n");
}

/** Lists the paces, one per line, as the terminal and an unknown pace's answer show them. */
export function describePaces(): string {
  return Object.entries(PACES)
    .map(([name, description]) => `  ${name.padEnd(18)} ${description}`)
    .join("\n");
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function send(response: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
  response.writeHead(status, { "content-type": type });
  response.end(body);
}

const event = (type: string, data: unknown): string => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

/** An open events stream, with each output it follows and what stops following it. */
interface EventStream {
  response: ServerResponse;
  follows: Map<string, () => void>;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/** A size record with each export's cost and the bytes per source file, from the totals the state carries. */
function sizeRecordOf(info: PackageInfo): SizeRecord | undefined {
  if (info.size === null) {
    return undefined;
  }
  const entrypoints = Object.fromEntries(
    Object.entries(info.size.entrypoints).map(([subpath, totals]) => {
      const share = (part: number): number => Math.round(totals.minified * part);
      return [
        subpath,
        {
          ...totals,
          exports: {
            create: {
              files: { "src/create.ts": { bytes: share(0.4) } },
              gzip: Math.round(totals.gzip * 0.5),
              minified: share(0.5),
            },
            format: { gzip: Math.round(totals.gzip * 0.2), minified: share(0.2) },
          },
          files: {
            "src/create.ts": { bytes: share(0.4), declarations: { create: share(0.3), defaults: share(0.1) } },
            "src/format.ts": { bytes: share(0.2) },
            "src/index.ts": { bytes: share(0.05) },
          },
        },
      ];
    }),
  );
  return { bundler: info.size.bundler, entrypoints };
}

function commitsOf(info: PackageInfo, now: Date): UnreleasedCommit[] | undefined {
  if (info.release === null) {
    return undefined;
  }
  const scope = info.package.slice(info.package.indexOf("/") + 1);
  const kinds = ["fix", "feat", "docs", "refactor"];
  return Array.from({ length: info.release.commitsSince }, (_, index) => ({
    date: new Date(now.getTime() - (index + 1) * 5 * 3_600_000).toISOString(),
    hash: (0xabc1230 + index).toString(16).padEnd(40, "0"),
    subject: `${kinds[index % kinds.length]}(${scope}): change number ${info.release!.commitsSince - index}`,
  }));
}

export function createFakeApp({
  now = () => new Date(),
  scenario = DEFAULT_SCENARIO,
  pace: initialPace = "instant" as Pace,
} = {}): FakeApp {
  let shown = scenario;
  let pace = initialPace;
  let liveTimer: NodeJS.Timeout | undefined;
  /** Runs and servers, by run ID and process ID, that the fake started, whose own timers end them or let them listen. */
  let timed = new Set<string | number>();
  let data: FakeData;
  let nextId = 0;
  let outputs = new Map<string, Output>();
  const timers = new Set<NodeJS.Timeout>();
  const streams = new Map<string, EventStream>();
  /** Refreshes under way, and the state before the first of them, whose listings they show as read. */
  let refreshing = 0;
  let unread: FakeData["state"] | undefined;
  /** The state last sent, which each stream holds, as the app keeps it. */
  let sent: AppState | undefined;

  const current = (): AppState => ({
    ...data.state,
    attention: findAttention(data.state, lastOutcomes(data.state.runs)),
  });

  /** Sends what changed since the state last sent, at once rather than at the app's interval. */
  function changed(): void {
    const next = current();
    const patch = sent === undefined ? null : diffState(sent, next);
    sent = next;
    if (patch !== null) {
      const text = event("patch", patch);
      streams.forEach(({ response }) => response.write(text));
    }
  }

  function append(id: string, lines: string[]): void {
    const output = outputs.get(id);
    if (output === undefined) {
      return;
    }
    output.lines.push(...lines);
    output.lines.splice(0, Math.max(0, output.lines.length - OUTPUT_LIMIT));
    output.listeners.forEach((listener) => listener(lines));
  }

  function every(tick: (count: number) => boolean | void): void {
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      if (tick(count) === false) {
        clearInterval(timer);
        timers.delete(timer);
      }
    }, TICK_MS);
    timers.add(timer);
  }

  function stopTimers(): void {
    timers.forEach((timer) => clearInterval(timer));
    timers.clear();
  }

  function endStreams(): void {
    streams.forEach(({ follows, response }) => {
      follows.forEach((stop) => stop());
      response.end();
    });
    streams.clear();
  }

  function show(name: string): void {
    stopTimers();
    // As a restart of the app does: each page reconnects, and follows its outputs again from this scenario.
    endStreams();
    shown = name;
    data = SCENARIOS[name]!.build(now());
    outputs = new Map(
      Object.entries(data.output).map(([id, lines]) => [id, { lines: [...lines], listeners: new Set() }]),
    );
    nextId = 100;
    timed = new Set();
    refreshing = 0;
    unread = undefined;
    for (const id of data.streaming) {
      const isServer = data.state.started.some((started) => started.id === id);
      every((count) => {
        const isOver = [...data.state.runs, ...data.state.started].some(
          (each) => each.id === id && each.exitedAt !== null,
        );
        if (isOver) {
          return false;
        }
        append(id, [
          isServer
            ? `${now().toLocaleTimeString("en-GB")} [vite] hmr update /src/table.css`
            : CHECK_LINES[count % CHECK_LINES.length]!,
        ]);
      });
    }
    changed();
  }

  /** Moves the scenario on as the app's state moves while it runs: a step ends, a server listens, a listing is read again. */
  function moveOn(): void {
    const at = now().toISOString();
    const runs = data.state.runs.map((run) => {
      const index = run.steps.findIndex(({ status }) => status === "running");
      if (run.exitedAt !== null || run.isStopped || index === -1) {
        return run;
      }
      const steps = run.steps.map((step, each) =>
        each === index ? { ...step, durationMs: LIVE_MS, status: "passed" as const } : step,
      );
      const isDone = !timed.has(run.id) && steps.every(({ status }) => status !== "running");
      return isDone ? { ...run, exitCode: 0, exitedAt: at, steps } : { ...run, steps };
    });
    const starting = data.state.servers.servers.find(({ pid, ports }) => ports.length === 0 && !timed.has(pid));
    const servers = data.state.servers.servers.map((each) =>
      each === starting ? { ...each, ports: [5_190 + (each.pid % 10)] } : each,
    );
    data.state = {
      ...data.state,
      runs,
      servers: { ...data.state.servers, readAt: at, servers },
      updatedAt: at,
    };
    changed();
  }

  function setPace(next: Pace): void {
    clearInterval(liveTimer);
    pace = next;
    liveTimer = pace === "live" ? setInterval(moveOn, LIVE_MS) : undefined;
  }

  const worktreeAt = (path: unknown) => data.state.worktrees.find((worktree) => worktree.path === path);
  const packageAt = (url: URL): PackageInfo | undefined =>
    worktreeAt(url.searchParams.get("worktree"))?.packages?.find(
      ({ package: name }) => name === url.searchParams.get("package"),
    );

  function startRun(body: StartRunRequest): string | null {
    const worktree = worktreeAt(body.worktree);
    if (worktree === undefined) {
      return "No worktree here has that path.";
    }
    const command = body.command;
    if (command !== RELEASE_COMMAND && !(RUN_COMMANDS as readonly unknown[]).includes(command)) {
      return `The app does not run hub ${String(command)}; it runs ${RUN_COMMANDS.join(", ")}, and ${RELEASE_COMMAND} for a public package.`;
    }
    const asked = [...new Set(body.packages)];
    const unknown = asked.find((each) => !worktree.packages?.some(({ package: candidate }) => candidate === each));
    if (unknown !== undefined) {
      return `This worktree's hub does not report ${unknown}.`;
    }
    const info = asked.length === 1 ? worktree.packages?.find(({ package: each }) => each === asked[0]) : undefined;
    if (command === RELEASE_COMMAND && (info === undefined || info.isPrivate)) {
      return `hub ${RELEASE_COMMAND} reports on one public package; name one this worktree's hub reports.`;
    }
    // Checked last, as the app checks it.
    const going = data.state.runs.find(
      (candidate) => candidate.worktree === worktree.path && candidate.exitedAt === null,
    );
    if (going !== undefined) {
      return `hub ${going.command} is still running in this worktree. Stop it or wait for it to end.`;
    }
    const id = String((nextId += 1));
    timed.add(id);
    const names = asked.length === 0 ? (worktree.packages ?? []).slice(0, 3).map(({ package: each }) => each) : asked;
    // As the app does, a release readiness run reports no steps, and never learns whether it could.
    const isRelease = command === RELEASE_COMMAND;
    let started: Run = fakeRun({
      command: command as Run["command"],
      exitCode: null,
      exitedAt: null,
      id,
      packages: asked,
      startedAt: now().toISOString(),
      hasSteps: isRelease ? null : true,
      steps: isRelease
        ? []
        : names.map((each) => ({ durationMs: null, package: each, script: command, status: "running" })),
      worktree: worktree.path,
    });
    const update = (fields: Partial<Run>): void => {
      started = { ...started, ...fields };
      data.state = { ...data.state, runs: data.state.runs.map((each) => (each.id === id ? started : each)) };
      changed();
    };
    data.state = { ...data.state, runs: [...data.state.runs, started] };
    outputs.set(id, { lines: [["> hub", command, ...asked].join(" ")], listeners: new Set() });
    changed();
    every((count) => {
      // A run asked to stop is ended by `stopRun`.
      if (data.state.runs.find((each) => each.id === id)?.isStopped !== false) {
        return false;
      }
      append(id, [CHECK_LINES[count % CHECK_LINES.length]!]);
      if (count < RUN_TICKS) {
        return true;
      }
      update({
        exitCode: 0,
        exitedAt: now().toISOString(),
        steps: started.steps.map((step) => ({ ...step, durationMs: RUN_TICKS * TICK_MS, status: "passed" })),
      });
      if (command === RELEASE_COMMAND && info !== undefined) {
        const { readiness, report } = releaseOf(info, started, "cut");
        const others = (each: { worktree: string; package: string }): boolean =>
          each.worktree !== worktree.path || each.package !== info.package;
        data.releaseReports = [
          ...data.releaseReports.filter((each) => others({ package: each.report.package, worktree: each.worktree })),
          { report, worktree: worktree.path },
        ];
        data.state = { ...data.state, releases: [...data.state.releases.filter(others), readiness] };
        changed();
      }
      return false;
    });
    return null;
  }

  function stopRun(body: StopRunRequest): string | null {
    const going = data.state.runs.find(({ id }) => id === body.id);
    if (going === undefined) {
      return "The app has no run by that ID.";
    }
    if (going.exitedAt !== null) {
      return "That run has already ended.";
    }
    if (going.isStopped) {
      return null;
    }
    // As the app does: the run is marked stopped at once, and ends once its process exits.
    const update = (fields: Partial<Run>): void => {
      data.state = {
        ...data.state,
        runs: data.state.runs.map((each) => (each.id === going.id ? { ...each, ...fields } : each)),
      };
      changed();
    };
    update({ isStopped: true });
    every((count) => {
      if (count < STOP_TICKS) {
        return true;
      }
      update({ exitCode: null, exitedAt: now().toISOString() });
      return false;
    });
    return null;
  }

  function startServer(body: StartServerRequest): string | null {
    const worktree = worktreeAt(body.worktree);
    if (worktree === undefined) {
      return "No worktree here has that path.";
    }
    const { package: name, script } = body;
    const info = worktree.packages?.find(({ package: each }) => each === name);
    if (info === undefined || typeof script !== "string") {
      return `This worktree's hub does not report ${String(name)}.`;
    }
    if (!info.environments.includes(script)) {
      return `${info.package} has no ${script} environment in this worktree.`;
    }
    const isSame = (each: StartedServer): boolean =>
      each.worktree === worktree.path && each.package === info.package && each.script === script;
    if (data.state.started.some((each) => isSame(each) && each.exitedAt === null)) {
      return `${info.package} › ${script} is already starting or running from here.`;
    }
    const listedAs = data.state.servers.servers.find(
      (each) => each.isRegistered && each.worktree === worktree.path && each.package === name && each.script === script,
    );
    if (listedAs !== undefined) {
      return `${info.package} › ${script} already runs in this worktree, as process ${listedAs.pid}.`;
    }
    nextId += 1;
    const id = `s${nextId}`;
    const pid = 20_000 + nextId;
    timed.add(pid);
    const startedAt = now().toISOString();
    const started: StartedServer = {
      exitCode: null,
      exitedAt: null,
      id,
      isStopped: false,
      package: info.package,
      script,
      startedAt,
      worktree: worktree.path,
    };
    const listed = listedServer({ package: info.package, pid, ports: [], script, startedAt, worktree: worktree.path });
    data.state = {
      ...data.state,
      servers: { ...data.state.servers, servers: [...data.state.servers.servers, listed] },
      started: [...data.state.started.filter((each) => !isSame(each)), started],
    };
    outputs.set(id, { lines: [], listeners: new Set() });
    changed();
    const port = 5_180 + (nextId % 20);
    every((count) => {
      const isStopping = data.state.started.some((each) => each.id === id && each.isStopped);
      if (isStopping || !data.state.servers.servers.some((each) => each.pid === pid)) {
        return false;
      }
      if (count < LISTEN_TICKS) {
        return true;
      }
      data.state = {
        ...data.state,
        servers: {
          ...data.state.servers,
          servers: data.state.servers.servers.map((each) => (each.pid === pid ? { ...each, ports: [port] } : each)),
        },
      };
      append(id, ["", "  VITE v7.2.2  ready in 412 ms", "", `  ➜  Local:   http://localhost:${port}/`, ""]);
      changed();
      return false;
    });
    return null;
  }

  function stopServer(body: StopServerRequest): string | null {
    const listed = data.state.servers.servers.find(({ pid }) => pid === body.pid);
    if (listed === undefined) {
      return `No server listed here has process ID ${String(body.pid)}.`;
    }
    if (!canStop(listed)) {
      // As `hub stop` refuses it, and the app passes on.
      return `Process ${listed.pid} belongs to no worktree of this repository, so \`hub stop\` leaves it running; stop it from the terminal that started it, or with the system's task manager.`;
    }
    // As the app does: the start is marked stopped at once, and ends, leaving the list, once its process exits.
    const stopping = data.state.started.filter((each) => isStartedAs(listed, each)).map(({ id }) => id);
    const marked = (fields: Partial<StartedServer>) =>
      data.state.started.map((each) => (stopping.includes(each.id) ? { ...each, ...fields } : each));
    data.state = { ...data.state, started: marked({ isStopped: true }) };
    changed();
    every((count) => {
      if (count < STOP_TICKS) {
        return true;
      }
      data.state = {
        ...data.state,
        servers: { ...data.state.servers, servers: data.state.servers.servers.filter(({ pid }) => pid !== listed.pid) },
        started: marked({ exitedAt: now().toISOString() }),
      };
      changed();
      return false;
    });
    return null;
  }

  function streamEvents(request: IncomingMessage, response: ServerResponse): void {
    const id = randomUUID();
    response.writeHead(200, {
      "cache-control": "no-store",
      connection: "keep-alive",
      "content-type": "text/event-stream; charset=utf-8",
    });
    response.write(event("hello", { stream: id }));
    response.write(event("state", sent ?? current()));
    const stream: EventStream = { follows: new Map(), response };
    streams.set(id, stream);
    request.on("close", () => {
      stream.follows.forEach((stop) => stop());
      streams.delete(id);
    });
  }

  /** Sets the outputs a stream sends, as the app does: each newly followed with all kept, then each batch. */
  function follow(stream: EventStream, followed: OutputRef[]): void {
    const keys = new Map(followed.map((output) => [`${output.kind}/${output.id}`, output]));
    for (const [key, stop] of stream.follows) {
      if (!keys.has(key)) {
        stop();
        stream.follows.delete(key);
      }
    }
    for (const [key, { id, kind }] of keys) {
      if (stream.follows.has(key)) {
        continue;
      }
      const output = outputs.get(id);
      if (output === undefined) {
        stream.response.write(event("missing", { id, kind }));
        stream.follows.set(key, () => {});
        continue;
      }
      stream.response.write(event("lines", { id, kind, lines: output.lines, reset: true }));
      const push = (lines: string[]): void => {
        stream.response.write(event("lines", { id, kind, lines }));
      };
      output.listeners.add(push);
      stream.follows.set(key, () => output.listeners.delete(push));
    }
  }

  // Each with the status the app answers once it acted: 202 for what it started, 200 for what it stopped.
  const ACTIONS: { [Path in ActionPath]: [(body: ActionRequests[Path]) => string | null, number] } = {
    "/api/open": [(body) => (worktreeAt(body.worktree) === undefined ? "No worktree here has that path." : null), 202],
    "/api/runs": [startRun, 202],
    "/api/runs/stop": [stopRun, 200],
    "/api/servers": [startServer, 202],
    "/api/servers/stop": [stopServer, 200],
  };

  /**
   * Reads everything again, as a forced refresh of the app does: at the live pace, each listing shows as
   * read until the delay ends, then as the scenario had it.
   */
  async function refresh(): Promise<void> {
    const shownData = data;
    // A refresh asked while another works ends with it, with the listings read as before the first.
    unread ??= data.state;
    const before = unread;
    refreshing += 1;
    if (pace === "live") {
      const { github, registry, servers, worktrees } = data.state;
      data.state = {
        ...data.state,
        github: { ...github, isReading: true },
        registry: { ...registry, isReading: true },
        servers: { ...servers, isReading: true },
        worktrees: worktrees.map((worktree) => ({ ...worktree, isReading: true })),
      };
      changed();
      await wait(ACTION_DELAY_MS);
    }
    // A scenario shown meanwhile starts from its own state.
    if (data !== shownData) {
      return;
    }
    refreshing -= 1;
    if (refreshing > 0) {
      return;
    }
    unread = undefined;
    const wasReading = new Map(before.worktrees.map(({ isReading, path }) => [path, isReading]));
    data.state = {
      ...data.state,
      github: { ...data.state.github, isReading: before.github.isReading },
      registry: { ...data.state.registry, isReading: before.registry.isReading },
      servers: { ...data.state.servers, isReading: before.servers.isReading },
      updatedAt: now().toISOString(),
      worktrees: data.state.worktrees.map((worktree) => ({
        ...worktree,
        isReading: wasReading.get(worktree.path) ?? false,
      })),
    };
    changed();
  }

  /** Reads an action's body as the app does, and acts on it, or answers why it cannot. */
  async function act<Path extends ActionPath>(path: Path, body: unknown, response: ServerResponse): Promise<void> {
    const read = readActionRequest(path, body);
    if (read === null) {
      send(response, 400, INVALID_REQUEST[path]);
      return;
    }
    const [handler, status] = ACTIONS[path];
    const refusal = handler(read);
    // The app answers once `hub` is done, which state events may come before.
    if (pace === "live") {
      await wait(ACTION_DELAY_MS);
    }
    send(response, refusal === null ? status : 409, refusal ?? "");
  }

  async function handleApi(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /api/state") {
      send(response, 200, JSON.stringify(current()), "application/json");
    } else if (route === "GET /api/events") {
      streamEvents(request, response);
    } else if (route === "POST /api/events/follow") {
      const read = readFollowRequest(await readJson(request));
      const stream = read === null ? undefined : streams.get(read.stream);
      if (read === null) {
        send(response, 400, INVALID_FOLLOW_REQUEST);
      } else if (stream === undefined) {
        send(response, 404, "No events stream by that ID is open; the page names the one it opened last.");
      } else {
        follow(stream, read.outputs);
        send(response, 204, "");
      }
    } else if (route === "GET /api/packages/size") {
      const info = packageAt(url);
      const record = info === undefined ? undefined : sizeRecordOf(info);
      if (record === undefined) {
        send(response, 404, "That worktree's hub reports no size record for that package.");
      } else {
        send(response, 200, JSON.stringify(record), "application/json");
      }
    } else if (route === "GET /api/packages/commits") {
      const info = packageAt(url);
      const commits = info === undefined ? undefined : commitsOf(info, now());
      if (commits === undefined) {
        send(response, 404, "That worktree's hub does not list the commits since that package's release.");
      } else {
        send(response, 200, JSON.stringify(commits), "application/json");
      }
    } else if (route === "GET /api/packages/release") {
      const report = data.releaseReports.find(
        (each) =>
          each.worktree === url.searchParams.get("worktree") && each.report.package === url.searchParams.get("package"),
      )?.report;
      if (report === undefined) {
        send(response, 404, "No release report was read for that package in that worktree.");
      } else {
        send(response, 200, JSON.stringify(report), "application/json");
      }
    } else if (route === "POST /api/refresh") {
      await refresh();
      send(response, 202, "");
    } else if (request.method === "POST" && isActionPath(url.pathname)) {
      await act(url.pathname, await readJson(request), response);
    } else {
      send(response, 404, "Not found");
    }
  }

  show(scenario);
  setPace(pace);

  return {
    close: () => {
      stopTimers();
      clearInterval(liveTimer);
      endStreams();
    },
    handle: (request, response, next) => {
      const url = new URL(request.url ?? "/", "http://fake");
      if (url.pathname.startsWith("/api/")) {
        void (async () => {
          try {
            await handleApi(request, response, url);
          } catch (error) {
            next(error);
          }
        })();
        return;
      }
      const asked = url.searchParams.get("scenario");
      const askedPace = url.searchParams.get("pace");
      if (asked !== null && !Object.hasOwn(SCENARIOS, asked)) {
        send(
          response,
          404,
          `No scenario is named "${asked}". Choose one with ?scenario=<name>:\n\n${describeScenarios()}\n`,
        );
        return;
      }
      if (askedPace !== null && !Object.hasOwn(PACES, askedPace)) {
        send(response, 404, `No pace is named "${askedPace}". Choose one with &pace=<name>:\n\n${describePaces()}\n`);
        return;
      }
      if (asked !== null && asked !== shown) {
        show(asked);
      }
      if (askedPace !== null && askedPace !== pace) {
        setPace(askedPace as Pace);
      }
      next();
    },
    pace: () => pace,
    scenario: () => shown,
  };
}

/**
 * Serves the page's endpoints with fake data in Vite's dev server, never in a build. The page's address
 * chooses the scenario, as `?scenario=<name>`, and how fast it moves, as `&pace=<name>`.
 */
export function fakeApi(): Plugin {
  return {
    apply: "serve",
    configureServer(server) {
      const app = createFakeApp();
      server.middlewares.use(app.handle);
      server.httpServer?.on("close", app.close);
      // After Vite's own addresses, which are known only once it listens.
      const printUrls = server.printUrls.bind(server);
      server.printUrls = () => {
        printUrls();
        const address = server.resolvedUrls?.local[0] ?? "/";
        server.config.logger.info(
          `\n  Fake data. Open ${address}?token=fake&scenario=${app.scenario()}, or another scenario:\n\n${describeScenarios()}\n\n  Add &pace=<name> to any of them to choose how fast it moves:\n\n${describePaces()}\n`,
        );
      };
    },
    name: "codenhub-dev-fake-api",
  };
}
