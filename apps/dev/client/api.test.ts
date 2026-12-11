import { describe, expect, it } from "vitest";

import type { SizeRecord, UnreleasedCommit } from "../shared/types.ts";
import { createApi, readToken, type Fetch } from "./api.ts";

/** Storage as `localStorage` behaves, or throwing on every call, as it does when the browser blocks it. */
function storage(entries: Record<string, string> = {}, isBlocked = false) {
  const items = new Map(Object.entries(entries));
  return {
    getItem: (key: string): string | null => {
      if (isBlocked) {
        throw new DOMException("blocked", "SecurityError");
      }
      return items.get(key) ?? null;
    },
    items,
    setItem: (key: string, value: string): void => {
      if (isBlocked) {
        throw new DOMException("blocked", "SecurityError");
      }
      items.set(key, value);
    },
  };
}

function address(search: string, hash = "") {
  const replaced: string[] = [];
  return {
    history: { replaceState: (_data: unknown, _unused: string, url: string) => void replaced.push(url) },
    location: { hash, pathname: "/", search },
    replaced,
  };
}

describe("readToken", () => {
  it("takes the token out of the address, keeping the view in the hash, and keeps it for a reload", () => {
    const { history, location, replaced } = address("?token=abc", "#/runs");
    const kept = storage();
    expect(readToken({ history, location, storage: kept })).toBe("abc");
    expect(replaced).toEqual(["/#/runs"]);
    expect(kept.items.get("codenhub-dev-token")).toBe("abc");
  });

  it("still answers the token from the address when storage is blocked", () => {
    const { history, location, replaced } = address("?token=abc");
    expect(readToken({ history, location, storage: storage({}, true) })).toBe("abc");
    expect(replaced).toEqual(["/"]);
  });

  it("reads the kept token when the address carries none, leaving the address alone", () => {
    const { history, location, replaced } = address("", "#/");
    expect(readToken({ history, location, storage: storage({ "codenhub-dev-token": "kept" }) })).toBe("kept");
    expect(replaced).toEqual([]);
  });

  it("has no token when the address carries none and storage is blocked or empty", () => {
    const { history, location } = address("");
    expect(readToken({ history, location, storage: storage({}, true) })).toBeNull();
    expect(readToken({ history, location, storage: storage() })).toBeNull();
  });
});

/** A fetch that records each request and answers with `respond`. */
function fetchWith(respond: (url: string) => Response | Promise<Response>) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const fetch: Fetch = async (url, init) => {
    requests.push({ init, url });
    return respond(url);
  };
  return { fetch, requests };
}

const unreachable: Fetch = async () => {
  throw new TypeError("Failed to fetch");
};

describe("actions", () => {
  it("posts the body as JSON with the token", async () => {
    const { fetch, requests } = fetchWith(() => new Response("", { status: 202 }));
    expect(await createApi({ fetch, token: "abc" }).stopRun({ id: "7" })).toEqual({ ok: true });
    expect(requests).toEqual([
      {
        init: {
          body: '{"id":"7"}',
          headers: { "content-type": "application/json", "x-codenhub-token": "abc" },
          method: "POST",
        },
        url: "/api/runs/stop",
      },
    ]);
  });

  it("posts each action to its own address, with the body its type names", async () => {
    const { fetch, requests } = fetchWith(() => new Response("", { status: 202 }));
    const api = createApi({ fetch, token: "abc" });
    await api.startServer({ package: "a", script: "dev", worktree: "/repo" });
    await api.stopServer({ pid: 42 });
    await api.startRun({ command: "test", packages: ["a", "b"], worktree: "/repo" });
    await api.open({ worktree: "/repo" });
    // @ts-expect-error -- a server is stopped by its process ID, which the app would refuse anything else for
    await api.stopServer({ id: "42" });

    expect(requests.map(({ init, url }) => `${url} ${String(init?.body)}`)).toEqual([
      '/api/servers {"package":"a","script":"dev","worktree":"/repo"}',
      '/api/servers/stop {"pid":42}',
      '/api/runs {"command":"test","packages":["a","b"],"worktree":"/repo"}',
      '/api/open {"worktree":"/repo"}',
      '/api/servers/stop {"id":"42"}',
    ]);
  });

  it("sends an empty token when the page has none, so the app answers why", async () => {
    const { fetch, requests } = fetchWith(() => new Response("", { status: 202 }));
    await createApi({ fetch, token: null }).open({ worktree: "/repo" });
    expect(requests[0]?.init?.headers).toEqual({ "content-type": "application/json", "x-codenhub-token": "" });
  });

  it.each([
    [401, "token", "Open the app from the address it printed, which carries its token."],
    [403, "origin", "Requests that change something are accepted only from the app's own page."],
    [409, "refused", "A check is already running in that worktree."],
    [400, "refused", "Send a JSON body with the ID of the run to stop."],
    [500, "refused", "Something failed; the terminal running the app says what."],
  ] as const)("answers a %i with the app's own words, and why as %s", async (status, reason, text) => {
    const { fetch } = fetchWith(() => new Response(text, { status }));
    expect(await createApi({ fetch, token: "abc" }).stopRun({ id: "1" })).toEqual({
      ok: false,
      reason,
      refusal: text,
    });
  });

  it("says the app could not be reached when the request fails", async () => {
    expect(await createApi({ fetch: unreachable, token: "abc" }).stopRun({ id: "1" })).toEqual({
      ok: false,
      reason: "unreachable",
      refusal: "The app could not be reached.",
    });
  });
});

