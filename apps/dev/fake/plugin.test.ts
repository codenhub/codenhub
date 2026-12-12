import { createServer, get, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { INVALID_FOLLOW_REQUEST } from "../shared/requests.ts";
import type { AppState } from "../shared/types.ts";
import { ACTION_DELAY_MS, createFakeApp, type FakeApp, LIVE_MS, TICK_MS } from "./plugin.ts";
import { ROOT, SCENARIOS } from "./scenarios.ts";

let app: FakeApp;
let server: Server;

/** Serves the fake app as Vite would, answering what it passes on with the page. */
async function serve(scenario?: string, now = () => new Date("2026-12-10T12:00:00Z")): Promise<string> {
  app = createFakeApp({ now, scenario });
  server = createServer((request, response) =>
    app.handle(request, response, () => {
      response.end("page");
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  app.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const state = async (base: string): Promise<AppState> => (await (await fetch(`${base}/api/state`)).json()) as AppState;

const post = (base: string, path: string, body: unknown): Promise<Response> =>
  fetch(`${base}${path}`, { body: JSON.stringify(body), method: "POST" });

describe("scenarios", () => {
  it("switches to the scenario the page's address names, and reads what needs attention as the app does", async () => {
    const base = await serve();
    expect((await state(base)).attention).toEqual([]);

    expect(await (await fetch(`${base}/?scenario=attention&token=x`)).text()).toBe("page");

    const shown = await state(base);
    expect(app.scenario()).toBe("attention");
    expect(shown.attention.map(({ title }) => title)).toHaveLength(6);
  });

  it("answers a name it does not know with every scenario it has", async () => {
    const base = await serve();
    const answer = await fetch(`${base}/?scenario=nope`);
    const text = await answer.text();
    expect(answer.status).toBe(404);
    expect(text).toContain('No scenario is named "nope"');
    for (const name of Object.keys(SCENARIOS)) {
      expect(text).toContain(name);
    }
    expect(app.scenario()).toBe("calm");
  });

  it.each(Object.keys(SCENARIOS))("serves %s", async (name) => {
    const base = await serve(name);
    const shown = await state(base);
    expect(shown.worktrees.length).toBeGreaterThan(0);
    expect(shown.worktrees.filter(({ isMain }) => isMain)).toHaveLength(1);
  });
});

/** Opens the events stream and keeps each event it sends, by type, with its data. */
async function listen(
  base: string,
): Promise<{ events: { type: string; data: unknown }[]; id: () => string; isEnded: () => boolean }> {
  const events: { type: string; data: unknown }[] = [];
  let isEnded = false;
  const response = await fetch(`${base}/api/events`);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  void (async () => {
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one chunk after another
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done) {
        isEnded = true;
        return;
      }
      text += value;
      const blocks = text.split("\n\n");
      text = blocks.pop() ?? "";
      for (const block of blocks) {
        const [, type, data] = /^event: (\w+)\ndata: (.*)$/s.exec(block)!;
        events.push({ data: JSON.parse(data!), type: type! });
      }
    }
  })();
  await vi.waitFor(() => expect(events.length).toBeGreaterThanOrEqual(2));
  return { events, id: () => (events[0]!.data as { stream: string }).stream, isEnded: () => isEnded };
}

describe("streams", () => {
  it("names the events stream, sends the state, then what changed", async () => {
    const base = await serve();
    const stream = await listen(base);
    expect(stream.events.map(({ type }) => type)).toEqual(["hello", "state"]);
    expect(stream.events[1]!.data).toEqual(await state(base));

    expect((await post(base, "/api/runs", { command: "test", packages: [], worktree: ROOT })).status).toBe(202);
    await vi.waitFor(() => expect(stream.events).toHaveLength(3));
    expect(stream.events[2]!.type).toBe("patch");
    expect(Object.keys(stream.events[2]!.data as object)).toEqual(["runs"]);
  });

  it("sends the output a stream follows from all it kept, and an ID it does not keep as missing", async () => {
    const base = await serve("attention");
    const stream = await listen(base);
    const answer = await post(base, "/api/events/follow", {
      outputs: [
        { id: "1", kind: "runs" },
        { id: "9", kind: "runs" },
      ],
      stream: stream.id(),
    });
    expect(answer.status).toBe(204);
    await vi.waitFor(() => expect(stream.events).toHaveLength(4));
    expect(stream.events[2]).toMatchObject({ data: { id: "1", kind: "runs", reset: true }, type: "lines" });
    expect((stream.events[2]!.data as { lines: string[] }).lines.join("\n")).toContain("eqeqeq");
    expect(stream.events[3]).toEqual({ data: { id: "9", kind: "runs" }, type: "missing" });
  });

  it("ends every open stream when the scenario changes, as a restart of the app does", async () => {
    const base = await serve("running");
    const stream = await listen(base);
    await fetch(`${base}/?scenario=running`);
    expect(stream.isEnded()).toBe(false);

    await fetch(`${base}/?scenario=attention`);

    // `EventSource` then reconnects, and follows its outputs again from the new scenario.
    await vi.waitFor(() => expect(stream.isEnded()).toBe(true));
  });

  it("refuses a follow request for a stream it does not have, or that it cannot read, in the app's words", async () => {
    const base = await serve();
    const stream = await listen(base);
    const unknown = await post(base, "/api/events/follow", { outputs: [], stream: "nope" });
    expect(unknown.status).toBe(404);
    const invalid = await post(base, "/api/events/follow", { outputs: [{ id: "1" }], stream: stream.id() });
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toBe(INVALID_FOLLOW_REQUEST);
  });
});

describe("actions", () => {
  it("starts a run and refuses a second in the same worktree, as the app does", async () => {
    const base = await serve();
    const first = await post(base, "/api/runs", { command: "test", packages: ["@codenhub/styles"], worktree: ROOT });
    const second = await post(base, "/api/runs", { command: "lint", packages: [], worktree: ROOT });

    expect(first.status).toBe(202);
    expect(second.status).toBe(409);
    expect(await second.text()).toBe("hub test is still running in this worktree. Stop it or wait for it to end.");
    const [run] = (await state(base)).runs;
    expect(run).toMatchObject({ command: "test", exitedAt: null, packages: ["@codenhub/styles"], worktree: ROOT });

    expect((await post(base, "/api/runs/stop", { id: run!.id })).status).toBe(200);
    // As the app does, it is stopping, not ended, until its process exits.
    expect((await state(base)).runs[0]).toMatchObject({ exitedAt: null, isStopped: true });
    await vi.waitFor(async () => {
      expect((await state(base)).runs[0]).toMatchObject({ exitedAt: expect.any(String), isStopped: true });
    });
    // Past the ticks a run takes to pass, which must not end it again.
    await new Promise((resolve) => setTimeout(resolve, 9 * TICK_MS));
    expect((await state(base)).runs[0]).toMatchObject({ exitCode: null, isStopped: true });
  }, 10_000);

  it("ends a run of a scenario that is asked to stop, a moment later", async () => {
    const base = await serve("running");
    expect((await post(base, "/api/runs/stop", { id: "2" })).status).toBe(200);
    expect((await state(base)).runs.find(({ id }) => id === "2")).toMatchObject({ exitedAt: null, isStopped: true });
    await vi.waitFor(async () => {
      expect((await state(base)).runs.find(({ id }) => id === "2")).toMatchObject({ exitedAt: expect.any(String) });
    });
  });

  it("runs a release readiness check without steps for its whole life, as the app does", async () => {
    const base = await serve();
    const answer = await post(base, "/api/runs", {
      command: "release",
      packages: ["@codenhub/styles"],
      worktree: ROOT,
    });
    expect(answer.status).toBe(202);
    expect((await state(base)).runs).toEqual([expect.objectContaining({ hasSteps: null, steps: [] })]);
    await vi.waitFor(
      async () => {
        const [ended] = (await state(base)).runs;
        expect(ended).toMatchObject({ exitCode: 0, exitedAt: expect.any(String), hasSteps: null, steps: [] });
      },
      { timeout: 6_000 },
    );
  }, 10_000);

  it("starts a server that shows as starting, and stops it", async () => {
    const base = await serve();
    expect(
      (await post(base, "/api/servers", { package: "@codenhub/icons", script: "dev", worktree: ROOT })).status,
    ).toBe(202);
    const { servers, started } = await state(base);
    expect(servers.servers).toEqual([expect.objectContaining({ package: "@codenhub/icons", ports: [] })]);
    expect(started).toEqual([expect.objectContaining({ exitedAt: null, package: "@codenhub/icons" })]);

    expect((await post(base, "/api/servers/stop", { pid: servers.servers[0]!.pid })).status).toBe(200);
    // As the app does, it is being stopped, still listed, until its process exits.
    const stopping = await state(base);
    expect(stopping.servers.servers).toHaveLength(1);
    expect(stopping.started).toEqual([expect.objectContaining({ exitedAt: null, isStopped: true })]);
    await vi.waitFor(async () => {
      const after = await state(base);
      expect(after.servers.servers).toEqual([]);
      expect(after.started).toEqual([expect.objectContaining({ exitedAt: expect.any(String), isStopped: true })]);
    });
  });

  it("refuses to stop a server found outside every worktree, in the words hub stop gives", async () => {
    const base = await serve("servers");
    const answer = await post(base, "/api/servers/stop", { pid: 9300 });
    expect(answer.status).toBe(409);
    expect(await answer.text()).toBe(
      "Process 9300 belongs to no worktree of this repository, so `hub stop` leaves it running; stop it from the terminal that started it, or with the system's task manager.",
    );
    expect((await state(base)).servers.servers.map(({ pid }) => pid)).toContain(9300);
  });

  it.each([
    ["/api/runs", { command: "rm", packages: [], worktree: ROOT }, "The app does not run hub rm"],
    ["/api/runs", { command: "test", packages: [], worktree: "/elsewhere" }, "No worktree here has that path."],
    [
      "/api/runs",
      { command: "test", packages: ["@codenhub/nope"], worktree: ROOT },
      "This worktree's hub does not report @codenhub/nope.",
    ],
    ["/api/servers", { package: "@codenhub/error", script: "dev", worktree: ROOT }, "has no dev environment"],
    ["/api/servers/stop", { pid: 1 }, "No server listed here has process ID 1."],
    ["/api/open", { worktree: "/elsewhere" }, "No worktree here has that path."],
  ])("refuses %s with %j", async (path, body, refusal) => {
    const base = await serve();
    const answer = await post(base, path, body);
    expect(answer.status).toBe(409);
    expect(await answer.text()).toContain(refusal);
  });

  it("refuses a run for a package the worktree does not report before one for a busy worktree, as the app does", async () => {
    const base = await serve("running");
    const answer = await post(base, "/api/runs", { command: "lint", packages: ["@codenhub/nope"], worktree: ROOT });
    expect(answer.status).toBe(409);
    expect(await answer.text()).toBe("This worktree's hub does not report @codenhub/nope.");
  });

  it("refuses to start an environment hub already runs in the worktree, naming its process", async () => {
    const base = await serve("servers");
    const answer = await post(base, "/api/servers", { package: "@codenhub/theme", script: "demo", worktree: ROOT });
    expect(answer.status).toBe(409);
    expect(await answer.text()).toBe("@codenhub/theme › demo already runs in this worktree, as process 9103.");
  });

  it("refuses a body that is not a JSON object", async () => {
    const base = await serve();
    expect((await fetch(`${base}/api/runs`, { body: "[]", method: "POST" })).status).toBe(400);
  });

  it("refuses a body that is not what the action names with 400, in the app's words", async () => {
    const base = await serve();
    const answer = await post(base, "/api/servers/stop", { id: "1" });
    expect(answer.status).toBe(400);
    expect(await answer.text()).toBe("Send a JSON body with the process ID to stop.");
  });
});

describe("live pace", () => {
  /** Counts the state changes the events stream sends within a time. */
  function countEvents(base: string, ms: number): Promise<number> {
    return new Promise((resolve, reject) => {
      let text = "";
      const request = get(`${base}/api/events`, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
        });
      });
      request.on("error", reject);
      setTimeout(() => {
        request.destroy();
        resolve(text.split(/event: (?:state|patch)\n/).length - 1);
      }, ms);
    });
  }

  it("sends what changed every tick, once the address asks for it", async () => {
    // A clock that moves, as each tick reads the servers again at a new time.
    const base = await serve("running", () => new Date());
    expect(await countEvents(base, 2 * LIVE_MS + 500)).toBe(1);

    expect(await (await fetch(`${base}/?pace=live`)).text()).toBe("page");
    expect(app.pace()).toBe("live");
    expect(app.scenario()).toBe("running");
    expect(await countEvents(base, 2 * LIVE_MS + 500)).toBeGreaterThanOrEqual(3);
  }, 15_000);

  it("moves the streaming run's steps on, and ends it once each has passed", async () => {
    const base = await serve("running");
    await fetch(`${base}/?pace=live`);
    await vi.waitFor(
      async () => {
        const going = (await state(base)).runs.find(({ id }) => id === "2")!;
        expect(going).toMatchObject({ exitCode: 0, exitedAt: expect.any(String) });
        expect(going.steps.every(({ status }) => status === "passed")).toBe(true);
      },
      { interval: 200, timeout: 4 * LIVE_MS },
    );
  }, 15_000);

  it("lets a starting server listen, with the scenario the same address names", async () => {
    const base = await serve();
    await fetch(`${base}/?scenario=servers&pace=live`);
    expect(app.scenario()).toBe("servers");
    await vi.waitFor(
      async () => {
        const starting = (await state(base)).servers.servers.find(({ pid }) => pid === 9102)!;
        expect(starting.ports.length).toBeGreaterThan(0);
      },
      { interval: 200, timeout: 3 * LIVE_MS },
    );
  }, 15_000);

  it("answers actions after a delay, as the app does while hub works", async () => {
    const base = await serve();
    const timed = async (): Promise<number> => {
      const start = Date.now();
      expect((await post(base, "/api/open", { worktree: ROOT })).status).toBe(202);
      return Date.now() - start;
    };
    expect(await timed()).toBeLessThan(ACTION_DELAY_MS / 2);
    await fetch(`${base}/?pace=live`);
    expect(await timed()).toBeGreaterThanOrEqual(ACTION_DELAY_MS - 50);
  });

  const reading = (current: AppState): boolean[] => [
    ...current.worktrees.map(({ isReading }) => isReading),
    current.servers.isReading,
    current.github.isReading,
    current.registry.isReading,
  ];

  it("shows each listing as read while a refresh works, and answers once it is done", async () => {
    const base = await serve();
    await fetch(`${base}/?pace=live`);
    expect(reading(await state(base)).some(Boolean)).toBe(false);
    const start = Date.now();
    const answered = fetch(`${base}/api/refresh`, { method: "POST" });
    await vi.waitFor(async () => expect(reading(await state(base)).every(Boolean)).toBe(true), { interval: 50 });

    expect((await answered).status).toBe(202);
    expect(Date.now() - start).toBeGreaterThanOrEqual(ACTION_DELAY_MS - 50);
    expect(reading(await state(base)).some(Boolean)).toBe(false);
  });

  it("shows nothing as read once two refreshes asked together are done", async () => {
    const base = await serve();
    await fetch(`${base}/?pace=live`);
    const first = fetch(`${base}/api/refresh`, { method: "POST" });
    await vi.waitFor(async () => expect(reading(await state(base)).every(Boolean)).toBe(true), { interval: 50 });
    await fetch(`${base}/api/refresh`, { method: "POST" });
    await first;

    expect(reading(await state(base)).some(Boolean)).toBe(false);
  });

  it("keeps a server started while one refresh works through a second refresh", async () => {
    const base = await serve();
    await fetch(`${base}/?pace=live`);
    const first = fetch(`${base}/api/refresh`, { method: "POST" });
    await vi.waitFor(async () => expect(reading(await state(base)).every(Boolean)).toBe(true), { interval: 50 });
    const starting = post(base, "/api/servers", { package: "@codenhub/icons", script: "dev", worktree: ROOT });
    await vi.waitFor(async () => expect((await state(base)).started).toHaveLength(1), { interval: 50 });
    const second = fetch(`${base}/api/refresh`, { method: "POST" });

    expect((await state(base)).started).toHaveLength(1);
    await Promise.all([first, second, starting]);
    expect((await state(base)).started).toHaveLength(1);
  });

  it("leaves a listing the scenario shows as read still read once a refresh is done", async () => {
    const base = await serve("reading");
    await fetch(`${base}/?pace=live`);
    await fetch(`${base}/api/refresh`, { method: "POST" });

    expect(reading(await state(base)).every(Boolean)).toBe(true);
  });

  it("refreshes at once, reading nothing, at the instant pace", async () => {
    const base = await serve("reading");
    const before = await state(base);
    const start = Date.now();

    expect((await fetch(`${base}/api/refresh`, { method: "POST" })).status).toBe(202);
    expect(Date.now() - start).toBeLessThan(ACTION_DELAY_MS / 2);
    expect(reading(await state(base))).toEqual(reading(before));
  });

  it("goes back to answering at once when the address asks for it", async () => {
    const base = await serve();
    await fetch(`${base}/?pace=live`);
    await fetch(`${base}/?pace=instant`);
    expect(app.pace()).toBe("instant");
  });

  it("answers a pace it does not know with the ones it has", async () => {
    const base = await serve();
    const answer = await fetch(`${base}/?pace=slow`);
    expect(answer.status).toBe(404);
    expect(await answer.text()).toContain('No pace is named "slow"');
    expect(app.pace()).toBe("instant");
  });
});

