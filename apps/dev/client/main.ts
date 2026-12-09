import "./style.css";
import { createTheme } from "@codenhub/theme";

import type { AppState, AttentionItem, PackageInfo, Worktree } from "../shared/types.ts";
import {
  describeAge,
  describeChanges,
  describeDivergence,
  describeRelease,
  describeSize,
  describeTranslations,
} from "./describe.ts";

const theme = createTheme({ storageKey: "codenhub-dev-theme" }).init();
document.querySelector("#theme-toggle")?.addEventListener("click", theme.toggle);

const main = document.querySelector<HTMLElement>("#main")!;
const worktreeNav = document.querySelector<HTMLElement>("#worktree-nav")!;
const attentionCount = document.querySelector<HTMLElement>("#attention-count")!;
const overviewLink = document.querySelector<HTMLAnchorElement>('[data-view="overview"]')!;
const connection = document.querySelector<HTMLElement>("#connection")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;

let latest: AppState | undefined;

/** Builds an element with text. Never parses HTML: branch names and messages come from the repository. */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined && className !== "") {
    node.className = className;
  }
  node.append(...children);
  return node;
}

function icon(name: string, className = ""): HTMLElement {
  const node = element("i", `${name} ${className}`.trim());
  node.setAttribute("aria-hidden", "true");
  return node;
}

function link(href: string, className: string, ...children: (Node | string)[]): HTMLAnchorElement {
  const node = element("a", className, ...children);
  node.href = href;
  return node;
}

function worktreeName(worktree: Worktree): string {
  return worktree.branch ?? `Detached at ${worktree.head.slice(0, 7)}`;
}

function worktreeHref(worktree: Worktree): string {
  return `#/worktree/${encodeURIComponent(worktree.path)}`;
}

function path(text: string): HTMLElement {
  const node = element("span", "path", element("span", undefined, text));
  node.title = text;
  return node;
}

/** The view the address names: the overview, or one worktree by its path. */
function route(): { view: "overview" } | { view: "worktree"; path: string } {
  const match = /^#\/worktree\/(.+)$/.exec(location.hash);
  return match === null ? { view: "overview" } : { path: decodeURIComponent(match[1]!), view: "worktree" };
}

/** Main checkout first, then by branch name, so the list holds still as worktrees come and go. */
function sorted(worktrees: readonly Worktree[]): Worktree[] {
  return [...worktrees].sort(
    (a, b) => Number(b.isMain) - Number(a.isMain) || worktreeName(a).localeCompare(worktreeName(b)),
  );
}

function packagesSummary(worktree: Worktree): Node {
  if (worktree.isReading && worktree.packages === null) {
    return element("span", "status-text muted", icon("ic-loader-circle", "spin"), "Reading");
  }
  if (worktree.packagesError !== null) {
    return element("span", "status-text danger", icon("ic-circle-alert"), "Could not read");
  }
  if (worktree.packagesUnavailable !== null) {
    return element("span", "faint", "Not available");
  }
  return document.createTextNode(worktree.packages === null ? "" : String(worktree.packages.length));
}

/* Sidebar */

function renderSidebar(state: AppState, current: ReturnType<typeof route>): void {
  const errors = state.attention.filter(({ severity }) => severity === "error").length;
  attentionCount.hidden = state.attention.length === 0;
  attentionCount.textContent = String(state.attention.length);
  attentionCount.className = `count ${errors > 0 ? "danger" : "warning"}`;
  attentionCount.title = `${state.attention.length} item(s) need attention`;
  if (current.view === "overview") {
    overviewLink.setAttribute("aria-current", "page");
  } else {
    overviewLink.removeAttribute("aria-current");
  }

  const flagged = new Set(state.attention.map(({ worktree }) => worktree));
  worktreeNav.replaceChildren(
    ...sorted(state.worktrees).map((worktree) => {
      const item = link(
        worktreeHref(worktree),
        "nav-item",
        icon(flagged.has(worktree.path) ? "ic-circle-alert" : worktree.isMain ? "ic-house" : "ic-git-branch"),
        element("span", "nav-label", worktreeName(worktree)),
      );
      item.title = worktree.path;
      if (worktree.changes > 0) {
        const count = element("span", "count", String(worktree.changes));
        count.title = `${describeChanges(worktree.changes)} uncommitted`;
        item.append(count);
      }
      if (current.view === "worktree" && current.path === worktree.path) {
        item.setAttribute("aria-current", "page");
      }
      return item;
    }),
  );
}

/* Overview */

function renderAttentionItem(item: AttentionItem, worktrees: Map<string, Worktree>): HTMLElement {
  const worktree = worktrees.get(item.worktree);
  const label = element("span", "visually-hidden", item.severity === "error" ? "Error: " : "Warning: ");
  const row = element(
    "li",
    `attention-item ${item.severity}`,
    icon(item.severity === "error" ? "ic-circle-alert" : "ic-triangle-alert"),
    element(
      "div",
      "attention-text",
      element("strong", undefined, label, item.title),
      element("p", undefined, item.detail),
    ),
  );
  if (worktree !== undefined) {
    row.append(link(worktreeHref(worktree), "attention-where", worktreeName(worktree)));
  }
  return row;
}

