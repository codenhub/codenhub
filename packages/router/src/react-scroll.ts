// useScrollRestoration: saving and restoring the scroll position of an element other than the window.
import { useCallback, useEffect, useLayoutEffect, useRef, type RefCallback } from "react";

import { useRouterContext, useViewContext } from "./react-context";
import type { AnyRouter } from "./types";

const STORAGE_KEY = "@codenhub/router:scroll";
// The most positions kept, in memory and in `sessionStorage`, newest last: oldest entries' panes are forgotten first.
const MAX_POSITIONS = 200;

type Position = readonly [left: number, top: number];

// A replacement can mount a new pane that never saw the entry's previous pathname. Keep it alongside the
// position in memory. Only the coordinates belong in sessionStorage.
interface Saved {
  readonly position: Position;
  readonly pathname?: string;
}

// What the element showed: the history entry and the page, as the rendered location says.
interface View {
  readonly key: string;
  readonly pathname: string;
}

interface Pane {
  element: HTMLElement | null;
  // The element whose position was set for `view`, so a new element is restored once, as it attaches.
  restored: HTMLElement | null;
  view: View | undefined;
}

// Positions are per router, as separate memory navigations can both hold an entry with the key "0".
const positions = new WeakMap<AnyRouter, Map<string, Saved>>();
// The pane registered for each id, per router; the last one registered wins.
const registered = new WeakMap<AnyRouter, Map<string, Pane>>();

const slot = (key: string, id: string): string => JSON.stringify([key, id]);

const isPosition = (value: unknown): value is Position =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((part) => typeof part === "number" && Number.isFinite(part));

// What an earlier document of this tab saved. Storage may be unavailable, full, or hold anything.
const readStorage = (): Map<string, Saved> => {
  const map = new Map<string, Saved>();
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed === "object" && parsed !== null) {
      for (const [name, value] of Object.entries(parsed)) {
        if (isPosition(value)) {
          map.set(name, { position: value });
        }
      }
    }
  } catch {
    // Without storage the positions live in memory only.
  }
  return map;
};

const positionsOf = (router: AnyRouter): Map<string, Saved> => {
  let map = positions.get(router);
  if (map === undefined) {
    map = readStorage();
    positions.set(router, map);
  }
  return map;
};

const remember = (router: AnyRouter, view: View, id: string, position: Position): void => {
  const map = positionsOf(router);
  const name = slot(view.key, id);
  // Re-inserted, so the entries the user touched last are the last to go.
  map.delete(name);
  map.set(name, { position, pathname: view.pathname });
  for (const oldest of map.keys()) {
    if (map.size <= MAX_POSITIONS) {
      break;
    }
    map.delete(oldest);
  }
};

const persist = (router: AnyRouter): void => {
  try {
    const entries = Array.from(positionsOf(router), ([name, saved]) => [name, saved.position]);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Without storage the positions live in memory only.
  }
};

const place = (element: HTMLElement, [left, top]: Position): void => {
  element.scrollLeft = left;
  element.scrollTop = top;
};

// Moves the element to where `view` left it, once `view` is rendered; `previous` is what the element showed before,
// `undefined` for an element that has just mounted.
const restore = (router: AnyRouter, id: string, element: HTMLElement, view: View, previous: View | undefined): void => {
  const saved = view.key === "" ? undefined : positionsOf(router).get(slot(view.key, id));
  if (
    (previous?.key === view.key && previous.pathname !== view.pathname) ||
    (saved?.pathname !== undefined && saved.pathname !== view.pathname)
  ) {
    // A replace keeps the key but shows another page, so what the key held is not this page's.
    place(element, [0, 0]);
    if (view.key !== "") {
      remember(router, view, id, [0, 0]);
    }
  } else if (previous === undefined || previous.key !== view.key) {
    // A new entry has nothing saved: a push to another page starts at the top, and one that only changes the
    // query keeps the position. Back and Forward find what the entry held when it was left.
    if (saved !== undefined) {
      place(element, saved.position);
    } else if (previous !== undefined && previous.pathname !== view.pathname) {
      place(element, [0, 0]);
    }
  }
};

