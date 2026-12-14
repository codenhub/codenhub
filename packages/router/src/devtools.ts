/**
 * A devtools panel for the router, built on `router.inspect()`, without a framework.
 *
 * @packageDocumentation
 */

import { now, type InspectEvent, type ReadsInfo, type SlotInfo } from "./inspect";
import type { AnyRouter, RouterState } from "./types";

/** Options of {@link mountDevtools}. */
export interface DevtoolsOptions {
  /** Where to mount the panel. @defaultValue `document.body` */
  readonly target?: Element | undefined;
  /** Start opened. @defaultValue `false` */
  readonly open?: boolean | undefined;
}

/** How many events the log keeps. */
const LOG_LIMIT = 300;

const FILTER_LABELS = {
  all: "All events",
  navigation: "Navigations",
  guard: "Guards",
  load: "Loads",
  cache: "Cache",
  action: "Actions",
} as const;
type Filter = keyof typeof FILTER_LABELS;

const WHERE_LABELS: Record<SlotInfo["where"], string> = {
  screen: "On screen",
  background: "Behind a modal",
  history: "History (Back and Forward)",
  preload: "Preloaded",
};

type Section = "state" | "guards" | "cache";

/** A kept `load` result, as the panel follows it between snapshots. */
interface SlotRecord {
  readonly slot: number;
  readonly level: number;
  readonly pattern: string;
  readonly page: string;
  readonly where: SlotInfo["where"];
  status: SlotInfo["status"];
  /** When it settled, on the clock events use, or `null` while pending. */
  settledAt: number | null;
  readonly key: string | null;
  /** Why it ran, or where it was reused from. */
  why: string;
}

interface GuardRecord {
  readonly level: number;
  readonly pattern: string;
  readonly reads: ReadsInfo;
}

interface GuardLast {
  ran: string | null;
  outcome: string | null;
}

