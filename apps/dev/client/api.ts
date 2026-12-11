import type { SizeRecord, UnreleasedCommit } from "../shared/types.ts";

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

/** What the app answered a request that starts or stops something; a refusal is its own words, to show as they are. */
export type ActResult = { ok: true } | { ok: false; refusal: string };

export type RefreshResult = "accepted" | "refused" | "unreachable";

export interface Api {
  act: (path: string, body: unknown) => Promise<ActResult>;
  refresh: () => Promise<RefreshResult>;
  /** The whole size record, or why the app has none. */
  sizeRecord: (worktree: string, name: string) => Promise<SizeRecord | string>;
  /** The commits since the package's release, or `null` when that worktree's hub does not list them; rejects when the app cannot be reached. */
  commits: (worktree: string, name: string) => Promise<UnreleasedCommit[] | null>;
}

export function createApi({ fetch, token }: { fetch: Fetch; token: string | null }): Api {
  const packageQuery = (worktree: string, name: string): string =>
    new URLSearchParams({ package: name, worktree }).toString();

  return {
    act: async (path, body) => {
      try {
        const answer = await fetch(path, {
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", "x-codenhub-token": token ?? "" },
          method: "POST",
        });
        return answer.ok ? { ok: true } : { ok: false, refusal: await answer.text() };
      } catch {
        return { ok: false, refusal: UNREACHABLE };
      }
    },
    commits: async (worktree, name) => {
      const answer = await fetch(`/api/packages/commits?${packageQuery(worktree, name)}`);
      return answer.ok ? ((await answer.json()) as UnreleasedCommit[]) : null;
    },
    refresh: async () => {
      try {
        const answer = await fetch("/api/refresh", { method: "POST" });
        return answer.ok ? "accepted" : "refused";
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
