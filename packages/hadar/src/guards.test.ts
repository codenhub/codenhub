import { describe, expect, it, vi } from "vitest";

import { runGuards } from "./guards";
import { createInspector, type InspectEvent } from "./inspect";
import type { GuardBook, HookInputs, RunGuardsInput } from "./internal";
import { compileRoutes } from "./match";
import { notFound, Redirect, route } from "./route";
import type { HookContext } from "./types";

const inputs = (params: Record<string, unknown> = {}, search: object = {}, href = "/", state?: unknown): HookInputs => {
  const url = new URL(href, "https://app.test");
  return {
    params,
    search: () => search,
    location: { url, pathname: url.pathname, hash: url.hash, searchParams: url.searchParams, key: "", state },
  };
};

const branch = (guard: (context: HookContext) => void | Promise<void>, child?: () => void) => {
  const table = compileRoutes([route("/", { guard }, (route) => [route("/child", { guard: child })])]);
  const inspector = createInspector();
  const events: InspectEvent[] = [];
  inspector.add((event) => events.push(event));
  const run = (current: HookInputs, overrides: Partial<RunGuardsInput> = {}) =>
    runGuards({
      levels: table.levels,
      inputsOf: () => current,
      book: null,
      passed: null,
      force: null,
      context: undefined,
      signal: new AbortController().signal,
      navigation: 4,
      inspector,
      ...overrides,
    });
  const pass = async (current: HookInputs): Promise<GuardBook> => {
    const outcome = await run(current);
    if (outcome.type !== "pass") {
      throw new Error("Expected the initial guard to pass.");
    }
    return outcome.book;
  };
  return { events, pass, run };
};

describe("runGuards", () => {
  it("keeps the reads made after an await and checks only those values", async () => {
    const guard = vi.fn(async ({ params, search }: HookContext) => {
      await Promise.resolve();
      void params.id;
      void (search as { page?: unknown }).page;
    });
    const { events, pass, run } = branch(guard);
    const book = await pass(inputs({ id: 2, extra: 1 }, { page: [1], sort: 1 }));
    await run(inputs({ id: 2, extra: 2 }, { page: [1], sort: 2 }), { book });
    expect(guard).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ type: "guard-reuse", level: 0, navigation: 4 });
    await run(inputs({ id: 3, extra: 1 }, { page: [1], sort: 1 }), { book });
    expect(events.at(-2)).toMatchObject({ type: "guard-start", reason: "params", keys: ["id"] });
    await run(inputs({ id: 2, extra: 1 }, { page: [2], sort: 1 }), { book });
    expect(events.at(-2)).toMatchObject({ type: "guard-start", reason: "search", keys: ["page"] });
  });

  it("asks again when keys come or go in an input it took, since `in` and listing keys leave no other trace", async () => {
    const guard = vi.fn(({ search }: HookContext) => {
      void ("filter" in search);
    });
    const { events, pass, run } = branch(guard);
    const book = await pass(inputs({ id: 1 }, { page: 1 }));
    await run(inputs({ id: 2, extra: true }, { page: 2 }), { book });
    expect(guard).toHaveBeenCalledTimes(1);
    await run(inputs({ id: 1 }, { page: 1, filter: undefined }), { book });
    expect(events.at(-2)).toMatchObject({ type: "guard-start", reason: "search", keys: ["filter"] });
    await run(inputs({ id: 1 }, {}), { book });
    expect(events.at(-2)).toMatchObject({ type: "guard-start", reason: "search", keys: ["page"] });
  });

  it("tracks listing keys and distinguishes absent keys from undefined values", async () => {
    const { events, pass, run } = branch(({ params, search }) => {
      Object.keys(params);
      Object.keys(search);
    });
    const book = await pass(inputs());
    expect(book.records[0]?.reads).toMatchObject({ paramKeys: true, searchKeys: true, location: false });
    await run(inputs({ id: undefined }), { book });
    expect(events.at(-2)).toMatchObject({ reason: "params", keys: ["id"] });
    await run(inputs({}, { limit: undefined }), { book });
    expect(events.at(-2)).toMatchObject({ reason: "search", keys: ["limit"] });
  });

  it("compares the query, path and entry state for a location reader", async () => {
    const { events, pass, run } = branch(({ location }) => {
      void location.url;
    });
    const book = await pass(inputs());
    await run(inputs({}, {}, "/?raw=1"), { book });
    expect(events.at(-2)).toMatchObject({ reason: "query" });
    await run(inputs({}, {}, "/next"), { book });
    expect(events.at(-2)).toMatchObject({ reason: "location" });
    await run(inputs({}, {}, "/", 3), { book });
    expect(events.at(-2)).toMatchObject({ reason: "location" });
  });

  it.each(["start", "traverse", "reload", "invalidate", "submit", "refresh", "first"] as const)(
    "forces a new answer on %s",
    async (force) => {
      const guard = vi.fn();
      const { events, pass, run } = branch(guard);
      const book = await pass(inputs());
      expect(events[0]).toMatchObject({ reason: "first" });
      await run(inputs(), { book, force });
      expect(guard).toHaveBeenCalledTimes(2);
      expect(events.at(-2)).toMatchObject({ reason: force });
    },
  );

  it("carries passed parents through a forced rematch only while their inputs hold", async () => {
    const guard = vi.fn(({ params }: HookContext) => {
      void params.id;
    });
    const { run, events } = branch(guard, notFound);
    const result = await run(inputs({ id: 1 }));
    expect(result).toMatchObject({ type: "notFound", levelId: 1, passed: { records: [{ level: 0 }] } });
    expect(events.at(-1)).toMatchObject({ outcome: "notFound" });
    if (result.type === "notFound") {
      await run(inputs({ id: 1 }), { passed: result.passed, force: "submit" });
      await run(inputs({ id: 2 }), { passed: result.passed, force: "submit" });
    }
    expect(guard).toHaveBeenCalledTimes(2);
  });

  it("maps redirects and failures and never asks the child after either", async () => {
    const child = vi.fn();
    const redirect = new Redirect("/login");
    const denied = branch(() => {
      throw redirect;
    }, child);
    expect(await denied.run(inputs())).toEqual({ type: "redirect", redirect });
    expect(denied.events.at(-1)).toMatchObject({ outcome: "redirect" });
    const error = new Error("unavailable");
    const failed = branch(() => Promise.reject(error), child);
    expect(await failed.run(inputs())).toEqual({ type: "error", levelId: 0, error, passed: { records: [] } });
    expect(failed.events.at(-1)).toMatchObject({ outcome: "error", error });
    expect(child).not.toHaveBeenCalled();
  });

  it("names the level whose guard failed and keeps the records of the levels above it", async () => {
    const error = new Error("unavailable");
    const { run } = branch(
      () => {},
      () => {
        throw error;
      },
    );
    expect(await run(inputs())).toMatchObject({
      type: "error",
      levelId: 1,
      error,
      passed: { records: [{ level: 0 }] },
    });
  });

  it("does not enter the next level after cancellation", async () => {
    const controller = new AbortController();
    const child = vi.fn();
    const { run } = branch(() => controller.abort(), child);
    await run(inputs(), { signal: controller.signal });
    expect(child).not.toHaveBeenCalled();
  });
});