function renderOverview(state: AppState): HTMLElement {
  const worktrees = new Map(state.worktrees.map((worktree) => [worktree.path, worktree]));
  const ordered = sorted(state.worktrees);

  const attention = element(
    "section",
    "group",
    element(
      "h2",
      "section-title",
      "Needs attention",
      element("span", "section-count", state.attention.length === 0 ? "" : String(state.attention.length)),
    ),
    state.attention.length === 0
      ? element("p", "empty", "Nothing needs attention.")
      : element(
          "div",
          "sheet",
          element("ul", "list", ...state.attention.map((item) => renderAttentionItem(item, worktrees))),
        ),
  );

  const header = element("tr");
  for (const [name, className] of [
    ["Worktree", ""],
    ["Against main", ""],
    ["Uncommitted", ""],
    ["Packages", "number"],
    ["Read", ""],
  ] as const) {
    const cell = element("th", className, name);
    cell.scope = "col";
    header.append(cell);
  }
  const now = new Date();
  const rows = ordered.map((worktree) => {
    const name = element(
      "th",
      undefined,
      element("div", "cell-main", link(worktreeHref(worktree), "cover", worktreeName(worktree)), path(worktree.path)),
    );
    name.scope = "row";
    return element(
      "tr",
      "row-link",
      name,
      element("td", worktree.ahead === null ? "faint" : "", describeDivergence(worktree)),
      element("td", worktree.changes === 0 ? "faint" : "", describeChanges(worktree.changes)),
      element("td", "number", packagesSummary(worktree)),
      element("td", "faint", describeAge(worktree.packagesReadAt, now)),
    );
  });
  const list = element(
    "section",
    "group",
    element("h2", "section-title", "Worktrees", element("span", "section-count", String(ordered.length))),
    element(
      "div",
      "sheet",
      element("table", "table", element("thead", undefined, header), element("tbody", undefined, ...rows)),
    ),
  );

  return element(
    "div",
    "page",
    element(
      "header",
      "page-header",
      element("h1", "page-title", "Overview"),
      element("p", "lede", "Every worktree of this repository, read with its own hub."),
    ),
    attention,
    list,
  );
}

/* One worktree */

function packageName(info: PackageInfo): HTMLElement {
  const slash = info.package.indexOf("/");
  return slash === -1
    ? element("span", undefined, info.package)
    : element(
        "span",
        undefined,
        element("span", "scope", info.package.slice(0, slash + 1)),
        info.package.slice(slash + 1),
      );
}

function table(columns: readonly (readonly [string, string])[], rows: HTMLTableRowElement[]): HTMLElement {
  const header = element("tr");
  for (const [name, className] of columns) {
    const cell = element("th", className, name);
    cell.scope = "col";
    header.append(cell);
  }
  return element(
    "div",
    "sheet",
    element("table", "table", element("thead", undefined, header), element("tbody", undefined, ...rows)),
  );
}

function publishedRow(info: PackageInfo, isMain: boolean): HTMLTableRowElement {
  const name = element("th", undefined, element("div", "cell-main", packageName(info), path(info.location)));
  name.scope = "row";
  const release = describeRelease(info);
  // Every branch carries commits since the last release by design; only on main is that something to act on.
  const releaseCell =
    release.isPending && isMain
      ? element("span", "status-text warning", icon("ic-triangle-alert"), release.text)
      : element("span", release.text === "Nothing new" ? "faint" : "", release.text);
  const translations = describeTranslations(info);
  const isBehind = translations.includes("behind");
  const size = describeSize(info);
  const status = info.errors.length === 0 ? (info.status ?? "") : "";
  const statusCell = element("td", "muted", status.charAt(0).toUpperCase() + status.slice(1));
  if (info.errors.length > 0) {
    const problem = element("span", "status-text danger", icon("ic-circle-alert"), "Fact unreadable");
    problem.title = info.errors.join("\n");
    statusCell.replaceChildren(problem);
  }
  return element(
    "tr",
    undefined,
    name,
    element("td", undefined, info.version ?? ""),
    element("td", undefined, releaseCell),
    element(
      "td",
      translations === "None" ? "number faint" : "number",
      isBehind ? element("span", "status-text warning", icon("ic-triangle-alert"), translations) : translations,
    ),
    element("td", size === null ? "number faint" : "number", size ?? "Not measured"),
    statusCell,
  );
}

function internalRow(info: PackageInfo): HTMLTableRowElement {
  const name = element("th", undefined, element("div", "cell-main", packageName(info), path(info.location)));
  name.scope = "row";
  const environments = info.environments.length === 0 ? "None" : info.environments.join(", ");
  return element(
    "tr",
    undefined,
    name,
    element("td", undefined, info.version ?? ""),
    element("td", info.environments.length === 0 ? "faint" : "", environments),
  );
}

