import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { grantSlots, type SlotClaim, type SlotOptions, withMachineSlots, withSlotHolder } from "./machine-slots.ts";

const STARTED_AT = "2026-12-01T10:00:00.000Z";
const CAPACITY = 8;

let lastId = 0;

function claim(run: number, wanted: number, held = 0): SlotClaim {
  lastId += 1;
  return { command: `hub test in /run-${run}`, held, id: lastId, pid: run, startedAt: STARTED_AT, wanted };
}

describe("grantSlots", () => {
  it("gives a run that is alone what it asks for, past the capacity too", () => {
    const waiting = claim(1, 2);

    expect(grantSlots([claim(1, 6, 6), claim(1, 2, 2), waiting], waiting, CAPACITY)).toBe(2);
  });

  it("gives competing runs no more than an equal part each", () => {
    const first = claim(1, 8);
    const second = claim(2, 8);

    expect(grantSlots([first, second], first, CAPACITY)).toBe(4);
    expect(grantSlots([first, second], second, CAPACITY)).toBe(4);
  });

  it("gives a claim that wants less than its part only what it wants", () => {
    const waiting = claim(1, 2);

    expect(grantSlots([waiting, claim(2, 8, 4)], waiting, CAPACITY)).toBe(2);
  });

  it("keeps a claim waiting until its part is free", () => {
    const waiting = claim(2, 8);

    expect(grantSlots([claim(1, 5, 5), waiting], waiting, CAPACITY)).toBe(0);
    expect(grantSlots([claim(1, 4, 4), waiting], waiting, CAPACITY)).toBe(4);
  });

  it("serves the run that holds least before one that asked first", () => {
    const busy = claim(1, 2);
    const idle = claim(2, 2);
    const claims = [claim(1, 6, 6), busy, idle];

    expect(grantSlots(claims, busy, CAPACITY)).toBe(0);
    expect(grantSlots(claims, idle, CAPACITY)).toBe(2);
  });

  it("serves runs that hold the same in the order they asked", () => {
    const first = claim(1, 2);
    const second = claim(2, 2);
    const claims = [claim(3, 6, 6), first, second];

    expect(grantSlots(claims, first, CAPACITY)).toBe(2);
    expect(grantSlots(claims, second, CAPACITY)).toBe(0);
  });

  it("does not let a small claim pass a larger one that is still waiting", () => {
    const large = claim(1, 4);
    const small = claim(2, 1);
    const claims = [claim(3, 7, 7), large, small];

    expect(grantSlots(claims, large, CAPACITY)).toBe(0);
    expect(grantSlots(claims, small, CAPACITY)).toBe(0);
  });

  it("always lets one run work, however many compete for however little", () => {
    const first = claim(1, 2);
    const second = claim(2, 2);

    expect(grantSlots([first, second], first, 1)).toBe(1);
    expect(grantSlots([first, second], second, 1)).toBe(0);
  });
});