/** The pathname of a URL or path, without its query or fragment, which the log never keeps. */
const pathOf = (url: string): string => {
  try {
    return new URL(url, "http://localhost").pathname;
  } catch {
    return url.split(/[?#]/, 1)[0] ?? "";
  }
};

/** What a thrown value is, without its message, stack, or other fields: those can hold what the app handled. */
const describeError = (error: unknown): string => {
  try {
    if (typeof error === "object" && error !== null) {
      const { name, code } = error as { name?: unknown; code?: unknown };
      const label = typeof name === "string" && name !== "" ? name : "object";
      return typeof code === "string" ? `${label} ${code}` : label;
    }
  } catch {
    // A getter that throws: fall through to the generic label.
    return "error";
  }
  return typeof error;
};

/** A param value as text; anything but a primitive stands for itself, so no method of the app runs. */
const formatValue = (value: unknown): string => {
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
    case "bigint":
      return String(value);
    default:
      return value === null || value === undefined ? String(value) : "…";
  }
};

const formatAge = (ms: number): string => {
  if (ms < 1000) {
    return `${Math.max(0, Math.round(ms))} ms`;
  }
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min`;
};

const withKeys = (text: string, keys: readonly string[] | undefined): string =>
  keys !== undefined && keys.length > 0 ? `${text} (${keys.join(", ")})` : text;

const formatReads = ({ params, search, location }: ReadsInfo): string => {
  const keys = (list: readonly string[] | "all"): string =>
    list === "all" ? "all" : list.length === 0 ? "none" : list.join(", ");
  return `params: ${keys(params)}; search: ${keys(search)}; location: ${location ? "yes" : "no"}`;
};

const errorNote = (error: unknown): string => (error === undefined ? "" : ` (${describeError(error)})`);

const loadRef = (event: { readonly pattern: string; readonly page: string; readonly slot: number }): string =>
  `${event.pattern} ${pathOf(event.page)} #${event.slot}`;

/** One line for an event, from safe parts only: patterns, key names, reasons, and paths. */
const describe = (event: Exclude<InspectEvent, { type: "snapshot" }>): string => {
  switch (event.type) {
    case "navigation-start":
      return `${event.navigationType} ${pathOf(event.url)}${event.formData ? " (form submission)" : ""}`;
    case "navigation-commit":
      return `${pathOf(event.url)}${event.kind === undefined ? "" : ` (${event.kind})`}`;
    case "navigation-cancel":
      return `${pathOf(event.url)}: ${event.reason}${errorNote(event.error)}`;
    case "navigation-redirect":
      return `${pathOf(event.from)} → ${pathOf(event.to)}`;
    case "guard-start":
      return `${event.pattern} runs: ${withKeys(event.reason, event.keys)}`;
    case "guard-end":
      return `${event.pattern}: ${event.outcome}${errorNote(event.error)}`;
    case "guard-reuse":
      return `${event.pattern} reused`;
    case "load-start":
      return `${loadRef(event)} runs: ${withKeys(event.reason, event.keys)}`;
    case "load-settle":
      return `${loadRef(event)} ${event.ok ? "fulfilled" : `failed${errorNote(event.error)}`}`;
    case "load-reuse":
      return `${loadRef(event)} reused from ${event.from}`;
    case "load-abort":
      return `${loadRef(event)} aborted: ${event.reason}`;
    case "cache-stash":
      return `${event.key}: ${event.patterns.join(", ")}`;
    case "cache-evict":
      return `${event.pattern} #${event.slot}${event.key === null ? "" : ` (${event.key})`}: ${event.reason}`;
    case "cache-preload":
      return loadRef(event);
    case "action-start":
      return `${event.pattern} runs`;
    case "action-end":
      return `${event.pattern}: ${event.outcome}`;
  }
};

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.root {
  --bg: #ffffff; --fg: #1b1f24; --muted: #57606a; --line: #d0d7de; --soft: #f3f5f7;
  --accent: #0b5fff; --accent-fg: #ffffff; --ok: #1a7f37; --bad: #cf222e; --warn: #8a5a00;
  color-scheme: light dark;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: var(--fg);
}
@media (prefers-color-scheme: dark) {
  .root {
    --bg: #161b22; --fg: #e6edf3; --muted: #a0aab5; --line: #30363d; --soft: #1f262e;
    --accent: #79a8ff; --accent-fg: #0d1117; --ok: #3fb950; --bad: #ff7b72; --warn: #d29922;
  }
}
button, select {
  font: inherit; color: inherit; background: var(--soft); border: 1px solid var(--line);
  border-radius: 6px; min-height: 28px; padding: 2px 10px; cursor: pointer;
}
button:hover { border-color: var(--muted); }
.toggle { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); font-weight: 600; box-shadow: 0 2px 8px rgb(0 0 0 / .3); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.panel {
  position: fixed; right: 12px; bottom: 56px; width: min(540px, calc(100vw - 24px));
  max-height: min(72vh, 680px); overflow: auto; background: var(--bg); border: 1px solid var(--line);
  border-radius: 8px; box-shadow: 0 10px 30px rgb(0 0 0 / .3);
}
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--bg); z-index: 1; }
h2 { margin: 0; font-size: 14px; }
details { border-bottom: 1px solid var(--line); }
summary { padding: 8px 12px; cursor: pointer; font-weight: 600; }
.body { padding: 0 12px 10px; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin: 0 0 8px; }
dt { color: var(--muted); }
dd { margin: 0; overflow-wrap: anywhere; }
ol, ul { margin: 0; padding: 0; list-style: none; }
li { padding: 3px 0; overflow-wrap: anywhere; }
h3 { margin: 8px 0 2px; font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
code, .mono { font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.muted { color: var(--muted); }
.badge { border: 1px solid currentColor; border-radius: 10px; padding: 0 6px; font-size: 11px; white-space: nowrap; }
.badge[data-status="fulfilled"], .badge[data-status="value"] { color: var(--ok); }
.badge[data-status="rejected"] { color: var(--bad); }
.badge[data-status="pending"] { color: var(--warn); }
.tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 0 12px 8px; }
.log-scroll { max-height: 240px; overflow: auto; border-top: 1px solid var(--line); margin: 0 12px 10px; padding: 4px 0; }
.log li { display: grid; grid-template-columns: 4.5em 3em max-content 1fr; gap: 0 8px; border-bottom: 1px solid var(--soft); }
.log .ty { color: var(--accent); }
`;

/** Whether the missing-document warning has been given. */
let warned = false;

/**
 * Mounts a panel showing the router's state, the kept `load` results, the guards, and a log of navigations, guards,
 * and loads. Without a `document`, such as on a server, it does nothing and warns once.
 *
 * The panel lives in a shadow root, so the app's styles do not reach it. Every app string is set as text. The log keeps
 * the safe parts of each event: patterns, key names, reasons, and the path of a URL without its query or fragment,
 * and for an error only its name and code, never its message.
 *
 * @returns A function that unmounts it.
 */
export function mountDevtools(router: AnyRouter, options: DevtoolsOptions = {}): () => void {
  if (typeof document === "undefined") {
    if (!warned) {
      warned = true;
      console.warn("@codenhub/router/devtools: mountDevtools needs a document, so it does nothing here.");
    }
    return () => {};
  }

  const target = options.target ?? document.body ?? document.documentElement;
  const doc = target.ownerDocument;

  type Child = Node | string | null | undefined | false;
  const h = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Readonly<Record<string, string>> = {},
    ...children: Child[]
  ): HTMLElementTagNameMap[K] => {
    const element = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      element.setAttribute(name, value);
    }
    for (const child of children) {
      if (child !== null && child !== undefined && child !== false) {
        element.append(typeof child === "string" ? doc.createTextNode(child) : child);
      }
    }
    return element;
  };

  // What the panel knows. Snapshots replace it; events keep it current between them.
  let routerState: RouterState | null = null;
  let slots = new Map<number, SlotRecord>();
  let guards: readonly GuardRecord[] = [];
  const guardLast = new Map<number, GuardLast>();
  const dirty = new Set<Section>();
  const started = now();
  let opened = options.open === true;
  let filter: Filter = "all";
  let mounted = true;
  // While open, re-renders the cache each second, so the ages it shows keep counting.
  let ticker: ReturnType<typeof setInterval> | undefined;

  // Layout. Every node is built here; app strings only ever arrive through `textContent`.
  const host = h("div", { "data-codenhub-router-devtools": "" });
  host.style.setProperty("all", "initial");
  host.style.setProperty("position", "fixed");
  host.style.setProperty("right", "12px");
  host.style.setProperty("bottom", "12px");
  host.style.setProperty("z-index", "2147483000");
  const shadow = host.attachShadow({ mode: "open" });
  try {
    // A constructed stylesheet needs no `style-src 'unsafe-inline'` in a strict content security policy.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    shadow.append(h("style", {}, CSS));
  }

  const toggle = h(
    "button",
    { type: "button", class: "toggle", "data-part": "toggle", "aria-controls": "rd-panel" },
    "Router",
  );
  const closeButton = h("button", { type: "button", "data-part": "close" }, "Close");

  const stateBody = h("div", { class: "body", "data-part": "state-body" });
  const guardsBody = h("div", { class: "body", "data-part": "guards-body" });
  const cacheBody = h("div", { class: "body", "data-part": "cache-body" });
  const cacheSummary = h("summary", { "data-part": "cache-summary" });
  const logSummary = h("summary", { "data-part": "log-summary" });
  const logList = h("ol", { class: "log", "data-part": "log" });
  const logScroll = h(
    "div",
    { class: "log-scroll", "data-part": "log-scroll", tabindex: "0", role: "region", "aria-label": "Event log" },
    logList,
  );

  const filterSelect = h("select", { id: "rd-filter", "data-part": "filter" });
  for (const [value, label] of Object.entries(FILTER_LABELS)) {
    filterSelect.append(h("option", { value }, label));
  }
  const clearButton = h("button", { type: "button", "data-part": "clear" }, "Clear");

  const details = (name: string, summary: HTMLElement, ...body: Node[]): HTMLDetailsElement => {
    const element = h("details", { "data-section": name }, summary, ...body);
    element.open = true;
    return element;
  };

  const panel = h(
    "section",
    { id: "rd-panel", class: "panel", "data-part": "panel", role: "region", "aria-label": "Router devtools" },
    h("header", {}, h("h2", {}, "Router"), closeButton),
    details("state", h("summary", {}, "State"), stateBody),
    details("guards", h("summary", {}, "Guards"), guardsBody),
    details("cache", cacheSummary, cacheBody),
    details(
      "log",
      logSummary,
      h("div", { class: "tools" }, h("label", { for: "rd-filter" }, "Show"), filterSelect, clearButton),
      logScroll,
    ),
  );
  shadow.append(h("div", { class: "root" }, toggle, panel));

  // Rendering. Each section replaces only its own body, so the open or closed state of a section survives.
  const text = (part: string, value: string): HTMLElement => h("dd", { "data-part": part }, value);

  const slotLine = (slot: SlotRecord): HTMLElement => {
    const at = slot.settledAt;
    return h(
      "li",
      {},
      h("code", {}, slot.pattern),
      " ",
      h("span", { class: "mono" }, slot.page),
      " ",
      h("span", { class: "badge", "data-status": slot.status }, slot.status),
      at === null ? null : h("span", { class: "muted" }, ` ${formatAge(now() - at)} old`),
      slot.key === null ? null : h("span", { class: "muted" }, ` key ${slot.key}`),
      slot.why === "" ? null : h("div", { class: "muted" }, slot.why),
    );
  };

  const renderState = (): void => {
    const current = routerState;
    if (current === null) {
      stateBody.replaceChildren(h("p", { class: "muted" }, "Waiting for the router's first snapshot."));
      return;
    }
    const { location, pending, blocked, background } = current;
    const search = location === null ? "" : Array.from(location.searchParams, ([k, v]) => `${k}=${v}`).join(" ");
    const matches = h("ol", { "data-part": "matches" });
    for (const match of current.matches) {
      let params = "";
      try {
        params = Object.keys(match.params)
          .map((key) => `${key}=${formatValue((match.params as Record<string, unknown>)[key])}`)
          .join(" ");
      } catch {
        // A params object that throws is shown without its values.
      }
      const loads = Array.from(slots.values()).filter(
        (slot) => slot.where === "screen" && slot.pattern === match.pattern,
      );
      matches.append(
        h(
          "li",
          {},
          h("code", {}, match.pattern),
          params === "" ? null : h("span", { class: "mono" }, ` ${params}`),
          ...loads.map((slot) =>
            h("span", {}, " ", h("span", { class: "badge", "data-status": slot.status }, `load ${slot.status}`)),
          ),
        ),
      );
    }
    stateBody.replaceChildren(
      h(
        "dl",
        {},
        h("dt", {}, "Location"),
        text("state-location", location === null ? "none" : `${location.pathname}${location.hash}`),
        h("dt", {}, "Search"),
        text("state-search", search === "" ? "none" : search),
        h("dt", {}, "Pending"),
        text(
          "state-pending",
          pending === null
            ? "none"
            : `${pending.location.pathname}${pending.formData === null ? "" : " (form submission)"}`,
        ),
        h("dt", {}, "Blocked"),
        text("state-blocked", blocked === null ? "none" : blocked.url.pathname),
        h("dt", {}, "Background"),
        text("state-background", background === null ? "none" : background.location.pathname),
      ),
      h("h3", {}, "Matches"),
      current.matches.length === 0 ? h("p", { class: "muted" }, "No route matches.") : matches,
    );
  };

  const renderGuards = (): void => {
    if (guards.length === 0) {
      guardsBody.replaceChildren(h("p", { class: "muted" }, "No guards on this page."));
      return;
    }
    const list = h("ul", {});
    for (const guard of guards) {
      const last = guardLast.get(guard.level);
      const result =
        last === undefined
          ? ""
          : last.ran === null
            ? "reused"
            : `ran: ${last.ran}${last.outcome === null ? "" : ` → ${last.outcome}`}`;
      list.append(
        h(
          "li",
          {},
          h("code", {}, guard.pattern),
          h("div", { class: "muted" }, `reads ${formatReads(guard.reads)}`),
          result === "" ? null : h("div", {}, result),
        ),
      );
    }
    guardsBody.replaceChildren(list);
  };

  const renderCache = (): void => {
    cacheSummary.textContent = `Kept data (${slots.size})`;
    if (slots.size === 0) {
      cacheBody.replaceChildren(h("p", { class: "muted" }, "No load results are kept."));
      return;
    }
    const nodes: Node[] = [];
    for (const where of Object.keys(WHERE_LABELS) as SlotInfo["where"][]) {
      const group = Array.from(slots.values()).filter((slot) => slot.where === where);
      if (group.length > 0) {
        nodes.push(h("h3", {}, WHERE_LABELS[where]), h("ul", {}, ...group.map(slotLine)));
      }
    }
    cacheBody.replaceChildren(...nodes);
  };

  const renderers: Record<Section, () => void> = { state: renderState, guards: renderGuards, cache: renderCache };

  const flush = (): void => {
    if (!opened) {
      return;
    }
    for (const section of Array.from(dirty)) {
      dirty.delete(section);
      renderers[section]();
    }
  };

  const mark = (...sections: Section[]): void => {
    for (const section of sections) {
      dirty.add(section);
    }
    flush();
  };

  const setOpen = (value: boolean): void => {
    opened = value;
    clearInterval(ticker);
    ticker = value ? setInterval(() => mark("cache"), 1000) : undefined;
    panel.hidden = !value;
    toggle.setAttribute("aria-expanded", String(value));
    flush();
  };

  // The log.
  const applyFilter = (row: HTMLElement): void => {
    row.hidden = filter !== "all" && row.dataset.category !== filter;
  };

  const updateLogSummary = (): void => {
    logSummary.textContent = `Event log (${logList.children.length})`;
  };

  const log = (event: Exclude<InspectEvent, { type: "snapshot" }>): void => {
    const category = event.type.slice(0, event.type.indexOf("-"));
    const type = h("code", { class: "ty" }, event.type);
    const row = h(
      "li",
      { "data-type": event.type, "data-category": category },
      h("span", { class: "mono muted" }, `${((event.time - started) / 1000).toFixed(3)}s`),
      h("span", { class: "mono muted" }, event.navigation === 0 ? "" : `#${event.navigation}`),
      type,
      h("span", {}, describe(event)),
    );
    applyFilter(row);
    logList.prepend(row);
    while (logList.children.length > LOG_LIMIT) {
      logList.lastElementChild?.remove();
    }
    updateLogSummary();
  };

  // What events change in the model.
  const guardLastOf = (level: number): GuardLast => {
    let last = guardLast.get(level);
    if (last === undefined) {
      last = { ran: null, outcome: null };
      guardLast.set(level, last);
    }
    return last;
  };

  const onEvent = (event: InspectEvent): void => {
    if (!mounted) {
      return;
    }
    switch (event.type) {
      case "snapshot": {
        routerState = event.state;
        const next = new Map<number, SlotRecord>();
        for (const info of event.slots) {
          next.set(info.slot, {
            ...info,
            page: pathOf(info.page),
            settledAt: info.age === null ? null : event.time - info.age,
            why: slots.get(info.slot)?.why ?? "",
          });
        }
        slots = next;
        guards = event.guards;
        mark("state", "guards", "cache");
        return;
      }
      case "guard-start": {
        const last = guardLastOf(event.level);
        last.ran = withKeys(event.reason, event.keys);
        last.outcome = null;
        mark("guards");
        break;
      }
      case "guard-end":
        guardLastOf(event.level).outcome = event.outcome;
        mark("guards");
        break;
      case "guard-reuse": {
        const last = guardLastOf(event.level);
        last.ran = null;
        last.outcome = null;
        mark("guards");
        break;
      }
      case "load-start": {
        slots.set(event.slot, {
          slot: event.slot,
          level: event.level,
          pattern: event.pattern,
          page: pathOf(event.page),
          where: slots.get(event.slot)?.where ?? (event.reason === "preload" ? "preload" : "screen"),
          status: "pending",
          settledAt: null,
          key: slots.get(event.slot)?.key ?? null,
          why: `ran: ${withKeys(event.reason, event.keys)}`,
        });
        mark("cache", "state");
        break;
      }
      case "load-settle": {
        const slot = slots.get(event.slot);
        if (slot !== undefined) {
          slot.status = event.ok ? "fulfilled" : "rejected";
          slot.settledAt = event.time;
          mark("cache", "state");
        }
        break;
      }
      case "load-reuse": {
        const slot = slots.get(event.slot);
        if (slot !== undefined) {
          slot.why = `reused from ${event.from}`;
          mark("cache");
        }
        break;
      }
      case "load-abort":
      case "cache-evict":
        if (slots.delete(event.slot)) {
          mark("cache", "state");
        }
        break;
      default:
        break;
    }
    log(event);
  };

  // Wiring.
  toggle.addEventListener("click", () => setOpen(!opened));
  closeButton.addEventListener("click", () => {
    setOpen(false);
    toggle.focus();
  });
  shadow.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape" && opened) {
      setOpen(false);
      toggle.focus();
    }
  });
  filterSelect.addEventListener("change", () => {
    filter = filterSelect.value as Filter;
    for (const row of Array.from(logList.children)) {
      applyFilter(row as HTMLElement);
    }
  });
  clearButton.addEventListener("click", () => {
    logList.replaceChildren();
    updateLogSummary();
  });

  updateLogSummary();
  setOpen(opened);
  mark("state", "guards", "cache");
  target.append(host);

  // The first snapshot arrives from `inspect` itself; `subscribe` keeps pending, blocked, and the commits current.
  const stopInspecting = router.inspect(onEvent);
  const stopSubscribing = router.subscribe((next) => {
    if (mounted) {
      routerState = next;
      mark("state");
    }
  });

  return () => {
    if (!mounted) {
      return;
    }
    mounted = false;
    clearInterval(ticker);
    stopInspecting();
    stopSubscribing();
    host.remove();
  };
}
