// `router.load`, which only a server calls. `createRouter` imports it on first use, so no browser downloads it.
import { RouterError } from "./errors";
import { loadEntry, scriptBody, stateEntry, streamsSlot } from "./hydration-scripts";
import type { Inspector } from "./inspect";
import {
  isSameOrigin,
  type BranchMatch,
  type LoadCache,
  type RenderSnapshot,
  type Run,
  type ScriptWriter,
  type Selection,
  type SlotOutcome,
  type SlotView,
} from "./internal";
import { isNotFound, Redirect } from "./route";
import type { AnyRouter, LoadResult, RouteHooks, RouterLocation, RouterState } from "./types";

type Action = RenderSnapshot["action"];

/** What `router.load` needs from the router that runs it. */
export interface ServerHost {
  readonly inspector: Inspector;
  /** Whether the router handles navigations, which a server render cannot share it with. */
  running(): boolean;
  /** Aborts the previous render, clears the router's state, and makes `run` the current one; returns its load cache. */
  begin(run: Run): LoadCache;
  newRun(url: URL): Run;
  location(url: URL): RouterLocation | null;
  /** The branch the location matches before any guard runs. */
  match(location: RouterLocation | null): BranchMatch;
  /**
   * The branch the URL renders once its guards ran, or their redirect; `null` when a guard's `notFound()` fell
   * through to a branch `admits` refuses, before any of that branch's guards ran.
   */
  select(
    location: RouterLocation | null,
    run: Run,
    admits?: (found: BranchMatch) => boolean,
  ): Promise<Selection | Redirect | null>;
  act(
    run: Run,
    location: RouterLocation,
    found: BranchMatch,
    form: FormData,
    request: Request,
  ): Promise<Action | Redirect>;
  /** Shows the selected branch, binding its loads in `owner`; returns each level's slot. */
  show(
    location: RouterLocation | null,
    selected: Selection,
    action: Action,
    owner: LoadCache,
    run: Run,
  ): readonly (SlotView | null)[];
  state(): RouterState<AnyRouter>;
  rendered(render: RenderSnapshot): void;
  /** Where a redirect goes, as the browser would be sent there. */
  target(redirect: Redirect): string;
  /** A URL's path, search, and hash. */
  local(url: URL): string;
}

// The base URL a path is resolved against when there is no request.
const LOCAL_ORIGIN = "http://localhost";

let nextStream = 0;

// Attached to each render, so `RouterProvider` writes its scripts without the browser's bundle importing the writers.
const SCRIPTS: ScriptWriter = {
  streams: streamsSlot,
  state: (render, serializer) => scriptBody(stateEntry(render, serializer)),
  load: async (render, slot, serializer) => scriptBody(await loadEntry(render.stream, slot, serializer)),
};

const hooksOf = (level: BranchMatch["levels"][number]): RouteHooks => level.route.options as RouteHooks;

const statusOf = (
  status: LoadResult<AnyRouter>["status"],
  results: readonly (SlotOutcome | null)[],
): LoadResult<AnyRouter>["status"] => {
  for (const outcome of results) {
    if (outcome && !outcome.ok) {
      if (!isNotFound(outcome.error)) {
        return 500;
      }
      if (status !== 500) {
        status = 404;
      }
    }
  }
  return status;
};

// Whether another site sent the submission, as Go's `http.CrossOriginProtection` and SvelteKit's `checkOrigin`
// decide: by `Sec-Fetch-Site` when the browser sent it, else by `Origin`; a request with neither, such as from
// curl or another server, is not a browser's, so no other site's page made it.
const isCrossSite = (request: Request): boolean => {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null) {
    return site !== "same-origin" && site !== "none";
  }
  const origin = request.headers.get("Origin");
  return origin !== null && (origin === "null" || origin !== new URL(request.url).origin);
};

// Whether the route whose `action` would handle a submission to `found` takes one from another site.
const acceptsCrossSite = (found: BranchMatch): boolean => {
  const handler = found.levels.findLast((level) => hooksOf(level).action !== undefined);
  return handler !== undefined && hooksOf(handler).acceptCrossSite === true;
};

