/** A view of the hub. */
export type View =
  | { name: "overview" }
  | { name: "packages" }
  | { name: "package"; package: string }
  | { name: "github" }
  | { name: "servers" }
  | { name: "output"; id: string }
  | { name: "runs" }
  | { name: "run"; id: string };

/** What the address names: a view, seen from one worktree; `null` is the main checkout. */
export interface Route {
  view: View;
  worktree: string | null;
}

/**
 * Reads a route from `location.hash`, as in `#/packages/%40codenhub%2Fstyles?wt=C%3A%2Frepo`.
 * Anything unrecognized is the overview, so an old or mistyped address still opens the app.
 */
export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?", 2);
  const worktree = new URLSearchParams(query).get("wt");
  const segments = path.split("/").filter((segment) => segment !== "");
  let view: View = { name: "overview" };
  if (segments[0] === "packages" && segments.length === 1) {
    view = { name: "packages" };
  } else if (segments[0] === "packages" && segments.length === 2) {
    try {
      view = { name: "package", package: decodeURIComponent(segments[1]!) };
    } catch {
      view = { name: "packages" };
    }
  } else if (segments[0] === "servers" && segments.length === 2) {
    view = { name: "output", id: segments[1]! };
  } else if (segments[0] === "runs" && segments.length === 2) {
    view = { name: "run", id: segments[1]! };
  } else if (
    (segments[0] === "github" || segments[0] === "servers" || segments[0] === "runs") &&
    segments.length === 1
  ) {
    view = { name: segments[0] };
  }
  return { view, worktree: worktree === "" ? null : worktree };
}

/** The address of a view, seen from a worktree; `null` leaves the worktree out, which means the main checkout. */
export function routeHref(view: View, worktree: string | null): string {
  const path =
    view.name === "overview"
      ? "/"
      : view.name === "package"
        ? `/packages/${encodeURIComponent(view.package)}`
        : view.name === "output"
          ? `/servers/${encodeURIComponent(view.id)}`
          : view.name === "run"
            ? `/runs/${encodeURIComponent(view.id)}`
            : `/${view.name}`;
  return `#${path}${worktree === null ? "" : `?${new URLSearchParams({ wt: worktree })}`}`;
}