/**
 * Saves and restores the scroll position of a scrolling element other than the window, such as a sidebar or a
 * pane, per history entry: Back, Forward, and reloading the document restore it, a new page resets it, and a change
 * of only the query keeps it. The browser restores the window's own scroll.
 *
 * Positions are saved when a navigation starts and when the page is hidden, in memory and in `sessionStorage`, up
 * to the newest 200. Content that fills the element only after it mounts, such as after a `load` settles, is
 * not there yet when the position is restored, so a position beyond it is clamped by the browser. When two mounted
 * elements use one `id`, the last one registered is the one saved and restored, and `console.warn` names the id.
 *
 * @example
 * ```tsx
 * <main ref={useScrollRestoration("main")}>...</main>
 * ```
 *
 * @param id - Names the element among those saved, the same on every page that renders it.
 * @returns A ref callback for the element.
 * @throws {RouterError} `router.missing_provider` outside `RouterProvider`.
 */
export function useScrollRestoration(id: string): RefCallback<HTMLElement> {
  const router = useRouterContext("useScrollRestoration()");
  const location = useViewContext("useScrollRestoration()")?.location;
  // A location that is not a history entry's, such as a server's, has no key, so nothing is saved for it.
  const key = location?.key ?? "";
  const pathname = location?.pathname ?? "";
  const pane = useRef<Pane>({ element: null, restored: null, view: undefined });

  const attach = useCallback<RefCallback<HTMLElement>>(
    (element) => {
      const current = pane.current;
      if (element === null) {
        return;
      }
      current.element = element;
      let panes = registered.get(router);
      if (panes === undefined) {
        panes = new Map();
        registered.set(router, panes);
      }
      const other = panes.get(id);
      if (other !== undefined && other !== current) {
        console.warn(
          `@codenhub/router: useScrollRestoration("${id}") is used by two elements at once; the last one is restored.`,
        );
      }
      panes.set(id, current);
      // Before the first layout effect there is no view, and that effect restores.
      if (current.view !== undefined) {
        current.restored = element;
        restore(router, id, element, current.view, undefined);
      }
      return () => {
        current.element = null;
        current.restored = null;
        if (registered.get(router)?.get(id) === current) {
          registered.get(router)?.delete(id);
        }
      };
    },
    [router, id],
  );

  // Once the rendered page is on screen, the element goes to where this entry left it.
  useLayoutEffect(() => {
    const current = pane.current;
    const previous = current.view;
    const view = { key, pathname };
    current.view = view;
    const { element } = current;
    if (element === null || registered.get(router)?.get(id) !== current) {
      return;
    }
    if (current.restored !== element) {
      current.restored = element;
      restore(router, id, element, view, undefined);
    } else if (previous !== undefined) {
      restore(router, id, element, view, previous);
    }
  }, [router, id, key, pathname]);

  // Saved when a navigation starts, while the element still shows the page the user is leaving, and when the page
  // goes away. A listener of the router, not a context, so scrolling renders nothing.
  useEffect(() => {
    const save = (): void => {
      const { element, view } = pane.current;
      if (
        element !== null &&
        view !== undefined &&
        view.key !== "" &&
        registered.get(router)?.get(id) === pane.current
      ) {
        remember(router, view, id, [element.scrollLeft, element.scrollTop]);
      }
    };
    const stop = router.subscribe((state) => {
      if (state.pending !== null) {
        save();
      }
    });
    const hide = (): void => {
      save();
      persist(router);
    };
    window.addEventListener("pagehide", hide);
    return () => {
      stop();
      window.removeEventListener("pagehide", hide);
    };
  }, [router, id]);

  return attach;
}