export async function serverLoad(
  host: ServerHost,
  path: URL | string,
  request?: Request,
): Promise<LoadResult<AnyRouter>> {
  if (host.running()) {
    throw new RouterError("router.running", "Cannot load a server render while handling navigations.");
  }
  const { inspector } = host;
  const url = new URL(path, request?.url ?? LOCAL_ORIGIN);
  const run = host.newRun(url);
  const { signal } = run;
  const owner = host.begin(run);
  const disconnect = () => {
    owner.clear();
    request?.signal.removeEventListener("abort", run.abort);
  };
  signal.addEventListener("abort", disconnect, { once: true });
  request?.signal.addEventListener("abort", run.abort, { once: true });
  if (request?.signal.aborted) {
    run.abort();
  }
  signal.throwIfAborted();
  const location = host.location(url);
  const submission = request !== undefined && request.method !== "GET" && request.method !== "HEAD";
  if (inspector.has()) {
    inspector.emit({
      type: "navigation-start",
      url: url.href,
      navigationType: "load",
      formData: submission,
      navigation: run.id,
    });
  }
  const redirected = (redirect: Redirect): LoadResult<AnyRouter> => {
    const target = host.target(redirect);
    // A URL on the app's origin is written as a path, as a pattern redirect is: behind a proxy, the request's
    // origin is the address the server listens on, not the one the browser used.
    const written = redirect.to instanceof URL && isSameOrigin(redirect.to, url) ? host.local(redirect.to) : target;
    const status = submission ? 303 : 302;
    if (inspector.has()) {
      inspector.emit({ type: "navigation-redirect", navigation: run.id, from: url.href, to: target });
    }
    return { state: host.state(), status, settled: Promise.resolve(status), redirect: written };
  };
  const blocked = (): LoadResult<AnyRouter> => {
    if (inspector.has()) {
      inspector.emit({ type: "navigation-cancel", navigation: run.id, url: url.href, reason: "blocked" });
    }
    return { state: host.state(), status: 403, settled: Promise.resolve(403), redirect: null };
  };
  const crossSite = submission && isCrossSite(request);
  if (crossSite && !acceptsCrossSite(host.match(location))) {
    return blocked();
  }
  try {
    // A guard's `notFound()` can fall through to a branch whose action never accepted posts from other sites.
    const selected = await host.select(location, run, crossSite ? acceptsCrossSite : undefined);
    signal.throwIfAborted();
    if (selected === null) {
      return blocked();
    }
    if (selected instanceof Redirect) {
      return redirected(selected);
    }
    const leaf = selected.found.levels.at(-1);
    let status: LoadResult<AnyRouter>["status"] = !leaf || hooksOf(leaf).notFound ? 404 : 200;
    let action: Action = null;
    if (submission && location) {
      if (!selected.found.levels.some((level) => hooksOf(level).action !== undefined)) {
        // A page that does not exist stays a 404, whatever the method.
        if (status !== 404) {
          status = 405;
        }
      } else {
        let form: FormData | null;
        try {
          form = await request.formData();
        } catch {
          form = null;
        }
        signal.throwIfAborted();
        if (!form) {
          status = 415;
        } else {
          const result = await host.act(run, location, selected.found, form, request);
          signal.throwIfAborted();
          if (result instanceof Redirect) {
            return redirected(result);
          }
          action = result;
          status = statusOf(status, [action?.outcome ?? null]);
        }
      }
    }
    const slots = host.show(location, selected, action, owner, run);
    const state = host.state();
    const results = slots.filter((slot) => slot !== null);
    status = statusOf(status, [
      // A search function that throws fails the render of its level and every level below it, as a `load` would.
      ...state.matches.map((match): SlotOutcome | null => {
        try {
          void match.search;
          return null;
        } catch (error) {
          return { ok: false, error };
        }
      }),
      ...results.map((slot) => (slot.isPromise() ? null : slot.outcome())),
    ]);
    // A client that disconnected reads no more, and a load that ignores its signal would hold the router forever.
    const aborted = new Promise<LoadResult<AnyRouter>["status"]>((resolve) => {
      signal.addEventListener("abort", () => resolve(status), { once: true });
    });
    const settled = Promise.race([
      (async () => statusOf(status, await Promise.all(results.map((slot) => slot.settled()))))(),
      aborted,
    ]);
    host.rendered({
      stream: String(++nextStream),
      href: url.href,
      state,
      slots,
      guards: selected.book,
      action,
      levels: selected.found.levels.map((level) => level.id),
      skip: selected.skip,
      signal,
      scripts: SCRIPTS,
    });
    if (inspector.has()) {
      inspector.emit({ type: "navigation-commit", url: url.href, kind: undefined, navigation: run.id });
    }
    return { state, status, settled, redirect: null };
  } catch (error) {
    if (inspector.has()) {
      inspector.emit({
        type: "navigation-cancel",
        navigation: run.id,
        url: url.href,
        reason: signal.aborted ? "superseded" : "error",
        error,
      });
    }
    throw error;
  }
}
