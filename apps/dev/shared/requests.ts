import type { ActionPath, ActionRequests, FollowRequest, OutputRef } from "./types.ts";

// Reads what an action's body names, for the app and for the fake app that stands in for it, so both
// accept and refuse the same bodies.

type Fields = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === "string";

const READERS: { [Path in ActionPath]: (body: Fields) => ActionRequests[Path] | null } = {
  "/api/open": ({ worktree }) => (isText(worktree) ? { worktree } : null),
  "/api/runs": ({ command, packages = [], worktree }) =>
    isText(worktree) && isText(command) && Array.isArray(packages) && packages.every(isText)
      ? { command, packages, worktree }
      : null,
  "/api/runs/stop": ({ id }) => (isText(id) ? { id } : null),
  "/api/servers": ({ package: name, script, worktree }) =>
    isText(worktree) && isText(name) && isText(script) ? { package: name, script, worktree } : null,
  "/api/servers/stop": ({ pid }) => (typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? { pid } : null),
};

/** What the app answers, with 400, a body an action cannot read. */
export const INVALID_REQUEST: Record<ActionPath, string> = {
  "/api/open": "Send a JSON body with the path of the worktree to open.",
  "/api/runs":
    "Send a JSON body with the worktree, the command, and the packages to run it for, or none for all of them.",
  "/api/runs/stop": "Send a JSON body with the ID of the run to stop.",
  "/api/servers": "Send a JSON body with the worktree, package, and script to start.",
  "/api/servers/stop": "Send a JSON body with the process ID to stop.",
};

/**
 * Reads an action's parsed JSON body as the request its address names.
 * @returns The request, with only the fields it names, or `null` when the body does not name them.
 */
export function readActionRequest<Path extends ActionPath>(path: Path, body: unknown): ActionRequests[Path] | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  return READERS[path](body as Fields);
}

/** Whether an address is an action's. */
export function isActionPath(path: string): path is ActionPath {
  return Object.hasOwn(READERS, path);
}

/**
 * Most outputs one events stream follows: a page follows one at a time, and the tabs sharing a stream
 * one each, so this is far more than a maintainer opens, and keeps the work one request sets bounded.
 */
export const MAX_FOLLOWED_OUTPUTS = 32;

/** What the app answers, with 400, a follow request it cannot read. */
export const INVALID_FOLLOW_REQUEST = `Send a JSON body with the stream's ID and up to ${MAX_FOLLOWED_OUTPUTS} outputs to follow, each a kind, runs or servers, and an ID.`;

const readOutput = (value: unknown): OutputRef | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { id, kind } = value as Fields;
  return isText(id) && (kind === "runs" || kind === "servers") ? { id, kind } : null;
};

/**
 * Reads the parsed JSON body of `POST /api/events/follow`.
 * @returns The request, with only the fields it names, or `null` when the body does not name them or
 *   lists more than `MAX_FOLLOWED_OUTPUTS` outputs.
 */
export function readFollowRequest(body: unknown): FollowRequest | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  const { outputs, stream } = body as Fields;
  if (!isText(stream) || !Array.isArray(outputs) || outputs.length > MAX_FOLLOWED_OUTPUTS) {
    return null;
  }
  const read = outputs.map(readOutput);
  return read.every((output) => output !== null) ? { outputs: read, stream } : null;
}
