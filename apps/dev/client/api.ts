import type {
  ActionPath,
  ActionRequests,
  OpenRequest,
  SizeRecord,
  StartRunRequest,
  StartServerRequest,
  StopRunRequest,
  StopServerRequest,
  UnreleasedCommit,
} from "../shared/types.ts";

// The page's requests to the app, apart from the DOM: the view decides how an answer shows.

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The token the app printed in its address, which every request that stops or starts something carries.
 * Kept so a reload or a link opened later still has it; taken out of the address so it is not shared with it.
 */
const TOKEN_KEY = "codenhub-dev-token";

const UNREACHABLE = "The app could not be reached.";

export interface TokenSources {
  location: Pick<Location, "search" | "pathname" | "hash">;
  history: Pick<History, "replaceState">;
  storage: Pick<Storage, "getItem" | "setItem">;
}

export function readToken({ history, location, storage }: TokenSources): string | null {
  const fromAddress = new URLSearchParams(location.search).get("token");
  if (fromAddress !== null) {
    history.replaceState(null, "", location.pathname + location.hash);
    try {
      storage.setItem(TOKEN_KEY, fromAddress);
    } catch {
      // Storage may be blocked; the token still works until the page reloads.
    }
    return fromAddress;
  }
  try {
    return storage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Why the app did not act: the page's token is not this start's (`token`), so the page must be opened from
 * the address the app printed; the request did not come from the app's own page (`origin`); the app refused
 * what was asked, or failed doing it (`refused`); or it could not be reached (`unreachable`).
 */
export type RefusalReason = "token" | "origin" | "refused" | "unreachable";

/**
 * What the app answered a request that starts or stops something; a refusal is its own words, to show as
 * they are, and why, for the view to act on without reading them.
 */
export type ActResult = { ok: true } | { ok: false; reason: RefusalReason; refusal: string };

/**
 * What the app answered a refresh: done, refused because the request did not come from its own page
 * (`origin`), failed reading (`failed`), or not reached.
 */
export type RefreshResult = "accepted" | "origin" | "failed" | "unreachable";

function reasonOf(status: number): RefusalReason {
  return status === 401 ? "token" : status === 403 ? "origin" : "refused";
}

export interface Api {
  /** Starts a package's environment in a worktree. */
  startServer: (request: StartServerRequest) => Promise<ActResult>;
  /** Stops a server the server list shows. */
  stopServer: (request: StopServerRequest) => Promise<ActResult>;
  /** Runs a check, or the release readiness report, in a worktree. */
  startRun: (request: StartRunRequest) => Promise<ActResult>;
  /** Stops a run the app started. */
  stopRun: (request: StopRunRequest) => Promise<ActResult>;
  /** Opens a worktree in the editor. */
  open: (request: OpenRequest) => Promise<ActResult>;
  refresh: () => Promise<RefreshResult>;
  /** The whole size record, or why the app has none. */
  sizeRecord: (worktree: string, name: string) => Promise<SizeRecord | string>;
  /** The commits since the package's release, or `null` when that worktree's hub does not list them; rejects when the app cannot be reached. */
  commits: (worktree: string, name: string) => Promise<UnreleasedCommit[] | null>;
}

export function createApi({ fetch, token }: { fetch: Fetch; token: string | null }): Api {
  const packageQuery = (worktree: string, name: string): string =>
    new URLSearchParams({ package: name, worktree }).toString();

  /** Sends what starts or stops something, with the token, as the body its address takes. */
  const act = async <Path extends ActionPath>(path: Path, body: ActionRequests[Path]): Promise<ActResult> => {
    try {
      const answer = await fetch(path, {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", "x-codenhub-token": token ?? "" },
        method: "POST",
      });
      return answer.ok ? { ok: true } : { ok: false, reason: reasonOf(answer.status), refusal: await answer.text() };
    } catch {
      return { ok: false, reason: "unreachable", refusal: UNREACHABLE };
    }
  };

  return {
    open: (request) => act("/api/open", request),
    startRun: (request) => act("/api/runs", request),
    startServer: (request) => act("/api/servers", request),
    stopRun: (request) => act("/api/runs/stop", request),
    stopServer: (request) => act("/api/servers/stop", request),
    commits: async (worktree, name) => {
      const answer = await fetch(`/api/packages/commits?${packageQuery(worktree, name)}`);
      return answer.ok ? ((await answer.json()) as UnreleasedCommit[]) : null;
    },
    refresh: async () => {
      try {
        const answer = await fetch("/api/refresh", { method: "POST" });
        return answer.ok ? "accepted" : answer.status === 403 ? "origin" : "failed";
      } catch {
        return "unreachable";
      }
    },
    sizeRecord: async (worktree, name) => {
      try {
        const answer = await fetch(`/api/packages/size?${packageQuery(worktree, name)}`);
        return answer.ok ? ((await answer.json()) as SizeRecord) : await answer.text();
      } catch {
        return UNREACHABLE;
      }
    },
  };
}