describe("refresh", () => {
  it.each([
    [202, "accepted"],
    [403, "origin"],
    [500, "failed"],
  ] as const)("answers a %i as %s", async (status, outcome) => {
    const { fetch, requests } = fetchWith(() => new Response("", { status }));
    expect(await createApi({ fetch, token: null }).refresh()).toBe(outcome);
    expect(requests).toEqual([{ init: { method: "POST" }, url: "/api/refresh" }]);
  });

  it("answers unreachable when the request fails", async () => {
    expect(await createApi({ fetch: unreachable, token: null }).refresh()).toBe("unreachable");
  });
});

const record: SizeRecord = { bundler: "rolldown", entrypoints: { ".": { gzip: 10, minified: 20 } } };

describe("sizeRecord", () => {
  it("asks for the package in the worktree and answers the record", async () => {
    const { fetch, requests } = fetchWith(() => Response.json(record));
    expect(await createApi({ fetch, token: null }).sizeRecord("C:/repo/wt", "@codenhub/error")).toEqual(record);
    expect(requests.map(({ url }) => url)).toEqual([
      "/api/packages/size?package=%40codenhub%2Ferror&worktree=C%3A%2Frepo%2Fwt",
    ]);
  });

  it("answers why when the app has no record", async () => {
    const { fetch } = fetchWith(() => new Response("No size record.", { status: 404 }));
    expect(await createApi({ fetch, token: null }).sizeRecord("/repo", "a")).toBe("No size record.");
  });

  it("answers why when the app cannot be reached", async () => {
    expect(await createApi({ fetch: unreachable, token: null }).sizeRecord("/repo", "a")).toBe(
      "The app could not be reached.",
    );
  });
});

describe("commits", () => {
  const commits: UnreleasedCommit[] = [{ date: "2026-12-09T12:00:00-03:00", hash: "abc", subject: "fix: x" }];

  it("asks for the package in the worktree and answers the list", async () => {
    const { fetch, requests } = fetchWith(() => Response.json(commits));
    expect(await createApi({ fetch, token: null }).commits("/repo", "@codenhub/error")).toEqual(commits);
    expect(requests.map(({ url }) => url)).toEqual([
      "/api/packages/commits?package=%40codenhub%2Ferror&worktree=%2Frepo",
    ]);
  });

  it("answers null when the worktree's hub does not list them", async () => {
    const { fetch } = fetchWith(() => new Response("Not listed.", { status: 404 }));
    expect(await createApi({ fetch, token: null }).commits("/repo", "a")).toBeNull();
  });

  it("rejects when the app cannot be reached, so the caller keeps what it had", async () => {
    await expect(createApi({ fetch: unreachable, token: null }).commits("/repo", "a")).rejects.toThrow(TypeError);
  });
});