describe("withMachineSlots", () => {
  let directory: string;
  let file: string;
  let notices: string[];

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "hub-machine-slots-"));
    file = join(directory, "slots", "machine-slots.json");
    notices = [];
    // This suite may itself run under a `hub test` that holds slots.
    vi.stubEnv("CODENHUB_MACHINE_SLOTS", undefined);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { force: true, recursive: true });
  });

  // Runs that share this process ID and differ by the time they started, since both have to be alive.
  function options(startedAt: string, command = "hub test"): SlotOptions {
    return {
      capacity: CAPACITY,
      file,
      findProcess: async (pid) => ({ command: "node", pid, ppid: 1, startedAt: 0 }),
      notify: (message) => notices.push(message),
      pollMs: 5,
      run: { command, pid: process.pid, startedAt },
    };
  }

  function readClaims(): SlotClaim[] {
    return (JSON.parse(readFileSync(file, "utf8")) as { claims: SlotClaim[] }).claims;
  }

  function gate(): { open: () => void; opened: Promise<void> } {
    const { promise, resolve } = Promise.withResolvers<void>();
    return { open: resolve, opened: promise };
  }

  it("holds the slots while the work runs, and gives them back after", async () => {
    const result = await withMachineSlots(
      { root: "/a", wanted: 3 },
      async (slots) => ({ claims: readClaims(), slots }),
      options(STARTED_AT),
    );

    expect(result.slots).toBe(3);
    expect(result.claims).toMatchObject([{ held: 3, pid: process.pid, wanted: 3 }]);
    expect(readClaims()).toEqual([]);
  });

  it("gives them back when the work throws", async () => {
    await expect(
      withMachineSlots({ root: "/a", wanted: 3 }, async () => Promise.reject(new Error("broken")), options(STARTED_AT)),
    ).rejects.toThrow("broken");

    expect(readClaims()).toEqual([]);
  });

  it("makes a second run wait for the first, saying once which, and then work", async () => {
    const first = gate();
    const started = gate();
    const holder = withMachineSlots(
      { root: "/a", wanted: 8 },
      async () => {
        started.open();
        await first.opened;
      },
      options(STARTED_AT, "hub test in /a"),
    );
    await started.opened;
    const work = vi.fn(async (slots: number) => slots);
    const waiting = withMachineSlots({ root: "/b", wanted: 8 }, work, options("2026-12-01T11:00:00.000Z"));

    await vi.waitFor(() => expect(notices).not.toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notices).toEqual([`Waiting for a share of this machine, in use by pid ${process.pid}, \`hub test in /a\`.`]);
    expect(work).not.toHaveBeenCalled();

    first.open();
    await holder;
    // The first run is gone, so the second is alone and gets everything.
    await expect(waiting).resolves.toBe(8);
  });

  it("says nothing when a run at work on one package waits for the next", async () => {
    const other = gate();
    const own = gate();
    const second = "2026-12-01T11:00:00.000Z";
    const runs = [
      withMachineSlots({ root: "/b", wanted: 4 }, async () => own.opened, options(second)),
      withMachineSlots({ root: "/a", wanted: 4 }, async () => other.opened, options(STARTED_AT)),
    ];
    await vi.waitFor(() => expect(readClaims().filter(({ held }) => held > 0)).toHaveLength(2));
    const next = withMachineSlots({ root: "/b", wanted: 4 }, async (slots) => slots, options(second));
    await vi.waitFor(() => expect(readClaims()).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notices).toEqual([]);

    other.open();
    own.open();
    await Promise.all(runs);
    await expect(next).resolves.toBe(4);
  });

  it("ignores the claims of a run that was killed", async () => {
    const { pid } = spawnSync(process.execPath, ["--version"]);
    await withMachineSlots({ root: "/a", wanted: 1 }, async () => {}, options(STARTED_AT));
    await writeFile(file, JSON.stringify({ claims: [{ ...claim(pid, 8, 8) }], version: 1 }));

    await expect(
      withMachineSlots({ root: "/a", wanted: 8 }, async (slots) => slots, options(STARTED_AT)),
    ).resolves.toBe(8);
    expect(readClaims()).toEqual([]);
  });

  it("ignores the claims of a run whose process ID a later process took", async () => {
    await withMachineSlots({ root: "/a", wanted: 1 }, async () => {}, options(STARTED_AT));
    await writeFile(file, JSON.stringify({ claims: [claim(process.pid, 8, 8)], version: 1 }));
    const later = Date.parse(STARTED_AT) + 60_000;

    await expect(
      withMachineSlots({ root: "/a", wanted: 8 }, async (slots) => slots, {
        ...options("2026-12-01T11:00:00.000Z"),
        findProcess: async (pid) => ({ command: "node", pid, ppid: 1, startedAt: later }),
      }),
    ).resolves.toBe(8);
    expect(notices).toEqual([]);
  });

  it.each(["", "{", "[]", '{"claims":[{"pid":1}]}'])("works past a damaged claims file: %j", async (contents) => {
    await withMachineSlots({ root: "/a", wanted: 1 }, async () => {}, options(STARTED_AT));
    await writeFile(file, contents);

    await expect(
      withMachineSlots({ root: "/a", wanted: 2 }, async (slots) => slots, options(STARTED_AT)),
    ).resolves.toBe(2);
  });

  it("does not wait or claim inside a run that holds slots", async () => {
    vi.stubEnv("CODENHUB_MACHINE_SLOTS", `${process.pid}@${STARTED_AT}`);

    await expect(
      withMachineSlots({ root: "/a", wanted: 5 }, async (slots) => slots, options(STARTED_AT)),
    ).resolves.toBe(5);
    expect(() => readClaims()).toThrow("ENOENT");
  });

  it("names the holder to a command, keeping the outermost one", () => {
    const command = { args: [], command: "vitest", cwd: "/a" };

    expect(withSlotHolder({ ...command, env: { A: "1" } }).env).toEqual({
      A: "1",
      CODENHUB_MACHINE_SLOTS: expect.stringMatching(new RegExp(`^${process.pid}@`)),
    });
    expect(withSlotHolder({ ...command, env: { CODENHUB_MACHINE_SLOTS: "1@x" } }).env).toEqual({
      CODENHUB_MACHINE_SLOTS: "1@x",
    });
  });
});
