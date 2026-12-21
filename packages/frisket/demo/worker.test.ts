import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PlaygroundState, TrimResult } from "./trim.ts";
import type { TrimRequest, TrimResponse } from "./worker.ts";

const trim = vi.hoisted(() => vi.fn(async (state: PlaygroundState) => ({ css: state.css }) as TrimResult));

const KEPT = { selectors: [], unjudged: "" };
const explainKept = vi.hoisted(() => vi.fn(async () => ({ selectors: [], unjudged: "" })));

vi.mock("./trim.ts", () => ({ trim }));
vi.mock("./kept.ts", () => ({ explainKept }));

const listeners: ((event: MessageEvent<TrimRequest>) => void)[] = [];
const responses: TrimResponse[] = [];

vi.stubGlobal("addEventListener", (_: string, listener: (event: MessageEvent<TrimRequest>) => void) => {
  listeners.push(listener);
});
vi.stubGlobal("postMessage", (response: TrimResponse) => responses.push(response));
await import("./worker.ts");

function send(id: number): void {
  const state: PlaygroundState = { css: `.a${id} {}`, files: [], keep: "", dropUnreferenced: true, minify: false };

  for (const listener of listeners) {
    listener({ data: { id, state } } as MessageEvent<TrimRequest>);
  }
}

// Past the worker's own wait, whose timer was set before this one.
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

describe("the worker", () => {
  beforeEach(() => {
    trim.mockClear();
    explainKept.mockClear();
    responses.length = 0;
  });

  it("answers a request", async () => {
    send(1);
    await settled();

    expect(responses).toEqual([{ id: 1, ok: true, result: { css: ".a1 {}", kept: KEPT } }]);
  });

  it("builds only the newest of the requests that arrived while it was busy", async () => {
    send(2);
    send(3);
    send(4);
    await settled();

    expect(trim).toHaveBeenCalledTimes(1);
    expect(explainKept).toHaveBeenCalledTimes(1);
    expect(responses).toEqual([{ id: 4, ok: true, result: { css: ".a4 {}", kept: KEPT } }]);
  });
});
