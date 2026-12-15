// Gives plain `<a href>` elements the router's link behavior without a framework.
import { noNavigation } from "./errors";
import { appUrlOf, getLinkState, HOVER_DELAY, linkAttributes, preloadInViewport, type LinkAttributes } from "./link";
import type { AnyRouter } from "./types";

const ATTRIBUTES = ["aria-current", "data-active", "data-pending"] as const;

// What `data-match-search` asks `getLinkState` for; any other value keeps its default.
const MATCH_SEARCH = new Map([
  ["true", true],
  ["false", false],
]);

/**
 * Gives plain `<a href>` elements under `root` the router's link behavior: the `aria-current`, `data-active`, and
 * `data-pending` attributes, and preloading per `data-preload="intent" | "viewport" | "false"`. A link's
 * `data-match-search="true" | "false"` sets whether its query is compared, as `getLinkState`'s `matchSearch` does;
 * without it, the query is compared when the href has one. Clicks are the router's once it is started; this never
 * starts it.
 *
 * @param root - Where the links are. @defaultValue `document`
 * @returns A function that removes the behavior.
 * @throws {RouterError} `router.no_navigation` without a `document`, such as on a server.
 */
export function enhanceLinks(router: AnyRouter, root?: ParentNode & Node): () => void {
  const document = (globalThis as { document?: Document }).document;
  if (document === undefined) {
    throw noNavigation("enhanceLinks() needs a document; call it in the browser.");
  }
  const scope = root ?? document;

  // The link's app URL, or `null` for a link that is not the router's.
  const appUrlOfLink = (anchor: Element): URL | null => {
    const href = anchor.getAttribute("href");
    if (href === null) {
      return null;
    }
    const { location, pending } = router.getState();
    const page = (location ?? pending?.location)?.url ?? new URL(document.baseURI);
    return appUrlOf(router, href, page);
  };

  // Once per href per link, so pointing at a link again does not run its routes' preloads again.
  const preloaded = new WeakMap<Element, Set<string>>();
  const preload = (anchor: Element): void => {
    const href = anchor.getAttribute("href");
    const url = appUrlOfLink(anchor);
    const seen = preloaded.get(anchor) ?? new Set();
    if (href !== null && url !== null && !seen.has(href)) {
      preloaded.set(anchor, seen.add(href));
      router.preload(url);
    }
  };

  // The link an event happened in that preloads on intent, the default.
  const linkAt = (target: EventTarget | null): Element | null => {
    const anchor = target instanceof Element ? target.closest("a[href]") : null;
    return anchor !== null && scope.contains(anchor) && (anchor.getAttribute("data-preload") ?? "intent") === "intent"
      ? anchor
      : null;
  };

  // A mouse passing over a link on its way elsewhere does not preload it: only one that stays on it.
  let hovered: Element | null = null;
  let hovering: ReturnType<typeof setTimeout> | undefined;
  const stopHovering = (): void => {
    clearTimeout(hovering);
    hovered = null;
    hovering = undefined;
  };
  const onPointerOver = (event: Event): void => {
    const anchor = linkAt(event.target);
    if (anchor === null || anchor === hovered) {
      return;
    }
    stopHovering();
    if ((event as PointerEvent).pointerType === "mouse") {
      hovered = anchor;
      hovering = setTimeout(() => {
        stopHovering();
        if (linkAt(anchor) === anchor) {
          preload(anchor);
        }
      }, HOVER_DELAY);
    } else {
      preload(anchor);
    }
  };
  // Moving between the link's own children keeps it hovered.
  const onPointerOut = (event: Event): void => {
    const next = (event as PointerEvent).relatedTarget;
    if (hovered !== null && !(next instanceof Node && hovered.contains(next))) {
      stopHovering();
    }
  };
  const onIntent = (event: Event): void => {
    const anchor = linkAt(event.target);
    if (anchor !== null) {
      preload(anchor);
    }
  };
  const listeners: [string, (event: Event) => void][] = [
    ["pointerover", onPointerOver],
    ["pointerout", onPointerOut],
    ["focusin", onIntent],
    ["touchstart", onIntent],
  ];
  for (const [type, listener] of listeners) {
    scope.addEventListener(type, listener, { passive: true });
  }

  // The viewport links watched, with the href each is watched for.
  const watched = new Map<Element, { readonly href: string; readonly stop: () => void }>();
  const watch = (links: readonly Element[]): void => {
    const seen = new Set<Element>();
    for (const anchor of links) {
      const href = anchor.getAttribute("href");
      // A link already preloaded for its href, such as by a focus, has nothing left to watch for.
      if (href === null || anchor.getAttribute("data-preload") !== "viewport" || preloaded.get(anchor)?.has(href)) {
        continue;
      }
      seen.add(anchor);
      const entry = watched.get(anchor);
      if (entry?.href !== href) {
        entry?.stop();
        watched.set(anchor, { href, stop: preloadInViewport(anchor, () => preload(anchor)) });
      }
    }
    for (const [anchor, { stop }] of watched) {
      if (!seen.has(anchor)) {
        stop();
        watched.delete(anchor);
      }
    }
  };

  // Writes only the attributes that changed, so styles and observers see no needless mutation. A link that stops
  // being the router's, such as when its href changes, loses the attributes it was given.
  const marked = new Set<Element>();
  const write = (anchor: Element, attributes: LinkAttributes): void => {
    for (const name of ATTRIBUTES) {
      const value = attributes[name];
      if (value === undefined) {
        if (anchor.hasAttribute(name)) {
          anchor.removeAttribute(name);
        }
      } else if (anchor.getAttribute(name) !== value) {
        anchor.setAttribute(name, value);
      }
    }
  };
  const mark = (links: readonly Element[]): void => {
    const shown = new Set<Element>();
    for (const anchor of links) {
      shown.add(anchor);
      marked.add(anchor);
      const matchSearch = MATCH_SEARCH.get(anchor.getAttribute("data-match-search") ?? "");
      write(anchor, linkAttributes(getLinkState(router, anchor.getAttribute("href") ?? "", { matchSearch })));
    }
    for (const anchor of marked) {
      if (!shown.has(anchor)) {
        write(anchor, {});
        marked.delete(anchor);
      }
    }
  };

  const update = (): void => {
    const links = [...scope.querySelectorAll("a[href]")].filter((anchor) => appUrlOfLink(anchor) !== null);
    mark(links);
    watch(links);
  };

  // A burst of state changes or mutations updates the links once.
  let isScheduled = false;
  let isStopped = false;
  const schedule = (): void => {
    if (!isScheduled) {
      isScheduled = true;
      queueMicrotask(() => {
        isScheduled = false;
        if (!isStopped) {
          update();
        }
      });
    }
  };

  update();
  const unsubscribe = router.subscribe(schedule);
  const mutations = new MutationObserver(schedule);
  mutations.observe(scope, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["href", "data-preload", "data-match-search"],
  });

  return () => {
    isStopped = true;
    unsubscribe();
    mutations.disconnect();
    stopHovering();
    for (const [type, listener] of listeners) {
      scope.removeEventListener(type, listener);
    }
    for (const { stop } of watched.values()) {
      stop();
    }
    watched.clear();
    for (const anchor of marked) {
      write(anchor, {});
    }
    marked.clear();
  };
}