describe("on demand", () => {
  it("serves a size record and the commits since a release for a package that has them", async () => {
    const base = await serve("attention");
    const query = (name: string): string => new URLSearchParams({ package: name, worktree: ROOT }).toString();

    const size = await fetch(`${base}/api/packages/size?${query("@codenhub/icons")}`);
    expect(size.status).toBe(200);
    expect(await size.json()).toMatchObject({ entrypoints: { ".": { exports: {}, files: {} } } });
    expect((await fetch(`${base}/api/packages/size?${query("@codenhub/tools")}`)).status).toBe(404);

    const commits = await fetch(`${base}/api/packages/commits?${query("@codenhub/icons")}`);
    expect(await commits.json()).toHaveLength(12);
    expect((await fetch(`${base}/api/packages/commits?${query("@codenhub/tools")}`)).status).toBe(404);
  });

  it("serves the whole release report the state carries the totals of", async () => {
    const base = await serve("release-blocked");
    const query = new URLSearchParams({ package: "@codenhub/styles", worktree: ROOT });
    const report = await fetch(`${base}/api/packages/release?${query}`);
    expect(await report.json()).toMatchObject({ next: { stage: "fix" }, package: "@codenhub/styles" });
    query.set("package", "@codenhub/icons");
    expect((await fetch(`${base}/api/packages/release?${query}`)).status).toBe(404);
  });
});