function renderPackages(worktree: Worktree): HTMLElement[] {
  if (worktree.packagesUnavailable !== null) {
    return [element("p", "notice", icon("ic-package"), worktree.packagesUnavailable)];
  }
  const sections: HTMLElement[] = [];
  if (worktree.packagesError !== null) {
    sections.push(
      element(
        "div",
        "notice danger",
        icon("ic-circle-alert"),
        element(
          "div",
          undefined,
          element("strong", undefined, "Packages could not be read. "),
          worktree.packagesError,
          worktree.packages === null ? "" : " The tables show the last packages read.",
        ),
      ),
    );
  }
  if (worktree.packages === null) {
    if (worktree.isReading) {
      sections.push(element("p", "empty status-text", icon("ic-loader-circle", "spin"), "Reading packages"));
    }
    return sections;
  }
  const published = worktree.packages.filter((info) => !info.isPrivate);
  const internal = worktree.packages.filter((info) => info.isPrivate);
  sections.push(
    element(
      "section",
      "group",
      element("h2", "section-title", "Published", element("span", "section-count", String(published.length))),
      table(
        [
          ["Package", ""],
          ["Version", ""],
          ["Since release", ""],
          ["Translations", "number"],
          ["Size, gzipped", "number"],
          ["Status", ""],
        ],
        published.map((info) => publishedRow(info, worktree.isMain)),
      ),
    ),
    element(
      "section",
      "group",
      element("h2", "section-title", "Internal", element("span", "section-count", String(internal.length))),
      table(
        [
          ["Package", ""],
          ["Version", ""],
          ["Environments", ""],
        ],
        internal.map(internalRow),
      ),
    ),
  );
  return sections;
}

function renderWorktree(worktree: Worktree): HTMLElement {
  const now = new Date();
  const read = worktree.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Reading now")
    : describeAge(worktree.packagesReadAt, now);
  const facts = element("dl", "facts");
  for (const [term, value] of [
    ["Against main", describeDivergence(worktree)],
    ["Uncommitted", describeChanges(worktree.changes)],
    ["Packages read", read],
  ] as const) {
    facts.append(element("div", undefined, element("dt", undefined, term), element("dd", undefined, value)));
  }
  const title = element("h1", "page-title", worktreeName(worktree));
  if (worktree.isMain) {
    title.append(element("span", "page-tag", "Main checkout"));
  }
  return element(
    "div",
    "page",
    element(
      "header",
      "page-header",
      link("#/", "crumb", icon("ic-arrow-left"), "Overview"),
      title,
      path(worktree.path),
      facts,
    ),
    ...renderPackages(worktree),
  );
}

function renderMissing(): HTMLElement {
  return element(
    "div",
    "page",
    element(
      "header",
      "page-header",
      link("#/", "crumb", icon("ic-arrow-left"), "Overview"),
      element("h1", "page-title", "Worktree not found"),
      element("p", "lede", "It was removed, or its folder moved. The overview lists the worktrees git knows now."),
    ),
  );
}

/* Rendering */

let shownView = "";

function render(): void {
  if (latest === undefined) {
    return;
  }
  const current = route();
  renderSidebar(latest, current);
  const worktree =
    current.view === "worktree"
      ? latest.worktrees.find(({ path: candidate }) => candidate === current.path)
      : undefined;
  const view =
    current.view === "overview"
      ? renderOverview(latest)
      : worktree === undefined
        ? renderMissing()
        : renderWorktree(worktree);

  // Live updates replace the view in place; keep the scroll position and the focused link, so the page holds still.
  const key = current.view === "overview" ? "overview" : current.path;
  const isSameView = key === shownView;
  const scroll = main.scrollTop;
  const focused =
    document.activeElement instanceof HTMLAnchorElement && main.contains(document.activeElement)
      ? document.activeElement.getAttribute("href")
      : null;
  main.replaceChildren(view);
  if (isSameView) {
    main.scrollTop = scroll;
    if (focused !== null) {
      main.querySelector<HTMLElement>(`a[href="${CSS.escape(focused)}"]`)?.focus();
    }
  } else {
    main.scrollTop = 0;
    document.title =
      current.view === "overview"
        ? "CodenHub dev"
        : `${worktree === undefined ? "Not found" : worktreeName(worktree)}, CodenHub dev`;
  }
  shownView = key;
}

function setConnection(state: "live" | "lost" | "connecting", text: string): void {
  connection.dataset.state = state;
  connection.textContent = text;
}

window.addEventListener("hashchange", () => {
  render();
  main.focus({ preventScroll: true });
});

const events = new EventSource("/api/events");
events.addEventListener("state", (event) => {
  latest = JSON.parse((event as MessageEvent<string>).data) as AppState;
  setConnection("live", "Live");
  render();
});
events.addEventListener("error", () => {
  setConnection("lost", "Reconnecting");
});

refresh.addEventListener("click", async () => {
  refresh.disabled = true;
  try {
    const answer = await fetch("/api/refresh", { method: "POST" });
    if (!answer.ok) {
      setConnection("lost", "Refresh refused");
    }
  } catch {
    setConnection("lost", "App unreachable");
  } finally {
    refresh.disabled = false;
  }
});

// Ages such as "2 min ago" move on without new state.
setInterval(render, 30_000);
