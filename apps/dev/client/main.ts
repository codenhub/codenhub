import "./style.css";
import { createTheme } from "@codenhub/theme";

import { themeOptions } from "../shared/theme-options.ts";
import type {
  AppState,
  AttentionItem,
  Issue,
  PackageInfo,
  PullRequest,
  ReleaseNextStep,
  Run,
  RunStep,
  Server,
  Worktree,
} from "../shared/types.ts";
import { RELEASE_COMMAND, RUN_COMMANDS } from "../shared/types.ts";
import { createApi, readToken, type ActResult } from "./api.ts";
import {
  describeActionBlock,
  NO_TOKEN,
  describeAge,
  describeChanges,
  describeCheck,
  describeDivergence,
  describeDuration,
  describeGitHubNotice,
  describePackagesNotice,
  describePackageStatus,
  describeRefresh,
  describeRegistry,
  describeReleaseCheck,
  describeReleaseStage,
  describeRelease,
  describeReleaseStep,
  describeReview,
  describeRun,
  describeRunState,
  describeRunSteps,
  describeServerRow,
  describeServerState,
  describeServersNotice,
  describeSidebar,
  describeSize,
  describeSizeChange,
  describeSizeRecord,
  type SizeRecordEntry,
  describeStepStatus,
  describeStopRun,
  describeStopServer,
  describeTitle,
  describeWorktree,
  formatBytes,
  NO_SERVERS,
  type Notice,
  shortName,
  type Status,
} from "./describe.ts";
import {
  canStopRow,
  canStopRun,
  environmentRow,
  hasNoServers,
  isRunning,
  isWebAddress,
  otherReports,
  type CheckResult,
  checkResults,
  type CommitKind,
  groupCommits,
  packageTabs,
  isUnreleasedItem,
  packagesOfIssue,
  packagesChangedBy,
  type PackageWork,
  pullRequestOf,
  releaseOf,
  runningReleaseOf,
  runsFor,
  type Selection,
  gzipTotal,
  openWork,
  orderBy,
  type PackageFilter,
  packageType,
  type PackageType,
  selectPackages,
  type SortValue,
  selectWorktree,
  serverGroups,
  type ServerRow,
  serverRowsOf,
  sortWorktrees,
} from "./model.ts";
import { createCommitLists, createSizeRecords } from "./records.ts";
import { type PackageTab, parseRoute, type Route, routeHref, type View } from "./route.ts";
import { connectThroughPort } from "./shared-connection.ts";
import { connect, OUTPUT_LINE_LIMIT, type Connection, type ConnectionStatus } from "./streams.ts";
import { transport } from "./transport.ts";

const theme = createTheme(themeOptions).init();
const themeToggle = document.querySelector<HTMLButtonElement>("#theme-toggle")!;
const themeIcon = document.querySelector<HTMLElement>("#theme-icon")!;

function syncThemeToggle(colorScheme: "light" | "dark"): void {
  const isDark = colorScheme === "dark";
  themeIcon.className = isDark ? "ic-sun" : "ic-moon";
  const label = isDark ? "Switch to light theme" : "Switch to dark theme";
  themeToggle.title = label;
  const hidden = themeToggle.querySelector(".visually-hidden");
  if (hidden !== null) {
    hidden.textContent = label;
  }
}

syncThemeToggle(theme.get().colorScheme);
theme.subscribe(({ theme: active }) => syncThemeToggle(active.colorScheme));
themeToggle.addEventListener("click", theme.toggle);

const main = document.querySelector<HTMLElement>("#main")!;
const worktreeButton = document.querySelector<HTMLButtonElement>("#worktree-button")!;
const worktreeIcon = document.querySelector<HTMLElement>("#worktree-icon")!;
const worktreeName = document.querySelector<HTMLElement>("#worktree-name")!;
const worktreeMeta = document.querySelector<HTMLElement>("#worktree-meta")!;
const worktreeMenu = document.querySelector<HTMLElement>("#worktree-menu")!;
const tabs = [...document.querySelectorAll<HTMLAnchorElement>(".tabs [data-view]")];
const connection = document.querySelector<HTMLElement>("#connection")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;
const refreshIcon = document.querySelector<HTMLElement>("#refresh-icon")!;
const shortcutsButton = document.querySelector<HTMLButtonElement>("#shortcuts")!;

let latest: AppState | undefined;
// Action keys whose request is currently in flight, kept across live redraws so buttons stay disabled with a spinner.
const inFlight = new Set<string>();
// Commands recently copied, kept across live redraws so the checkmark stays visible for 1.5 s.
const copiedCommands = new Map<string, ReturnType<typeof setTimeout>>();
// Deferred live redraw while the user holds a non-collapsed text selection inside `main`.
let pendingRender = false;
// Last measured active tab geometry per `[data-tab-group]`, so sliding indicators animate across full redraws.
interface TabRect {
  key: string;
  left: number;
  top: number;
  width: number;
  height: number;
}
const lastTabRects = new Map<string, TabRect>();
// Last seen check status per `${worktree}:${pkg}:${command}`, so timeline bars and rows animate on state change.
const lastCheckKinds = new Map<string, string>();
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function activeTabIn(group: HTMLElement): HTMLElement | null {
  return group.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
}

function tabKeyOf(item: HTMLElement): string {
  return item.dataset.tabKey ?? item.dataset.view ?? item.getAttribute("href") ?? item.textContent ?? "";
}

function captureTabRects(root: ParentNode = document): void {
  for (const group of root.querySelectorAll<HTMLElement>("[data-tab-group]")) {
    const id = group.dataset.tabGroup;
    const active = activeTabIn(group);
    if (id === undefined || active === null || active.offsetWidth === 0) {
      continue;
    }
    lastTabRects.set(id, {
      height: active.offsetHeight,
      key: tabKeyOf(active),
      left: active.offsetLeft,
      top: active.offsetTop,
      width: active.offsetWidth,
    });
  }
}

function syncTabThumbs(animate: boolean, root: ParentNode = document): void {
  const canAnimate = animate && !reducedMotion();
  for (const group of root.querySelectorAll<HTMLElement>("[data-tab-group]")) {
    const id = group.dataset.tabGroup;
    const active = activeTabIn(group);
    if (id === undefined || active === null || active.offsetWidth === 0) {
      continue;
    }
    let thumb = group.querySelector<HTMLElement>(":scope > .tab-thumb");
    if (thumb === null) {
      thumb = element("span", "tab-thumb");
      thumb.setAttribute("aria-hidden", "true");
      group.prepend(thumb);
    }
    group.dataset.hasThumb = "";
    const next: TabRect = {
      height: active.offsetHeight,
      key: tabKeyOf(active),
      left: active.offsetLeft,
      top: active.offsetTop,
      width: active.offsetWidth,
    };
    const prev = lastTabRects.get(id);
    thumb.style.transform = `translate(${next.left}px, ${next.top}px)`;
    thumb.style.width = `${next.width}px`;
    thumb.style.height = `${next.height}px`;
    if (canAnimate && prev !== undefined && prev.key !== next.key) {
      thumb.getAnimations().forEach((anim) => anim.cancel());
      thumb.animate(
        [
          {
            height: `${prev.height}px`,
            transform: `translate(${prev.left}px, ${prev.top}px)`,
            width: `${prev.width}px`,
          },
          {
            height: `${next.height}px`,
            transform: `translate(${next.left}px, ${next.top}px)`,
            width: `${next.width}px`,
          },
        ],
        { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
    }
    lastTabRects.set(id, next);
  }
}

function animateCheckTransitions(): void {
  const canAnimate = !reducedMotion();
  for (const step of main.querySelectorAll<HTMLElement>("[data-strip-key]")) {
    const key = step.dataset.stripKey!;
    const kind = step.dataset.stripKind ?? "never";
    const prev = lastCheckKinds.get(key);
    lastCheckKinds.set(key, kind);
    if (!canAnimate || prev === undefined || prev === kind) {
      continue;
    }
    const bar = step.querySelector<HTMLElement>(".strip-bar");
    bar?.animate(
      [
        { opacity: 0.45, transform: "scaleX(0.2)", transformOrigin: "left center" },
        { opacity: 1, transform: "scaleX(1)", transformOrigin: "left center" },
      ],
      { duration: 320, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    const row = main.querySelector<HTMLElement>(`[data-check-key="${CSS.escape(key)}"]`);
    if (row !== null) {
      const tint =
        kind === "success"
          ? "color-mix(in oklab, var(--success-ink) 12%, transparent)"
          : kind === "danger"
            ? "color-mix(in oklab, var(--danger-ink) 13%, transparent)"
            : kind === "warning"
              ? "color-mix(in oklab, var(--warning-ink) 13%, transparent)"
              : "var(--hover)";
      row.animate([{ backgroundColor: tint }, { backgroundColor: "transparent" }], {
        duration: 460,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
      });
    }
  }
}

window.addEventListener("resize", () => syncTabThumbs(false));

// Reading `localStorage` itself throws where storage is blocked, so it is read only inside the calls.
const token = readToken({
  history,
  location,
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
});
const api = createApi({ fetch: (url, init) => fetch(url, init), token });
const sizeRecords = createSizeRecords(api.sizeRecord, () => render());
const commitLists = createCommitLists(api.commits, () => render());

/* Building blocks */

/** Builds an element with text. Never parses HTML: branch names, titles, and messages come from outside. */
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

/** A status as its words, toned, with the icon its tone carries; a `live` one is shown by its caller. */
function statusNode({ kind, text }: Status): HTMLElement {
  const words = text === "" ? [] : [text];
  switch (kind) {
    case "success":
      return element("span", "status-text success", icon("ic-circle-check"), ...words);
    case "warning":
      return element("span", "status-text warning", icon("ic-triangle-alert"), ...words);
    case "danger":
      return element("span", "status-text danger", icon("ic-circle-alert"), ...words);
    case "pending":
      return element("span", "status-text muted", icon("ic-loader-circle", "spin"), ...words);
    case "plain":
      return element("span", "", ...words);
    default:
      return element("span", kind, ...words);
  }
}

function link(href: string, className: string, ...children: (Node | string)[]): HTMLAnchorElement {
  const node = element("a", className, ...children);
  node.href = href;
  return node;
}

// Plain left-click opens the in-context Output modal; modified click navigates to the full route.
function outputLink(
  context: Context,
  target: { kind: "runs" | "servers"; id: string },
  className: string,
  ...children: (Node | string)[]
): HTMLAnchorElement {
  const href = at(context, target.kind === "runs" ? { id: target.id, name: "run" } : { id: target.id, name: "output" });
  const node = link(href, className, ...children);
  node.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    openOutputModal(target.kind, target.id);
  });
  return node;
}

/** A link to GitHub, in a new tab, which cannot reach back into this page. */
function external(href: string, className: string, ...children: (Node | string)[]): HTMLAnchorElement {
  const node = link(href, className, ...children);
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

function path(text: string): HTMLElement {
  const node = element("span", "path", element("span", undefined, text));
  node.title = text;
  return node;
}

function packageName(name: string): HTMLElement {
  const slash = name.indexOf("/");
  return slash === -1
    ? element("span", undefined, name)
    : element("span", undefined, element("span", "scope", name.slice(0, slash + 1)), name.slice(slash + 1));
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

/** A column of a table: its heading, the class of its cells, and the value it orders the rows by, when it can. */
interface Column<T> {
  label: string;
  className?: string;
  sortBy?: (row: T) => SortValue;
  /** Whether the first click puts the most or the newest first, as counts, sizes, and dates want. */
  descendingFirst?: boolean;
}

/** The column that orders each table and which way, by the table's name, kept here because every event rebuilds the page. */
const tableOrders = new Map<string, { column: string; descending: boolean }>();

/**
 * A table whose every column with a value to order by orders its rows from its heading: a click orders by it, a
 * second reverses it. Until then the rows keep the order given, or `initial`'s.
 */
function dataTable<T>(
  name: string,
  columns: readonly Column<T>[],
  rows: readonly T[],
  rowOf: (row: T) => HTMLTableRowElement,
  initial?: { column: string; descending: boolean },
): HTMLElement {
  const order = tableOrders.get(name) ?? initial;
  const sorted =
    order === undefined ? undefined : columns.find(({ label, sortBy }) => label === order.column && sortBy);
  const ordered =
    order === undefined || sorted?.sortBy === undefined ? rows : orderBy(rows, sorted.sortBy, order.descending);
  const head = element("tr");
  for (const column of columns) {
    const cell = element("th", column.className);
    cell.scope = "col";
    if (column.sortBy === undefined) {
      cell.append(column.label);
    } else {
      const isSorted = column === sorted;
      const descending = isSorted && order!.descending;
      const button = element(
        "button",
        isSorted ? "sort-button sorted" : "sort-button",
        column.label,
        icon(isSorted ? (descending ? "ic-arrow-down" : "ic-arrow-up") : "ic-arrow-up-down", "sort-mark"),
      );
      button.type = "button";
      button.dataset.focusKey = `sort-${name}-${column.label}`;
      button.title = `Sort by ${column.label.toLowerCase()}`;
      if (isSorted) {
        cell.setAttribute("aria-sort", descending ? "descending" : "ascending");
      }
      button.addEventListener("click", () => {
        tableOrders.set(name, {
          column: column.label,
          descending: isSorted ? !descending : (column.descendingFirst ?? false),
        });
        render();
      });
      cell.append(button);
    }
    head.append(cell);
  }
  return element(
    "div",
    "sheet",
    element("table", "table", element("thead", undefined, head), element("tbody", undefined, ...ordered.map(rowOf))),
  );
}

/** When a dated row last changed, as a number a table orders by. */
function timeOf(iso: string): number {
  return Date.parse(iso);
}

function rowHeader(...children: (Node | string)[]): HTMLTableCellElement {
  const cell = element("th", undefined, ...children);
  cell.scope = "row";
  return cell;
}

function group(title: string, count: number | null, ...content: Node[]): HTMLElement {
  return element(
    "section",
    "group",
    element("h2", "section-title", title, element("span", "section-count", count === null ? "" : String(count))),
    ...content,
  );
}

/** What a page's header holds besides its title, each optional: the way back, a sentence, a path, actions, facts. */
interface HeaderParts {
  crumb?: HTMLElement;
  lede?: (Node | string)[];
  path?: string;
  actions?: Node[];
  facts?: HTMLElement;
}

/** A page's title and what describes it on the left, its actions on the right, and its facts beneath. */
function header(
  title: (Node | string)[],
  { actions = [], crumb, facts, lede, path: at }: HeaderParts = {},
): HTMLElement {
  const text = element(
    "div",
    "page-heading-text",
    element("h1", "page-title", ...title),
    ...(lede === undefined ? [] : [element("p", "lede", ...lede)]),
    ...(at === undefined ? [] : [path(at)]),
  );
  const heading = element("div", "page-heading", text);
  if (actions.length > 0) {
    heading.append(element("div", "page-actions", ...actions));
  }
  return element("header", "page-header", ...(crumb === undefined ? [] : [crumb]), heading, ...(facts ? [facts] : []));
}

function page(...children: Node[]): HTMLElement {
  return element("div", "page", ...children);
}

function facts(entries: readonly (readonly [string, Node | string])[]): HTMLElement {
  const list = element("dl", "facts");
  for (const [term, value] of entries) {
    list.append(element("div", undefined, element("dt", undefined, term), element("dd", undefined, value)));
  }
  return list;
}

/* What one render needs */

/** The worktree the hub is seen from, with what it needs. */
interface Context extends Selection {
  state: AppState;
  route: Route;
  now: Date;
}

/** The address of a view, seen from the worktree already selected. */
function at(context: Context, view: View): string {
  return routeHref(view, context.route.worktree);
}

/** The address of the current view, seen from another worktree. */
function from(worktree: Worktree, view: View): string {
  return routeHref(view, worktree.isMain ? null : worktree.path);
}

function packageLink(context: Context, name: string, className = ""): HTMLAnchorElement {
  return link(at(context, { name: "package", package: name }), className, packageName(name));
}

function branchLink(worktree: Worktree, view: View): HTMLAnchorElement {
  const node = link(
    from(worktree, view),
    "chip",
    icon(worktree.isMain ? "ic-house" : "ic-git-branch"),
    describeWorktree(worktree),
  );
  node.title = `See the hub from ${describeWorktree(worktree)}`;
  return node;
}

function pullLink(pull: PullRequest): HTMLAnchorElement {
  const node = external(
    pull.url,
    "chip",
    icon(pull.isDraft ? "ic-git-pull-request-draft" : "ic-git-pull-request"),
    `#${pull.number}`,
  );
  node.title = pull.title;
  return node;
}

function chips(...items: Node[]): HTMLElement {
  return element("span", "chips", ...items);
}

/** The packages an issue or pull request concerns, as links, by short name. */
function packageChips(context: Context, names: readonly string[]): Node {
  return names.length === 0
    ? element("span", "faint", "None named")
    : chips(...names.map((name) => link(at(context, { name: "package", package: name }), "chip", shortName(name))));
}

function review(pull: PullRequest): HTMLElement {
  return statusNode(describeReview(pull));
}

/* Sidebar */

function renderSidebar(state: AppState, context: Context | null, route: Route): void {
  const { view } = route;
  const tabOf =
    view.name === "package"
      ? "packages"
      : view.name === "output"
        ? "servers"
        : view.name === "run"
          ? "runs"
          : view.name;
  for (const tab of tabs) {
    const target = tab.dataset.view as "overview" | "packages" | "github" | "servers" | "runs";
    tab.href = routeHref({ name: target }, route.worktree);
    if (target === tabOf) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  }
  if (context === null) {
    worktreeName.textContent = "Not found";
    worktreeMeta.textContent = "Choose a worktree";
    worktreeButton.title = "";
    worktreeIcon.className = "ic-circle-alert";
    renderMenu(state, route, null);
    return;
  }
  const { worktree } = context;
  worktreeName.textContent = describeWorktree(worktree);
  // The house icon already says this is the main checkout; its line says what changed in it instead.
  const changes = worktree.changes > 0 ? [`${worktree.changes} uncommitted`] : [];
  worktreeMeta.textContent = (
    worktree.isMain ? (changes.length > 0 ? changes : ["Main checkout"]) : [describeDivergence(worktree), ...changes]
  ).join(" · ");
  worktreeButton.title = worktree.path;
  worktreeIcon.className = worktree.isMain ? "ic-house" : "ic-git-branch";

  for (const [id, { count, title, tone }] of Object.entries(describeSidebar(state, worktree))) {
    const node = document.querySelector<HTMLElement>(`#count-${id}`)!;
    node.hidden = count === 0;
    node.textContent = String(count);
    node.title = title;
    node.className = `count ${tone ?? ""}`.trim();
  }

  renderMenu(state, route, worktree);
}

let worktreeQuery = "";

function worktreeAttentionSeverity(attention: readonly AttentionItem[]): Map<string, "error" | "warning"> {
  const map = new Map<string, "error" | "warning">();
  for (const item of attention) {
    if (item.severity === "error" || !map.has(item.worktree)) {
      map.set(item.worktree, item.severity);
    }
  }
  return map;
}

function renderMenuItems(state: AppState, route: Route, selected: Worktree | null): HTMLElement[] {
  const severities = worktreeAttentionSeverity(state.attention);
  const query = worktreeQuery.trim().toLowerCase();
  const matches = sortWorktrees(state.worktrees).filter((worktree) => {
    if (query === "") {
      return true;
    }
    const pull = pullRequestOf(worktree, state.github.pullRequests);
    const haystack = [describeWorktree(worktree), worktree.path, pull === undefined ? "" : `#${pull.number}`]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
  if (matches.length === 0) {
    return [element("div", "menu-empty", `No worktree matches “${worktreeQuery.trim()}”.`)];
  }
  return matches.map((worktree) => {
    const meta = [worktree.isMain ? "Main checkout" : describeDivergence(worktree)];
    if (worktree.changes > 0) {
      meta.push(`${describeChanges(worktree.changes)} uncommitted`);
    }
    const pull = pullRequestOf(worktree, state.github.pullRequests);
    if (pull !== undefined) {
      meta.push(`#${pull.number}`);
    }
    const isSelected = selected !== null && worktree.path === selected.path;
    const severity = severities.get(worktree.path);
    const item = link(
      from(worktree, route.view),
      "menu-item",
      icon(worktree.isMain ? "ic-house" : "ic-git-branch"),
      element(
        "span",
        "menu-text",
        element("span", "menu-name", describeWorktree(worktree)),
        element("span", "menu-meta", meta.join(" · ")),
      ),
      ...(severity === undefined
        ? []
        : [
            element(
              "span",
              severity === "error" ? "menu-flag danger" : "menu-flag",
              element("span", "visually-hidden", severity === "error" ? "Has error" : "Needs attention"),
            ),
          ]),
      icon(isSelected ? "ic-check" : "", "menu-check"),
    );
    item.title = worktree.path;
    if (isSelected) {
      item.setAttribute("aria-current", "true");
    }
    return item;
  });
}

function renderMenu(state: AppState, route: Route, selected: Worktree | null): void {
  const showFilter = state.worktrees.length > 4 || worktreeQuery !== "";
  const active = worktreeMenu.contains(document.activeElement) ? document.activeElement : null;
  const focusedHref = active instanceof HTMLAnchorElement ? active.getAttribute("href") : null;
  const isFilterFocused = active instanceof HTMLInputElement;
  const caret = isFilterFocused ? ([active.selectionStart, active.selectionEnd] as const) : null;

  const children: Node[] = [];
  if (showFilter) {
    const input = element("input");
    input.type = "search";
    input.placeholder = "Filter worktrees…";
    input.value = worktreeQuery;
    input.setAttribute("aria-label", "Filter worktrees");
    input.addEventListener("input", () => {
      worktreeQuery = input.value;
      if (latest !== undefined) {
        const currentRoute = parseRoute(location.hash);
        const selection = selectWorktree(latest, currentRoute.worktree);
        const list = worktreeMenu.querySelector<HTMLElement>(".menu-list");
        list?.replaceChildren(...renderMenuItems(latest, currentRoute, selection?.worktree ?? null));
      }
    });
    children.push(element("div", "menu-search-wrap", element("label", "menu-search", icon("ic-search"), input)));
  }
  children.push(
    element(
      "div",
      "menu-heading",
      element("span", undefined, "Worktrees"),
      element("span", undefined, String(state.worktrees.length)),
    ),
    element("div", "menu-list", ...renderMenuItems(state, route, selected)),
  );
  worktreeMenu.replaceChildren(...children);
  if (isFilterFocused) {
    const input = worktreeMenu.querySelector<HTMLInputElement>("input");
    input?.focus();
    if (input !== null && caret !== null && caret[0] !== null) {
      input.setSelectionRange(caret[0], caret[1]);
    }
  } else if (focusedHref !== null) {
    worktreeMenu.querySelector<HTMLElement>(`a[href="${CSS.escape(focusedHref)}"]`)?.focus();
  }
}

/** Opens the list under its button; anchor positioning is not in every browser yet, so it is placed by hand. */
worktreeMenu.addEventListener("toggle", (event) => {
  if ((event as ToggleEvent).newState !== "open") {
    worktreeButton.setAttribute("aria-expanded", "false");
    if (worktreeQuery !== "") {
      worktreeQuery = "";
      render();
    }
    return;
  }
  worktreeButton.setAttribute("aria-expanded", "true");
  const box = worktreeButton.getBoundingClientRect();
  worktreeMenu.style.top = `${box.bottom + 4}px`;
  worktreeMenu.style.left = `${box.left}px`;
  worktreeMenu.style.minWidth = `${Math.max(box.width, 256)}px`;
  const filter = worktreeMenu.querySelector<HTMLInputElement>("input");
  if (filter !== null) {
    filter.focus();
  } else {
    (worktreeMenu.querySelector<HTMLElement>('[aria-current="true"]') ?? worktreeMenu.querySelector("a"))?.focus();
  }
});

worktreeMenu.addEventListener("keydown", (event) => {
  const items = [...worktreeMenu.querySelectorAll<HTMLElement>("a")];
  if (items.length === 0) {
    return;
  }
  const active = document.activeElement as HTMLElement | null;
  if (active instanceof HTMLInputElement) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[0]?.click();
    }
    return;
  }
  const index = items.indexOf(active as HTMLElement);
  const next =
    event.key === "ArrowDown"
      ? items[(index + 1) % items.length]
      : event.key === "ArrowUp"
        ? items[(index - 1 + items.length) % items.length]
        : event.key === "Home"
          ? items[0]
          : event.key === "End"
            ? items.at(-1)
            : undefined;
  if (next !== undefined) {
    event.preventDefault();
    next.focus();
  }
});

worktreeMenu.addEventListener("click", (event) => {
  if ((event.target as Element).closest("a") !== null) {
    worktreeMenu.hidePopover();
  }
});

/* Notices */

const NOTICE_ICONS = { danger: "ic-circle-alert", info: "ic-package", pending: "ic-loader-circle" } as const;

function noticeNode(notice: Notice | null, infoIcon: string = NOTICE_ICONS.info): HTMLElement[] {
  if (notice === null) {
    return [];
  }
  const { text, title, tone } = notice;
  if (tone === "pending") {
    return [element("p", "empty status-text", icon(NOTICE_ICONS.pending, "spin"), text)];
  }
  return [
    element(
      "div",
      tone === "danger" ? "notice danger" : "notice",
      icon(tone === "danger" ? NOTICE_ICONS.danger : infoIcon),
      element("div", undefined, ...(title === null ? [] : [element("strong", undefined, `${title} `)]), text),
    ),
  ];
}

/** Why this worktree shows no packages, or that it shows old ones; empty when they read fine. */
function packageNotices(context: Context): HTMLElement[] {
  const notice = describePackagesNotice(context.worktree, context.state.worktrees);
  const nodes = noticeNode(notice);
  const main = context.state.worktrees.find(({ isMain }) => isMain);
  if (notice?.offersMainCheckout === true && main !== undefined) {
    nodes[0]!.lastElementChild!.append(" ", link(from(main, context.route.view), "", "See the main checkout"));
  }
  return nodes;
}

function gitHubNotice(context: Context): HTMLElement[] {
  return noticeNode(describeGitHubNotice(context.state.github));
}

/* Overview */

/** A small square that names what a row is about, toned by how much it matters. */
function iconTile(name: string, tone = ""): HTMLElement {
  return element("span", `icon-tile ${tone}`.trim(), icon(name));
}

// One part of a segmented metric bar: how many, what they are, and the tone they are drawn in.
interface Slice {
  count: number;
  text: string;
  tone: string;
}

function commitCount(count: number): string {
  return `${count} ${count === 1 ? "commit" : "commits"}`;
}

/**
 * A KPI metric card with a thin segmented horizontal proportion bar (Apple Storage / Linear style)
 * and a scannable legend beneath.
 */
function metricCard(
  href: string,
  iconName: string,
  title: string,
  slices: readonly Slice[],
  empty: string,
): HTMLElement {
  const parts = slices.filter(({ count }) => count > 0);
  const total = parts.reduce((sum, { count }) => sum + count, 0);
  const bar = element(
    "div",
    "seg-bar",
    ...parts.map(({ count, text, tone }) => {
      const segment = element("span", `seg-part ${tone}`.trim());
      segment.style.flexGrow = String(count);
      segment.title = `${text}: ${count}`;
      return segment;
    }),
  );
  bar.setAttribute("role", "presentation");
  return element(
    "section",
    "card metric-card",
    element(
      "div",
      "metric-head",
      link(href, "chart-title", icon(iconName), title, icon("ic-arrow-right", "go")),
      element("span", total === 0 ? "metric-total zero" : "metric-total", String(total)),
    ),
    bar,
    element(
      "ul",
      "chart-legend",
      ...(total === 0
        ? [element("li", "chart-empty", empty)]
        : parts.map(({ count, text, tone }) =>
            element(
              "li",
              undefined,
              element("span", `dot ${tone}`.trim()),
              element("span", "chart-label", text),
              element("span", "chart-count", String(count)),
            ),
          )),
    ),
  );
}

// Skeleton metric card shown while initial data loads so the 4-column grid stays steady.
function skeletonCard(href: string, iconName: string, title: string): HTMLElement {
  const card = element(
    "section",
    "card metric-card",
    element(
      "div",
      "metric-head",
      link(href, "chart-title", icon(iconName), title, icon("ic-arrow-right", "go")),
      element("span", "metric-total zero", "–"),
    ),
    element("div", "skeleton-bar"),
    element("div", "skeleton-line mid"),
    element("div", "skeleton-line short"),
  );
  card.setAttribute("aria-busy", "true");
  return card;
}

/** Published packages by where their release stands. */
function releaseSlices(packages: readonly PackageInfo[]): Slice[] {
  const releases = packages.flatMap(({ isPrivate, release }) => (isPrivate || release === null ? [] : [release]));
  const count = (test: (release: (typeof releases)[number]) => boolean): number => releases.filter(test).length;
  return [
    { count: count(({ commitsSince, tag }) => tag !== null && commitsSince === 0), text: "Released", tone: "success" },
    {
      count: count(({ commitsSince, isVersionRaised, tag }) => tag !== null && commitsSince > 0 && isVersionRaised),
      text: "Version raised",
      tone: "mid",
    },
    {
      count: count(({ commitsSince, isVersionRaised, tag }) => tag !== null && commitsSince > 0 && !isVersionRaised),
      text: "Unreleased",
      tone: "warning",
    },
    { count: count(({ tag }) => tag === null), text: "Never released", tone: "soft" },
  ];
}

/** Open pull requests by where their review stands. */
function pullSlices(pulls: readonly PullRequest[]): Slice[] {
  const open = pulls.filter(({ isDraft }) => !isDraft);
  const decided = (decision: string): number => open.filter(({ reviewDecision }) => reviewDecision === decision).length;
  const approved = decided("APPROVED");
  const changes = decided("CHANGES_REQUESTED");
  return [
    { count: approved, text: "Approved", tone: "success" },
    { count: changes, text: "Changes requested", tone: "warning" },
    { count: open.length - approved - changes, text: "Awaiting review", tone: "mid" },
    { count: pulls.length - open.length, text: "Draft", tone: "soft" },
  ];
}

/** Open issues by their `type:` label: what is broken first, then what is asked for, then the rest. */
function issueSlices(issues: readonly Issue[]): Slice[] {
  const typed = (label: string): number => issues.filter(({ labels }) => labels.includes(label)).length;
  const bugs = typed("type:bug");
  const security = typed("type:security");
  const features = typed("type:feature");
  return [
    { count: security, text: "Security", tone: "danger" },
    { count: bugs, text: "Bugs", tone: "warning" },
    { count: features, text: "Features", tone: "mid" },
    { count: Math.max(0, issues.length - bugs - security - features), text: "Other", tone: "soft" },
  ];
}

function renderCharts(context: Context): HTMLElement {
  const packagesView = at(context, { name: "packages" });
  const gitHubView = at(context, { name: "github" });
  const { github } = context.state;
  const cards: HTMLElement[] = [];
  if (context.worktree.packages !== null) {
    cards.push(
      metricCard(
        packagesView,
        "ic-package",
        "Releases",
        releaseSlices(context.worktree.packages),
        "No published package",
      ),
    );
  } else if (context.worktree.isReading) {
    cards.push(skeletonCard(packagesView, "ic-package", "Releases"));
  }
  if (github.readAt !== null) {
    cards.push(
      metricCard(
        gitHubView,
        "ic-git-pull-request",
        "Pull requests",
        pullSlices(github.pullRequests),
        "No open pull request",
      ),
      metricCard(gitHubView, "ic-circle-dot", "Issues", issueSlices(github.issues), "No open issue"),
    );
  } else if (github.isReading) {
    cards.push(
      skeletonCard(gitHubView, "ic-git-pull-request", "Pull requests"),
      skeletonCard(gitHubView, "ic-circle-dot", "Issues"),
    );
  }
  cards.push(runningCard(context));
  return element("div", "metric-grid", ...cards);
}

/** Where an attention item's title leads: its package or its run, seen from its own worktree; none for the rest. */
function attentionHref(item: AttentionItem, worktree: Worktree | undefined): string | null {
  if (worktree === undefined || item.target === null) {
    return null;
  }
  const { target } = item;
  return target.kind === "package"
    ? from(worktree, { name: "package", package: target.package })
    : target.kind === "run"
      ? from(worktree, { name: "run", id: target.run })
      : null;
}

/** What an attention item is about, as the icon of its row; one about a whole worktree shows a folder. */
const ATTENTION_ICONS = { package: "ic-package", run: "ic-list-checks", server: "ic-server" } as const;

function attentionRow(
  severity: AttentionItem["severity"],
  iconName: string,
  title: Node,
  detail: Node,
  actions: readonly Node[],
  hasLink = false,
): HTMLElement {
  return element(
    "li",
    `attention-item ${severity}${hasLink ? " has-link" : ""}`,
    iconTile(iconName, severity === "error" ? "danger" : "warning"),
    element("div", "attention-text", title, detail),
    ...(actions.length === 0 ? [] : [element("span", "row-actions", ...actions)]),
  );
}

function renderAttentionItem(item: AttentionItem, context: Context): HTMLElement {
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === item.worktree);
  const href = attentionHref(item, worktree);
  const title: (Node | string)[] = [
    element("span", "visually-hidden", item.severity === "error" ? "Error: " : "Warning: "),
    item.title,
  ];
  const actions: Node[] = [];
  const server =
    item.target?.kind === "server"
      ? context.state.servers.servers.find(({ pid }) => item.target?.kind === "server" && pid === item.target.pid)
      : undefined;
  if (server !== undefined) {
    actions.push(stopButton(server, item.worktree));
  }
  // The main checkout is where the app opens, so only a branch is worth naming.
  if (worktree !== undefined && !worktree.isMain) {
    actions.push(branchLink(worktree, { name: "overview" }));
  }
  const detail = element("p", undefined, item.detail);
  detail.title = item.detail;
  return attentionRow(
    item.severity,
    item.target === null ? "ic-folder-git-2" : ATTENTION_ICONS[item.target.kind],
    href === null
      ? element("strong", undefined, ...title)
      : link(href, "attention-title", element("strong", undefined, ...title), icon("ic-arrow-right", "go")),
    detail,
    actions,
    href !== null,
  );
}

/**
 * One worktree's packages with unreleased changes as a single row of links, each with its commits since the release,
 * in place of a row and a sentence per package that all say the same thing.
 */
function unreleasedRow(worktree: Worktree, items: readonly AttentionItem[]): HTMLElement {
  const commits = new Map(worktree.packages?.map((info) => [info.package, info.release?.commitsSince ?? 0]) ?? []);
  const names = items
    .flatMap(({ target }) => (target?.kind === "package" ? [target.package] : []))
    .sort((a, b) => (commits.get(b) ?? 0) - (commits.get(a) ?? 0) || a.localeCompare(b));
  const where = worktree.isMain ? "" : ` on ${describeWorktree(worktree)}`;
  return attentionRow(
    items[0]!.severity,
    "ic-package",
    element(
      "strong",
      undefined,
      `${names.length} ${names.length === 1 ? "package has" : "packages have"} unreleased changes${where}`,
    ),
    chips(
      ...names.map((name) => {
        const count = commits.get(name) ?? 0;
        const node = link(
          from(worktree, { name: "package", package: name }),
          "chip",
          shortName(name),
          element("span", "chip-count", String(count)),
        );
        node.title = `${commitCount(count)} since the last release`;
        return node;
      }),
    ),
    [],
  );
}

/** What needs attention, first on the Overview: errors first, each worktree's unreleased packages folded into one row. */
function attentionGroup(context: Context): HTMLElement | null {
  const { attention, worktrees } = context.state;
  if (attention.length === 0) {
    return null;
  }
  const rows: HTMLElement[] = [];
  const unreleased = new Map<string, AttentionItem[]>();
  for (const item of attention.toSorted((a, b) => Number(b.severity === "error") - Number(a.severity === "error"))) {
    if (isUnreleasedItem(item)) {
      unreleased.set(item.worktree, [...(unreleased.get(item.worktree) ?? []), item]);
    } else {
      rows.push(renderAttentionItem(item, context));
    }
  }
  for (const [path, items] of unreleased) {
    const worktree = worktrees.find((candidate) => candidate.path === path);
    if (worktree === undefined) {
      rows.push(...items.map((item) => renderAttentionItem(item, context)));
    } else {
      rows.push(unreleasedRow(worktree, items));
    }
  }
  return group("Needs attention", attention.length, element("ul", "card list", ...rows));
}

/** How many running things the card names before it leaves the rest to the Servers page. */
const RUNNING_SHOWN = 4;

/**
 * Everything running on the machine now as a clean full-width activity card: live count in the header
 * and each running server or check below with its port or age.
 */
function runningCard(context: Context): HTMLElement {
  const byPath = new Map(context.state.worktrees.map((worktree) => [worktree.path, worktree]));
  const branch = (path: string | null): string => {
    const worktree = path === null ? undefined : byPath.get(path);
    if (worktree === undefined) {
      return path === null ? "" : "removed";
    }
    return worktree.isMain ? "" : describeWorktree(worktree);
  };
  const name = (text: string, path: string | null): HTMLElement => {
    const where = branch(path);
    return element("span", "chart-label", text, ...(where === "" ? [] : [element("span", "faint", ` · ${where}`)]));
  };
  const servers = serverRowsOf(context.state).filter(isRunning);
  const runs = context.state.runs.filter(({ exitedAt }) => exitedAt === null).toReversed();
  const rows: HTMLElement[] = [
    ...servers.map((row) => {
      const ports = row.server?.ports ?? [];
      const pkg = row.server?.package ?? row.started?.package ?? null;
      const script = row.server?.script ?? row.started?.script ?? null;
      const text = pkg === null || script === null ? describeServerRow(row) : `${shortName(pkg)} ${script}`;
      const label = name(text, row.server?.worktree ?? row.started?.worktree ?? null);
      label.title = describeServerRow(row);
      return element(
        "li",
        "running-row",
        ports.length > 0
          ? element("span", "live-dot", element("span", "visually-hidden", "Listening"))
          : icon("ic-loader-circle", "spin muted"),
        row.started === null ? label : outputLink(context, { id: row.started.id, kind: "servers" }, "", label),
        ports.length === 0
          ? element("span", "chart-count faint", "Starting")
          : external(`http://localhost:${ports[0]}/`, "chart-count port-link", `:${ports[0]}`),
      );
    }),
    ...runs.map((run) =>
      element(
        "li",
        "running-row",
        icon("ic-loader-circle", "spin muted"),
        outputLink(
          context,
          { id: run.id, kind: "runs" },
          "",
          name(describeRun(run).replace(/^hub /, ""), run.worktree),
        ),
        element("span", "chart-count faint", describeAge(run.startedAt, context.now)),
      ),
    ),
  ];
  const total = servers.length + runs.length;
  const shown = rows.length > RUNNING_SHOWN + 1 ? rows.slice(0, RUNNING_SHOWN) : rows;
  const bar = element(
    "div",
    "seg-bar",
    ...(servers.length > 0
      ? [
          (() => {
            const s = element("span", "seg-part success");
            s.style.flexGrow = String(servers.length);
            s.title = `Servers: ${servers.length}`;
            return s;
          })(),
        ]
      : []),
    ...(runs.length > 0
      ? [
          (() => {
            const r = element("span", "seg-part mid");
            r.style.flexGrow = String(runs.length);
            r.title = `Checks: ${runs.length}`;
            return r;
          })(),
        ]
      : []),
  );
  bar.setAttribute("role", "presentation");
  return element(
    "section",
    "card metric-card",
    element(
      "div",
      "metric-head",
      link(at(context, { name: "servers" }), "chart-title", icon("ic-server"), "Running", icon("ic-arrow-right", "go")),
      element("span", total === 0 ? "metric-total zero" : "metric-total", String(total)),
    ),
    bar,
    element(
      "ul",
      "chart-legend running-legend",
      ...(total === 0
        ? [element("li", "chart-empty", "No servers or checks running")]
        : [
            ...shown,
            ...(shown.length < rows.length ? [element("li", "chart-more", `${rows.length - shown.length} more`)] : []),
          ]),
    ),
  );
}

/**
 * Commits ahead of and behind main, in words, faint when there is nothing to merge either way; `naming` adds "main"
 * where no column heading says what the count is against.
 */
function aheadBehind(worktree: Worktree, naming = false): HTMLElement {
  const words = describeDivergence(worktree);
  const quiet = words === "Up to date" || words === "Not compared";
  const text = !naming || words === "Not compared" ? words : quiet ? "Up to date with main" : `${words} main`;
  const node = element("span", quiet ? "ahead-behind faint" : "ahead-behind", text);
  node.title = `Commits against main: ${words.toLowerCase()}`;
  return node;
}

function uncommitted(worktree: Worktree): HTMLElement {
  const node = element(
    "span",
    worktree.changes === 0 ? "changes faint" : "changes",
    worktree.changes === 0 ? "Clean" : describeChanges(worktree.changes),
  );
  node.title = worktree.changes === 0 ? "No uncommitted change" : `${describeChanges(worktree.changes)} uncommitted`;
  return node;
}

/** The selected worktree's state in one line under the title. */
function worktreeLine(context: Context): HTMLElement {
  const { worktree, state } = context;
  const pull = pullRequestOf(worktree, state.github.pullRequests);
  const isInitialRead = worktree.packages === null && worktree.isReading;
  const items: Node[] = [];
  if (!worktree.isMain) {
    items.push(element("span", undefined, icon("ic-git-compare-arrows"), aheadBehind(worktree, true)));
  }
  if (worktree.changes > 0) {
    items.push(
      element("span", undefined, icon("ic-file-pen-line"), `${describeChanges(worktree.changes)} uncommitted`),
    );
  } else if (!worktree.isMain || (state.attention.length === 0 && !isInitialRead)) {
    items.push(element("span", undefined, icon("ic-file-pen-line"), "Working tree clean"));
  }
  if (pull !== undefined) {
    items.push(element("span", undefined, pullLink(pull), review(pull)));
  }
  if (worktree.isReading) {
    items.push(element("span", undefined, icon("ic-loader-circle", "spin"), "Reading packages…"));
  } else if (state.attention.length === 0 && worktree.packages !== null) {
    // Only claim all-clear once packages have actually been read.
    items.push(element("span", "all-clear", icon("ic-circle-check"), "Nothing needs attention"));
  }
  return element("div", "status-line", ...items);
}

function renderOverview(context: Context): HTMLElement {
  const { worktree } = context;
  const notices = worktree.packages === null && worktree.isReading ? [] : packageNotices(context);
  const attention = attentionGroup(context);
  const charts = renderCharts(context);
  return page(
    header([worktree.isMain ? "Overview" : describeWorktree(worktree)], {
      actions: [openButton(worktree)],
      facts: worktreeLine(context),
    }),
    ...notices,
    // Spec: answer "what needs my attention?" before anything else; adjacent cards share one uniform 1rem gap.
    attention === null ? charts : element("div", "card-stack", attention, charts),
  );
}

/* Packages */

/** Commits since the release in a few words: how many, and whether the version already carries them. */
function releaseCell(info: PackageInfo, isMain: boolean): HTMLTableCellElement {
  const { release } = info;
  if (info.isPrivate) {
    return element("td", "faint", "–");
  }
  if (release === null) {
    return element("td", "faint", "Unknown");
  }
  if (release.tag === null) {
    return element("td", "faint", "Never released");
  }
  if (release.commitsSince === 0) {
    return element("td", "faint", "Up to date");
  }
  const cell = element(
    "td",
    undefined,
    release.isVersionRaised
      ? statusNode({ kind: "success", text: `${commitCount(release.commitsSince)}, raised` })
      : // Every branch carries commits since the release by design; only on main is that something to act on.
        statusNode({ kind: isMain ? "warning" : "plain", text: commitCount(release.commitsSince) }),
  );
  cell.title = describeRelease(info).text;
  return cell;
}

/** This worktree's version, with npm's after it when npm serves another. */
function versionCell(context: Context, info: PackageInfo): HTMLTableCellElement {
  const npm = describeRegistry(info, context.state.registry.versions);
  const cell = element("td", "version-cell", info.version ?? "–");
  if (npm !== null && npm !== info.version) {
    cell.append(element("span", "faint", npm === "Not published" || npm === "Unknown" ? npm : `npm ${npm}`));
  }
  return cell;
}

/** Pull requests, issues, and branches on a package, counted in words; only what there is. */
function workCell(work: PackageWork | undefined): HTMLTableCellElement {
  const counts = [
    [work?.pullRequests.length ?? 0, "PR", "PRs"],
    [work?.issues.length ?? 0, "issue", "issues"],
    [work?.branches.length ?? 0, "branch", "branches"],
  ] as const;
  const shown = counts
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);
  return element("td", undefined, element("span", "work", shown.join(", ")));
}

/** The package's name, with a badge for a state that is not the default, or for facts that could not be read. */
function nameCell(context: Context, info: PackageInfo): HTMLTableCellElement {
  const badges = packageBadges(info).filter((node) => node.textContent !== "Internal");
  if (info.errors.length > 0) {
    const problem = badge("Unreadable", "danger");
    problem.title = info.errors.join("\n");
    badges.push(problem);
  }
  const cell = rowHeader(element("div", "cell-name", packageLink(context, info.package, "cover"), ...badges));
  cell.title = info.location;
  return cell;
}

/** The package list's search and type, kept here because every event rebuilds the page. */
const packageView: { filter: PackageFilter; query: string } = { filter: "all", query: "" };

const PACKAGE_TYPES: Record<PackageType, readonly [string, string, string]> = {
  app: ["App", "Apps", "ic-app-window"],
  private: ["Private", "Private", "ic-lock"],
  public: ["Public", "Public", "ic-globe"],
};

/** The search box and the types over the package list, each type with how many packages it holds. */
function packageControls(packages: readonly PackageInfo[]): HTMLElement {
  const search = element("input", "search-input");
  search.type = "search";
  search.placeholder = "Search packages…";
  search.value = packageView.query;
  search.dataset.focusKey = "package-search";
  search.setAttribute("aria-label", "Search packages by name or description");
  search.addEventListener("input", () => {
    packageView.query = search.value;
    render();
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && search.value !== "") {
      event.preventDefault();
      packageView.query = "";
      render();
    }
  });
  let searchEnd: HTMLElement;
  if (packageView.query === "") {
    searchEnd = element("kbd", "kbd", "/");
    searchEnd.setAttribute("aria-hidden", "true");
  } else {
    const clear = element(
      "button",
      "icon-button search-clear",
      icon("ic-x"),
      element("span", "visually-hidden", "Clear search"),
    );
    clear.type = "button";
    clear.title = "Clear search";
    clear.dataset.focusKey = "package-search-clear";
    clear.addEventListener("click", () => {
      packageView.query = "";
      render();
      main.querySelector<HTMLInputElement>('[data-focus-key="package-search"]')?.focus();
    });
    searchEnd = clear;
  }
  const choices: [PackageFilter, string, string, number][] = [
    ["all", "All", "ic-layers", packages.length],
    ...(["public", "private", "app"] as const).map((type): [PackageFilter, string, string, number] => [
      type,
      PACKAGE_TYPES[type][1],
      PACKAGE_TYPES[type][2],
      packages.filter((info) => packageType(info) === type).length,
    ]),
  ];
  const filters = element(
    "div",
    "segmented scrolls",
    ...choices
      .filter(([value, , , count]) => value === "all" || count > 0)
      .map(([value, label, iconName, count]) => {
        const button = element("button", "segment", icon(iconName), label, element("span", "tab-count", String(count)));
        button.type = "button";
        button.setAttribute("aria-pressed", String(packageView.filter === value));
        button.dataset.focusKey = `package-filter-${value}`;
        button.dataset.tabKey = value;
        button.addEventListener("click", () => {
          packageView.filter = value;
          render();
        });
        return button;
      }),
  );
  filters.dataset.tabGroup = "package-filter";
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Type");
  return element("div", "list-controls", element("label", "search", icon("ic-search"), search, searchEnd), filters);
}

/** A package's type in a word, led by its icon. */
function typeCell(info: PackageInfo): HTMLTableCellElement {
  const [label, , iconName] = PACKAGE_TYPES[packageType(info)];
  return element("td", "type-cell", icon(iconName), label);
}

function renderPackages(context: Context): HTMLElement {
  const { worktree } = context;
  const sections: HTMLElement[] = [];
  if (worktree.packages !== null) {
    const shown = selectPackages(worktree.packages, packageView);
    sections.push(packageControls(worktree.packages));
    if (shown.length === 0) {
      const clear = element("button", "text-button", "Clear filters");
      clear.type = "button";
      clear.dataset.focusKey = "package-clear-filters";
      clear.addEventListener("click", () => {
        packageView.query = "";
        packageView.filter = "all";
        render();
      });
      const query = packageView.query.trim();
      const message = query === "" ? "No packages in this category." : `No package matches “${query}”.`;
      sections.push(element("div", "empty-state", element("p", "empty", message), clear));
    } else {
      const typeOrder: Record<PackageType, number> = { app: 2, private: 1, public: 0 };
      const work = (info: PackageInfo): PackageWork | undefined => context.work.get(info.package);
      sections.push(
        dataTable<PackageInfo>(
          "packages",
          [
            { label: "Package", sortBy: (info) => info.package.replace(/^@[^/]+\//, "") },
            { label: "Type", sortBy: (info) => typeOrder[packageType(info)] },
            { label: "Version", sortBy: (info) => info.version },
            {
              descendingFirst: true,
              label: "Since release",
              sortBy: (info) => (info.release?.tag ? info.release.commitsSince : null),
            },
            { className: "number", descendingFirst: true, label: "Gzip", sortBy: gzipTotal },
            { descendingFirst: true, label: "Work", sortBy: (info) => openWork(work(info)) || null },
          ],
          shown,
          (info) => {
            const size = describeSize(info);
            return element(
              "tr",
              "row-link",
              nameCell(context, info),
              typeCell(info),
              versionCell(context, info),
              releaseCell(info, worktree.isMain),
              element("td", size === null ? "number faint" : "number", size ?? "–"),
              workCell(work(info)),
            );
          },
          { column: "Package", descending: false },
        ),
      );
    }
  }
  return page(
    header(["Packages", ...(worktree.isMain ? [] : [element("span", "page-tag", describeWorktree(worktree))])]),
    ...packageNotices(context),
    ...sections,
  );
}

/* One package */

/** How far a pull request's review has come, as a number a table orders by: approved first, drafts last. */
function reviewRank(pull: PullRequest): number {
  if (pull.isDraft) {
    return 0;
  }
  return pull.reviewDecision === "APPROVED" ? 3 : pull.reviewDecision === "CHANGES_REQUESTED" ? 1 : 2;
}

function pullRows(context: Context, pulls: readonly PullRequest[], withPackages: boolean): HTMLElement {
  if (pulls.length === 0) {
    return element("p", "empty", "No open pull request.");
  }
  const branches = new Map(
    context.state.worktrees.flatMap((worktree) => (worktree.branch === null ? [] : [[worktree.branch, worktree]])),
  );
  const packagesOf = (pull: PullRequest): string[] => packagesChangedBy(pull, context.state.worktrees, context.names);
  const columns: Column<PullRequest>[] = [
    { label: "Pull request", sortBy: (pull) => pull.number, descendingFirst: true },
    ...(withPackages
      ? [{ label: "Packages", sortBy: (pull: PullRequest) => packagesOf(pull).map(shortName).join(" ") || null }]
      : []),
    { label: "Branch", sortBy: (pull) => pull.branch },
    { descendingFirst: true, label: "Review", sortBy: reviewRank },
    { descendingFirst: true, label: "Updated", sortBy: (pull) => timeOf(pull.updatedAt) },
  ];
  return dataTable(withPackages ? "pulls" : "package-pulls", columns, pulls, (pull) => {
    const local = branches.get(pull.branch);
    const title = rowHeader(
      element(
        "div",
        "cell-main cell-title",
        icon(pull.isDraft ? "ic-git-pull-request-draft" : "ic-git-pull-request", "row-icon"),
        external(
          pull.url,
          "title-link",
          element("span", "faint", `#${pull.number} `),
          pull.title,
          icon("ic-arrow-up-right", "out"),
        ),
      ),
    );
    return element(
      "tr",
      undefined,
      title,
      ...(withPackages ? [element("td", undefined, packageChips(context, packagesOf(pull)))] : []),
      element(
        "td",
        undefined,
        local === undefined ? element("span", "muted", pull.branch) : branchLink(local, context.route.view),
      ),
      element("td", undefined, review(pull)),
      element("td", "faint", describeAge(pull.updatedAt, context.now)),
    );
  });
}

function issueRows(context: Context, issues: readonly Issue[], withPackages: boolean): HTMLElement {
  if (issues.length === 0) {
    return element("p", "empty", "No open issue.");
  }
  const packagesOf = (issue: Issue): string[] => packagesOfIssue(issue, context.names);
  const columns: Column<Issue>[] = [
    { descendingFirst: true, label: "Issue", sortBy: (issue) => issue.number },
    ...(withPackages
      ? [{ label: "Packages", sortBy: (issue: Issue) => packagesOf(issue).map(shortName).join(" ") || null }]
      : []),
    { descendingFirst: true, label: "Updated", sortBy: (issue) => timeOf(issue.updatedAt) },
  ];
  return dataTable(withPackages ? "issues" : "package-issues", columns, issues, (issue) =>
    element(
      "tr",
      undefined,
      rowHeader(
        element(
          "div",
          "cell-main cell-title",
          icon("ic-circle-dot", "row-icon"),
          external(
            issue.url,
            "title-link",
            element("span", "faint", `#${issue.number} `),
            issue.title,
            icon("ic-arrow-up-right", "out"),
          ),
        ),
      ),
      ...(withPackages ? [element("td", undefined, packageChips(context, packagesOf(issue)))] : []),
      element("td", "faint", describeAge(issue.updatedAt, context.now)),
    ),
  );
}

/** A short label for a state that is not the default, such as an experimental or internal package. */
function badge(text: string, tone = ""): HTMLElement {
  return element("span", `badge ${tone}`.trim(), text);
}

/** What sets the package apart from the usual published, listed, active one; nothing when it is that. */
function packageBadges(info: PackageInfo): HTMLElement[] {
  const badges: HTMLElement[] = [];
  const status = (info.status ?? "").toLowerCase();
  if (status !== "" && status !== "active") {
    badges.push(
      badge(describePackageStatus({ errors: [], status: info.status }).text, status === "deprecated" ? "warning" : ""),
    );
  }
  if (info.isPrivate) {
    badges.push(badge("Internal"));
  } else if (info.metadata?.listed === false) {
    badges.push(badge("Unlisted"));
  }
  return badges;
}

/** One line of a checklist: a mark for how it stands, what is checked, and what was found. */
function checkRow(kind: "success" | "warning" | "faint", name: string, ...found: (Node | string)[]): HTMLElement {
  const mark =
    kind === "success"
      ? icon("ic-circle-check", "success")
      : kind === "warning"
        ? icon("ic-triangle-alert", "warning")
        : icon("ic-circle-dashed", "faint");
  return element(
    "li",
    "check-row",
    mark,
    element("span", "check-name", name),
    element("span", "check-found", ...found),
  );
}

/** The package's documentation as a checklist: its required files, its translations, and the documentation site. */
function documentationRows(info: PackageInfo): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const files = (names: readonly string[]): HTMLElement =>
    element("span", "file-list", ...names.map((file) => element("code", undefined, file)));
  if (info.documentation === null) {
    // No rule asks this package for files, so there is nothing to tick.
  } else if (info.documentation === undefined) {
    rows.push(checkRow("faint", "Required files", "Not reported"));
  } else if (info.documentation.missing.length === 0) {
    rows.push(checkRow("success", "Required files", "All present"));
  } else {
    rows.push(
      checkRow(
        "warning",
        "Required files",
        `${info.documentation.missing.length} missing`,
        files(info.documentation.missing),
      ),
    );
  }
  const translations = info.translations;
  if (translations !== null && translations.count > 0) {
    const behind = [...translations.stale, ...translations.unsourced];
    rows.push(
      behind.length === 0
        ? checkRow("success", "Translations", `${translations.count} follow their English`)
        : checkRow(
            "warning",
            "Translations",
            `${behind.length} of ${translations.count} behind their English`,
            files(behind),
          ),
    );
  }
  if (info.metadata) {
    const versions = info.metadata.docsVersions?.length ?? 0;
    rows.push(
      info.metadata.documented
        ? checkRow("success", "Docs site", versions > 1 ? `${versions} versions` : "Published")
        : checkRow("faint", "Docs site", "Not on it"),
    );
  }
  return rows;
}

/* Package page */

/** Where the documentation site publishes a package's pages, as `packages/site` builds the address from its slug. */
const DOCS_URL = "https://docs.codenhub.dev";

const PACKAGE_TAB_LABELS: Record<PackageTab, string> = {
  checks: "Checks",
  overview: "Overview",
  size: "Size",
  work: "Open work",
};

/** Each tab's icon, the same one the sidebar and the overview's cards give what it holds. */
const PACKAGE_TAB_ICONS: Record<PackageTab, string> = {
  checks: "ic-list-checks",
  overview: "ic-layout-dashboard",
  size: "ic-weight",
  work: "ic-git-pull-request",
};

/** The checks a package's page lists, in the order `verify` runs them; `verify` itself is the way to run them all. */
const PACKAGE_CHECKS = RUN_COMMANDS.filter((command) => command !== "verify");

/** How a check last ended, or `null` when it never ran here. A step left running by a run that ended did not finish. */
function resultStatus(result: CheckResult): Status | null {
  if (result.run === null) {
    return null;
  }
  if (result.step === null) {
    return describeRunState(result.run);
  }
  return result.step.status === "running" && result.run.exitedAt !== null
    ? { kind: "faint", text: "Did not finish" }
    : describeStepStatus(result.step);
}

/** How the checks stand together: one running, one failed, every one passed, or nothing to say while some never ran. */
function checksKind(results: readonly CheckResult[]): Status["kind"] | null {
  const kinds = results.map((result) => resultStatus(result)?.kind ?? null);
  if (kinds.includes("pending")) {
    return "pending";
  }
  if (kinds.includes("danger")) {
    return "danger";
  }
  return kinds.every((kind) => kind === "success") ? "success" : null;
}

/** The checks as one line of words, such as "5 passed, 1 failed, 1 not run". */
function checksSummary(results: readonly CheckResult[]): string {
  const counts = new Map<string, number>();
  for (const result of results) {
    const status = resultStatus(result);
    const word = status === null ? "not run" : status.kind === "pending" ? "running" : status.text.toLowerCase();
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts].map(([word, count]) => `${count} ${word}`).join(", ");
}

/** The latest full run of every check for the package, if any. */
function latestVerify(context: Context, name: string): Run | undefined {
  return runsFor(context.state.runs, context.worktree.path, name).find((run) => run.command === "verify");
}

/** The checks in the order they run, one segment each, colored by how it last ended and named beneath when wide. */
function checkStrip(results: readonly CheckResult[], labeled: boolean, keyPrefix?: string): HTMLElement {
  return element(
    "ol",
    labeled ? "check-strip labeled" : "check-strip",
    ...results.map((result) => {
      const status = resultStatus(result);
      const kind = status?.kind ?? "never";
      const segment = element(
        "li",
        `strip-step ${kind}`,
        element("span", "strip-bar"),
        element("span", labeled ? "strip-label" : "visually-hidden", result.command),
        element("span", "visually-hidden", `: ${status?.text ?? "Not run"}`),
      );
      if (keyPrefix !== undefined) {
        segment.dataset.stripKey = `${keyPrefix}:${result.command}`;
        segment.dataset.stripKind = kind;
      }
      segment.title = `${result.command}: ${status?.text ?? "Not run yet"}`;
      return segment;
    }),
  );
}

/** Runs every check of the package in turn, or stops the run under way. */
function verifyButton(context: Context, name: string, tier: "primary" | "" = "primary"): HTMLElement {
  const running = latestVerify(context, name);
  if (running !== undefined && canStopRun(running)) {
    return stopRunButton(running);
  }
  const focusKey = `verify-${context.worktree.path}-${name}`;
  const button = actionButton(
    "Run all checks",
    "ic-play",
    () => {
      void act(focusKey, () => api.startRun({ command: "verify", packages: [name], worktree: context.worktree.path }));
    },
    { focusKey, tier },
  );
  button.title = "Runs hub verify: every check below, in order, stopping at the first failure.";
  return button;
}

/** What a tab holds that is worth seeing before opening it: how the checks stand, or how much work is open. */
function packageTabMark(context: Context, info: PackageInfo, work: PackageWork, tab: PackageTab): Node[] {
  if (tab === "checks") {
    const runs = runsFor(context.state.runs, context.worktree.path, info.package);
    const kind = checksKind(checkResults(runs, info.package, PACKAGE_CHECKS));
    return kind === null ? [] : [statusNode({ kind, text: "" })];
  }
  if (tab === "work") {
    const count = work.pullRequests.length + work.issues.length;
    return count === 0 ? [] : [element("span", "tab-count", String(count))];
  }
  return [];
}

function packageTabBar(context: Context, info: PackageInfo, work: PackageWork, current: PackageTab): HTMLElement {
  const nav = element(
    "nav",
    "page-tabs",
    ...packageTabs(info).map((tab) => {
      const anchor = link(
        at(context, { name: "package", package: info.package, ...(tab === "overview" ? {} : { tab }) }),
        "page-tab",
        icon(PACKAGE_TAB_ICONS[tab]),
        PACKAGE_TAB_LABELS[tab],
        ...packageTabMark(context, info, work, tab),
      );
      if (tab === current) {
        anchor.setAttribute("aria-current", "page");
      }
      anchor.dataset.tabKey = tab;
      return anchor;
    }),
  );
  nav.dataset.tabGroup = "package-tabs";
  nav.setAttribute("aria-label", "Package");
  return nav;
}

/** Where the package lives outside this app: its documentation, its demo, npm, and its homepage. */
function packageLinks(info: PackageInfo): HTMLElement[] {
  const slug = info.metadata?.slug;
  type Destination = [string, string, string];
  const links: Destination[] = [
    ...(info.isDocumented && slug
      ? [["Documentation", "ic-book-open", `${DOCS_URL}/${encodeURIComponent(slug)}/`] as Destination]
      : []),
    ...(isWebAddress(info.metadata?.demoUrl)
      ? [["Demo", "ic-monitor-play", info.metadata.demoUrl] as Destination]
      : []),
    ...(info.isPrivate ? [] : [["npm", "ic-package", `https://www.npmjs.com/package/${info.package}`] as Destination]),
    ...(isWebAddress(info.homepage) ? [["Homepage", "ic-globe", info.homepage] as Destination] : []),
  ];
  return links.length === 0
    ? []
    : [
        element(
          "nav",
          "package-links",
          ...links.map(([label, iconName, href]) =>
            external(href, "package-link", icon(iconName), label, icon("ic-arrow-up-right", "out")),
          ),
        ),
      ];
}

/** A button reduced to its icon inside an environment control, named for assistive technology and the tooltip. */
function envIconButton(button: HTMLButtonElement | HTMLAnchorElement, iconName: string, label: string): void {
  button.replaceChildren(icon(iconName));
  button.className = "env-icon";
  button.setAttribute("aria-label", label);
  // A button disabled without the token keeps the title that says why.
  if (!(button instanceof HTMLButtonElement && button.disabled)) {
    button.title = label;
  }
}

/**
 * One environment of the package as a header control, one shape in every state so the row reads as a toolbar: off, a
 * button that starts it; running, its name, the port to open, and icons for its output and for stopping it; ended
 * with a failure, the same, saying how it ended, with a start again in place of the stop.
 */
function environmentControl(context: Context, info: PackageInfo, script: string): HTMLElement {
  const row = environmentRow(serverRowsOf(context.state), {
    package: info.package,
    script,
    worktree: context.worktree.path,
  });
  const startFocusKey = `env-start-${context.worktree.path}-${info.package}-${script}`;
  const start = (iconName: string, text: string): HTMLButtonElement =>
    actionButton(
      text,
      iconName,
      () => {
        void act(startFocusKey, () =>
          api.startServer({ package: info.package, script, worktree: context.worktree.path }),
        );
      },
      { focusKey: startFocusKey },
    );
  const output = (id: string): HTMLAnchorElement => {
    const anchor = outputLink(context, { id, kind: "servers" }, "", "");
    envIconButton(anchor, "ic-square-terminal", `Output of ${script}`);
    return anchor;
  };
  if (row === undefined || !isRunning(row)) {
    const state = row === undefined ? null : describeServerState(row);
    const failed = state?.kind === "danger" ? (row?.started ?? null) : null;
    if (failed === null) {
      const button = start("ic-play", script);
      button.classList.add("env");
      button.setAttribute("aria-label", `Start ${script}`);
      return button;
    }
    // A start that failed stays in sight, with its output, until it is started again.
    const again = start("ic-rotate-cw", "");
    envIconButton(again, "ic-rotate-cw", `Start ${script} again`);
    const node = element(
      "span",
      "env failed",
      icon("ic-circle-alert", "env-state"),
      element("span", "env-name", script),
      element("span", "env-detail", state!.text),
      output(failed.id),
      again,
    );
    return node;
  }
  const ports = row.server?.ports ?? [];
  const stop =
    row.server !== null && canStopRow(row) ? [stopButton(row.server, describeWorktree(context.worktree))] : [];
  for (const button of stop) {
    envIconButton(button, "ic-square", `Stop ${script}`);
  }
  return element(
    "span",
    "env live",
    ports.length > 0
      ? element("span", "live-dot env-state", element("span", "visually-hidden", "Listening"))
      : icon("ic-loader-circle", "spin env-state"),
    element("span", "env-name", script),
    ...(ports.length === 0
      ? [element("span", "env-detail", "Starting")]
      : ports.map((port) => {
          const anchor = external(
            `http://localhost:${port}/`,
            "env-port",
            `:${port}`,
            icon("ic-arrow-up-right", "out"),
          );
          anchor.title = `Open localhost:${port}`;
          return anchor;
        })),
    ...(row.started === null ? [] : [output(row.started.id)]),
    ...stop,
  );
}

/** A card on the overview that sums up one side of the package, titled with the way to its tab when it has one. */
function tile(iconName: string, title: string, href: string | null, ...content: Node[]): HTMLElement {
  return element(
    "section",
    "tile",
    element(
      "h2",
      "tile-title",
      href === null
        ? element("span", "tile-link", icon(iconName), title)
        : link(href, "tile-link", icon(iconName), title, icon("ic-arrow-right", "go")),
    ),
    ...content,
  );
}

function checksTile(context: Context, info: PackageInfo): HTMLElement {
  const runs = runsFor(context.state.runs, context.worktree.path, info.package);
  const results = checkResults(runs, info.package, PACKAGE_CHECKS);
  const kind = checksKind(results);
  const latest = runs.find((run) => run.command !== RELEASE_COMMAND);
  return tile(
    "ic-list-checks",
    "Checks",
    at(context, { name: "package", package: info.package, tab: "checks" }),
    ...(kind === null && results.every((result) => result.run === null)
      ? []
      : [checkStrip(results, false, `${context.worktree.path}:${info.package}:tile`)]),
    element(
      "p",
      "tile-line",
      ...(kind === null ? [] : [statusNode({ kind, text: "" })]),
      results.every((result) => result.run === null) ? "Not run in this worktree yet" : checksSummary(results),
    ),
    element(
      "div",
      "tile-foot",
      element(
        "span",
        "faint",
        latest === undefined ? "" : `Last run ${describeAge(latest.exitedAt ?? latest.startedAt, context.now)}`,
      ),
      verifyButton(context, info.package, info.isPrivate ? "primary" : ""),
    ),
  );
}

/** What the package's entrypoints weigh: one large figure for a single entrypoint, a short list for several. */
function sizeTile(context: Context, info: PackageInfo): HTMLElement {
  const entries = sizeEntries(context, info);
  const href = at(context, { name: "package", package: info.package, tab: "size" });
  if (entries.length === 1) {
    const [{ now, change }] = entries as [SizeEntry];
    return tile(
      "ic-weight",
      "Size",
      href,
      element(
        "p",
        "tile-figure",
        element("strong", undefined, formatBytes(now.gzip)),
        element("span", "muted", "gzip"),
        ...(change.gzip === "" ? [] : [sizeChange(change.gzip)]),
      ),
      element("p", "tile-line muted", `${formatBytes(now.minified)} minified`),
    );
  }
  return tile(
    "ic-weight",
    "Size",
    href,
    element(
      "ul",
      "tile-rows",
      ...entries.map(({ change, now, subpath }) =>
        element(
          "li",
          undefined,
          element("code", "tile-row-name", subpath === "." ? shortName(info.package) : subpath.replace(/^\.\//, "")),
          element(
            "span",
            "tile-row-value",
            formatBytes(now.gzip),
            ...(change.gzip === "" ? [] : [sizeChange(change.gzip)]),
          ),
        ),
      ),
    ),
    element("p", "tile-line faint", "Gzip, per entrypoint"),
  );
}

function documentationTile(info: PackageInfo): HTMLElement {
  const rows = documentationRows(info);
  return tile(
    "ic-book-open",
    "Documentation",
    null,
    rows.length === 0
      ? element("p", "tile-line faint", "No rule asks it for documentation.")
      : element("ul", "checks-list", ...rows),
  );
}

// Compact review indicator for tight tile rows so PR titles keep room to read.
function compactReview(pull: PullRequest): HTMLElement {
  const status = describeReview(pull);
  if (status.text === "") {
    return element("span", "faint", `#${pull.number}`);
  }
  if (status.kind === "success" || status.kind === "warning") {
    const node = statusNode({ kind: status.kind, text: "" });
    node.title = `${status.text} · #${pull.number}`;
    node.append(element("span", "visually-hidden", status.text));
    return node;
  }
  const node = element("span", "faint", status.text);
  node.title = `${status.text} · #${pull.number}`;
  return node;
}

/** The open pull requests and issues on the package, the first few by title, and how many branches change it. */
function workTile(context: Context, info: PackageInfo, work: PackageWork): HTMLElement {
  const items = [
    ...work.pullRequests.map((pull) => {
      const title = external(pull.url, "tile-item-title", pull.title);
      title.title = `#${pull.number} ${pull.title}`;
      return element(
        "li",
        "tile-item",
        icon(pull.isDraft ? "ic-git-pull-request-draft" : "ic-git-pull-request", "muted"),
        title,
        compactReview(pull),
      );
    }),
    ...work.issues.map((issue) => {
      const title = external(issue.url, "tile-item-title", issue.title);
      title.title = `#${issue.number} ${issue.title}`;
      return element(
        "li",
        "tile-item",
        icon("ic-circle-dot", "muted"),
        title,
        element("span", "faint", `#${issue.number}`),
      );
    }),
  ];
  const shown = items.slice(0, 4);
  const more = items.length - shown.length;
  const branches = work.branches.length;
  return tile(
    "ic-git-pull-request",
    "Open work",
    at(context, { name: "package", package: info.package, tab: "work" }),
    items.length === 0
      ? element("p", "tile-line faint", "No open pull request or issue.")
      : element("ul", "tile-items", ...shown),
    element(
      "p",
      "tile-line faint",
      [
        ...(more > 0 ? [`${more} more`] : []),
        branches === 0
          ? "No branch changes it"
          : `${branches} ${branches === 1 ? "branch changes" : "branches change"} it`,
      ].join(", "),
    ),
  );
}

/**
 * The overview, one full-width section under another so no column is left half empty: the release, a row of
 * cards that sum up each other side of the package, then what the next release would hold.
 */
function overviewTab(context: Context, info: PackageInfo, work: PackageWork): HTMLElement {
  const sections: Node[] = [];
  if (info.errors.length > 0) {
    sections.push(
      element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, info.errors.join(" "))),
    );
  }
  const tiles = element(
    "div",
    "tile-grid",
    checksTile(context, info),
    ...(info.size === null ? [] : [sizeTile(context, info)]),
    workTile(context, info, work),
    documentationTile(info),
  );
  // Release readiness asks npm and builds a tarball, which a private package never has.
  if (info.isPrivate) {
    sections.push(tiles);
  } else {
    sections.push(element("div", "card-stack", releaseGroup(context, info), tiles));
  }
  sections.push(...nextReleaseGroup(context, info));
  return element("div", "package-main wide", ...sections);
}

/** The checks tab: how they stand together with the way to run them all, then each check, then every run. */
function checksTab(context: Context, info: PackageInfo): HTMLElement {
  const name = info.package;
  const runs = runsFor(context.state.runs, context.worktree.path, name);
  const results = checkResults(runs, name, PACKAGE_CHECKS);
  const kind = checksKind(results);
  const verify = latestVerify(context, name);
  const never = results.every((result) => result.run === null);
  const summary = element(
    "div",
    "card checks-summary",
    element(
      "div",
      "checks-summary-head",
      element(
        "div",
        "checks-summary-text",
        element(
          "strong",
          "checks-summary-title",
          ...(kind === null ? [] : [statusNode({ kind, text: "" })]),
          never ? "Not run in this worktree yet" : checksSummary(results),
        ),
        element(
          "span",
          "faint",
          verify === undefined
            ? "Run them all at once, in the order below, or one at a time."
            : `Last full run ${describeAge(verify.exitedAt ?? verify.startedAt, context.now)}${
                verify.exitedAt === null
                  ? ""
                  : `, took ${describeDuration(Date.parse(verify.exitedAt) - Date.parse(verify.startedAt))}`
              }`,
        ),
      ),
      verifyButton(context, name),
    ),
    checkStrip(results, true, `${context.worktree.path}:${name}`),
  );
  const list = element(
    "ul",
    "card list check-list marked",
    ...results.map((result) => {
      const status = resultStatus(result);
      const last = result.run;
      const running = last !== null && result.step === null && canStopRun(last);
      const line = element(
        "li",
        `check-line ${status?.kind ?? "never"}`,
        status === null ? icon("ic-circle-dashed", "faint") : statusNode({ kind: status.kind, text: "" }),
        element(
          "div",
          "check-what",
          element("strong", "check-command", result.command),
          element("span", "check-purpose", describeCheck(result.command as (typeof RUN_COMMANDS)[number])),
        ),
        element(
          "span",
          "check-last",
          status === null
            ? element("span", "faint", "Not run yet")
            : element(
                "span",
                undefined,
                status.text,
                element(
                  "span",
                  "faint",
                  [
                    "",
                    describeAge(last!.exitedAt ?? last!.startedAt, context.now),
                    ...(result.durationMs === null ? [] : [describeDuration(result.durationMs)]),
                    ...(result.step === null ? [] : ["in a full run"]),
                  ]
                    .join(" · ")
                    .replace(/^ · /, " "),
                ),
              ),
        ),
        element(
          "span",
          "row-actions",
          ...(last === null ? [] : [outputLink(context, { id: last.id, kind: "runs" }, "text-button quiet", "Output")]),
          running ? stopRunButton(last) : runButton(context.worktree, result.command, name, "Run"),
        ),
      );
      line.dataset.checkKey = `${context.worktree.path}:${name}:${result.command}`;
      return line;
    }),
  );
  return element(
    "div",
    "package-main wide",
    element("div", "card-stack", summary, list),
    ...(runs.length === 0 ? [] : [group("Every run", runs.length, runRows(context, runs))]),
  );
}

/** The branches changing the package: how each stands against main, its pull request, and its version and size when they differ. */
function branchRows(context: Context, name: string, branches: readonly Worktree[]): HTMLElement {
  if (branches.length === 0) {
    return element("p", "empty", "No branch changes it.");
  }
  const seen = context.worktree.packages?.find((info) => info.package === name);
  const here = seen?.version ?? null;
  const hereSize = seen === undefined ? null : gzipTotal(seen);
  const reports = new Map(
    otherReports(context.state.worktrees, context.worktree.path, name).map(({ info, worktree }) => [
      worktree.path,
      info,
    ]),
  );
  const rows = branches.map((worktree) => {
    const info = reports.get(worktree.path);
    return {
      pull: pullRequestOf(worktree, context.state.github.pullRequests),
      size: info === undefined ? null : gzipTotal(info),
      version: info?.version ?? null,
      worktree,
    };
  });
  // A column no branch has anything for is left out, rather than a column of dashes.
  const hasPulls = rows.some(({ pull }) => pull !== undefined);
  const hasVersions = rows.some(({ version }) => version !== null && version !== here);
  const hasSizes = rows.some(({ size }) => size !== null && size !== hereSize);
  type Row = (typeof rows)[number];
  const columns: Column<Row>[] = [
    { label: "Branch", sortBy: ({ worktree }) => describeWorktree(worktree) },
    ...(hasPulls
      ? [{ descendingFirst: true, label: "Pull request", sortBy: ({ pull }: Row) => pull?.number ?? null }]
      : []),
    ...(hasVersions ? [{ descendingFirst: true, label: "Version", sortBy: ({ version }: Row) => version }] : []),
    ...(hasSizes
      ? [{ className: "number", descendingFirst: true, label: "Gzip", sortBy: ({ size }: Row) => size }]
      : []),
    { className: "number", descendingFirst: true, label: "Uncommitted", sortBy: ({ worktree }) => worktree.changes },
    { className: "number", descendingFirst: true, label: "Against main", sortBy: ({ worktree }) => worktree.ahead },
  ];
  return dataTable("package-branches", columns, rows, ({ pull, size, version, worktree }) =>
    element(
      "tr",
      undefined,
      rowHeader(
        element(
          "div",
          "cell-main cell-title",
          icon("ic-git-branch", "row-icon"),
          link(from(worktree, context.route.view), "title-link", describeWorktree(worktree)),
        ),
      ),
      ...(hasPulls
        ? [element("td", undefined, pull === undefined ? element("span", "faint", "None") : pullLink(pull))]
        : []),
      ...(hasVersions
        ? [element("td", version !== null && version !== here ? undefined : "faint", version ?? "–")]
        : []),
      ...(hasSizes
        ? [
            element(
              "td",
              size !== null && size !== hereSize ? "number" : "number faint",
              size === null ? "–" : formatBytes(size),
            ),
          ]
        : []),
      element("td", "number", uncommitted(worktree)),
      element("td", "number", aheadBehind(worktree)),
    ),
  );
}

function workTab(context: Context, name: string, work: PackageWork): HTMLElement {
  return element(
    "div",
    "package-main wide",
    ...gitHubNotice(context),
    group("Pull requests", work.pullRequests.length, pullRows(context, work.pullRequests, false)),
    group("Issues", work.issues.length, issueRows(context, work.issues, false)),
    group("Branches", work.branches.length, branchRows(context, name, work.branches)),
  );
}

function renderPackage(context: Context, name: string, tab: PackageTab = "overview"): HTMLElement {
  const info = context.worktree.packages?.find(({ package: candidate }) => candidate === name);
  const work = context.work.get(name);
  const crumb = link(at(context, { name: "packages" }), "crumb", icon("ic-arrow-left"), "Packages");
  if (work === undefined) {
    return page(
      header(["Package not found"], { crumb, lede: ["This worktree's hub does not report a package by that name."] }),
    );
  }
  if (info === undefined) {
    // The worktree's hub does not report it, so only the work on it, which Git and GitHub tell, is known.
    return page(header([packageName(name)], { crumb }), ...packageNotices(context), workTab(context, name, work));
  }
  const shown = packageTabs(info).includes(tab) ? tab : "overview";
  const head = header(
    [
      packageName(name),
      ...(info.version === null ? [] : [element("span", "page-tag", info.version)]),
      ...packageBadges(info),
    ],
    {
      crumb,
      ...(info.description ? { lede: [info.description] } : {}),
      actions:
        info.environments.length === 0
          ? []
          : [
              element(
                "div",
                "env-controls",
                ...info.environments.map((script) => environmentControl(context, info, script)),
              ),
            ],
    },
  );
  head.querySelector(".page-heading-text")!.append(...packageLinks(info));
  const body =
    shown === "checks"
      ? checksTab(context, info)
      : shown === "size"
        ? sizeTab(context, info)
        : shown === "work"
          ? workTab(context, name, work)
          : overviewTab(context, info, work);
  return page(head, packageTabBar(context, info, work, shown), body);
}

/* Package facts */

const COMMIT_KIND_LABELS: Record<CommitKind, readonly [string, string]> = {
  breaking: ["Breaking change", "Breaking changes"],
  docs: ["Documentation change", "Documentation changes"],
  feature: ["Feature", "Features"],
  fix: ["Fix", "Fixes"],
  other: ["Other change", "Other changes"],
  performance: ["Performance change", "Performance changes"],
};

/** Packages whose full commit list is open, beyond the first commits the overview shows. */
const openCommitLists = new Set<string>();

/** The overview shows this many commits before the button that shows the rest. */
const COMMITS_SHOWN = 12;

/**
 * What the next release would hold: the commits since the last one, grouped by kind as a release note lists them,
 * under a line that counts each kind, so the size of the release reads before its details.
 */
function nextReleaseGroup(context: Context, info: PackageInfo): HTMLElement[] {
  if (info.release === null) {
    return [];
  }
  const commits = commitLists.get(context.worktree, info);
  const released = info.release.tag === null ? null : tagVersion(info.release.tag);
  const title = released === null ? "Since the first commit" : `Since ${released}`;
  if (commits === null) {
    return info.release.commitsSince === 0
      ? []
      : [
          group(
            title,
            info.release.commitsSince,
            element("p", "status-text muted", icon("ic-loader-circle", "spin"), "Reading the commits"),
          ),
        ];
  }
  if (commits.length === 0) {
    // The release track already says there is nothing new.
    return [];
  }
  const groups = groupCommits(commits);
  const isOpen = openCommitLists.has(info.package) || commits.length <= COMMITS_SHOWN + 3;
  let budget = isOpen ? Number.POSITIVE_INFINITY : COMMITS_SHOWN;
  const card = element("div", "card commit-card");
  for (const { commits: inKind, kind } of groups) {
    if (budget <= 0) {
      break;
    }
    const shown = inKind.slice(0, budget);
    budget -= shown.length;
    card.append(
      element(
        "section",
        `commit-kind ${kind}`,
        element(
          "h3",
          "commit-kind-title",
          COMMIT_KIND_LABELS[kind][1],
          element("span", "section-count", String(inKind.length)),
        ),
        element(
          "ol",
          "commits",
          ...shown.map((commit) =>
            element(
              "li",
              "commit",
              element(
                "span",
                "commit-subject",
                commit.summary,
                // The package's own name as a scope says nothing on its own page.
                ...(commit.scope === null || commit.scope === shortName(info.package)
                  ? []
                  : [element("span", "commit-scope", commit.scope)]),
              ),
              element("code", "commit-hash", commit.hash.slice(0, 7)),
              element("span", "commit-age", describeAge(commit.date, context.now)),
            ),
          ),
        ),
      ),
    );
  }
  if (!isOpen) {
    const more = element("button", "text-button quiet commit-more", `Show all ${commits.length} commits`);
    more.type = "button";
    more.dataset.focusKey = `commits-more-${info.package}`;
    more.addEventListener("click", () => {
      openCommitLists.add(info.package);
      render();
    });
    card.append(more);
  }
  const counts = groups
    .map(({ commits: inKind, kind }) => {
      const [one, many] = COMMIT_KIND_LABELS[kind];
      return `${inKind.length} ${(inKind.length === 1 ? one : many).toLowerCase()}`;
    })
    .join(", ");
  const node = group(title, commits.length, element("p", "group-lede muted", counts), card);
  node.classList.add("next-release");
  return [node];
}

/** The version of a release tag such as `@codenhub/styles@0.16.1`. */
function tagVersion(tag: string): string {
  return tag.slice(tag.lastIndexOf("@") + 1);
}

/** Where this worktree's version stands against its last release, as the mark at the end of the release track. */
function releaseState(info: PackageInfo): Status {
  const { release } = info;
  if (release === null) {
    return { kind: "faint", text: "Not read" };
  }
  if (release.tag === null) {
    return { kind: "muted", text: "Never released" };
  }
  if (release.commitsSince === 0) {
    return { kind: "success", text: "Released" };
  }
  return release.isVersionRaised
    ? { kind: "success", text: "Version raised" }
    : { kind: "warning", text: "Version not raised" };
}

/** npm's version, the commits since the release, and this worktree's version, left to right, as a release moves. */
function releaseTrack(context: Context, info: PackageInfo): HTMLElement {
  const { release } = info;
  const npm = describeRegistry(info, context.state.registry.versions) ?? "–";
  const commits = release?.commitsSince ?? null;
  const stop = (label: string, value: string, ...detail: Node[]): HTMLElement =>
    element(
      "div",
      "track-stop",
      element("span", "track-label", label),
      element("strong", "track-value", value),
      element("span", "track-detail", ...detail),
    );
  return element(
    "div",
    "release-track",
    // The tag is worth naming only when npm serves something else, such as a release not published yet.
    stop(
      "On npm",
      npm,
      ...(release?.tag && tagVersion(release.tag) !== npm
        ? [document.createTextNode(`Tagged ${tagVersion(release.tag)}`)]
        : []),
    ),
    element(
      "div",
      commits === null || commits === 0 ? "track-line quiet" : "track-line",
      element(
        "span",
        "track-commits",
        commits === null ? "Commits unknown" : commits === 0 ? "No new commits" : commitCount(commits),
      ),
    ),
    stop(
      context.worktree.isMain ? "On main" : `On ${describeWorktree(context.worktree)}`,
      info.version ?? "–",
      statusNode(releaseState(info)),
    ),
  );
}

const RELEASE_STAGE_TONES: Record<ReleaseNextStep["stage"], Status["kind"]> = {
  cut: "muted",
  fix: "danger",
  tag: "success",
  unknown: "warning",
};

/**
 * Where the release stands, and whether the package could be published from this worktree, as its `hub release`
 * last reported it, with the button that asks again. Asking builds the package, so it runs only when asked.
 */
function releaseGroup(context: Context, info: PackageInfo): HTMLElement {
  const name = info.package;
  const worktree = context.worktree;
  const readiness = releaseOf(context.state.releases, worktree.path, name);
  const running = runningReleaseOf(context.state.runs, worktree.path, name);
  const report = readiness?.report;
  const checkFocusKey = `release-check-${worktree.path}-${name}`;
  const check = actionButton(
    readiness === undefined ? "Check readiness" : "Check again",
    readiness === undefined ? "ic-play" : "ic-rotate-cw",
    () => {
      void act(checkFocusKey, () =>
        api.startRun({ command: RELEASE_COMMAND, packages: [name], worktree: worktree.path }),
      );
    },
    { focusKey: checkFocusKey, tier: readiness === undefined ? "primary" : "" },
  );
  check.title = "Runs hub release: builds the package and compares it with npm. Publishes nothing.";
  const actions =
    running !== undefined
      ? [
          element("span", "status-text muted", icon("ic-loader-circle", "spin"), "Checking"),
          outputLink(context, { id: running.id, kind: "runs" }, "text-button quiet", "Output"),
        ]
      : [check];
  const content: Node[] = [
    element("div", "release-head", releaseTrack(context, info), element("div", "row-actions", ...actions)),
  ];
  if (readiness?.error) {
    content.push(element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, readiness.error)));
  }
  if (readiness !== undefined && report && running === undefined) {
    const passes = report.checks.every((item) => describeReleaseCheck(item).kind === "success");
    const outcome = element(
      "div",
      "readiness",
      element(
        "div",
        "readiness-head",
        statusNode({
          kind: RELEASE_STAGE_TONES[report.next.stage],
          text: describeReleaseStage(report.next.stage),
        }),
        element(
          "span",
          "faint",
          `Checked ${describeAge(readiness.readAt, context.now)}${passes ? `, all ${report.checks.length} checks pass` : ""}`,
        ),
        outputLink(context, { id: readiness.runId, kind: "runs" }, "text-button quiet", "Output"),
      ),
    );
    if (!passes) {
      outcome.append(
        element(
          "ul",
          "checklist",
          ...report.checks.map((item) => {
            const status = describeReleaseCheck(item);
            const row = element(
              "li",
              `check-item ${status.kind}`,
              statusNode({ kind: status.kind, text: "" }),
              element("span", "visually-hidden", `${status.text}: `),
              element("span", "check-name", item.name),
            );
            row.title = item.detail;
            return row;
          }),
        ),
      );
    }
    if (report.next.steps.length > 0) {
      outcome.append(element("ol", "steps", ...report.next.steps.map(stepItem)));
    }
    content.push(outcome);
  }
  const node = group("Release", null, element("div", "card release-card", ...content));
  node.classList.add("release");
  return node;
}

/** A bar as long as a part's share of the largest, so the heavy parts stand out down a table. */
function shareCell(bytes: number, largest: number): HTMLTableCellElement {
  const fill = element("span", "share-fill");
  fill.style.width = `${Math.max(1, (100 * bytes) / Math.max(1, largest))}%`;
  const cell = element("td", "share-cell", element("span", "share-track", fill));
  cell.setAttribute("aria-hidden", "true");
  return cell;
}

/** An entrypoint's size now, and how each figure moved since the release, empty when nothing measured it now. */
interface SizeEntry {
  subpath: string;
  /** Whether the last readiness check measured it now, rather than its figures being the recorded ones. */
  isMeasured: boolean;
  now: { gzip: number; minified: number };
  change: { gzip: string; minified: string };
}

/** Each entrypoint as the last readiness check measured it, or else as the release recorded it. */
function sizeEntries(context: Context, info: PackageInfo): SizeEntry[] {
  const report = releaseOf(context.state.releases, context.worktree.path, info.package)?.report;
  return Object.entries(info.size?.entrypoints ?? {}).map(([subpath, recorded]) => {
    const measured = report?.sizes[subpath];
    const now = measured?.now ?? recorded;
    const before = measured?.released ?? null;
    const changed = (figure: "gzip" | "minified"): string => {
      // A figure the check did not measure now is the recorded one, and comparing it would claim a change it never saw.
      if (measured === undefined || measured.now === null) {
        return "";
      }
      const change = describeSizeChange(now[figure], before?.[figure] ?? null);
      return change === "No change" ? "" : change;
    };
    return {
      change: { gzip: changed("gzip"), minified: changed("minified") },
      isMeasured: measured !== undefined && measured.now !== null,
      now,
      subpath,
    };
  });
}

/** Where the figures come from, the last readiness check or the release's record, and the bundler that made them. */
function sizeSource(context: Context, info: PackageInfo, entry: SizeEntry): string {
  const found = releaseOf(context.state.releases, context.worktree.path, info.package)?.report;
  // An entrypoint the check left unmeasured shows the recorded figures, so it names the record.
  const report = entry.isMeasured ? found : undefined;
  // A readiness report names the tag it measured against, which a newer tag does not change.
  const tag = report ? report.releasedTag : info.release?.tag;
  const released = tag ? tagVersion(tag) : null;
  const source = report
    ? released === null
      ? "Measured by the last readiness check"
      : `Measured by the last readiness check, against ${released}`
    : released === null
      ? "As size.json records them"
      : `As release ${released} recorded them`;
  const unmeasured = found && !entry.isMeasured ? "Not measured by the last readiness check. " : "";
  return `${unmeasured}${source}, bundled with ${info.size!.bundler}.`;
}

function sizeChange(change: string): HTMLElement {
  return element("span", change.startsWith("+") ? "size-change up" : "size-change", change);
}

/** The entrypoint the size tab shows for each package, by subpath, while the app stays open. */
const sizeChoices = new Map<string, string>();

/** A figure of the size tab's cards: the number large, with what it is or how it moved beside it. */
function figure(value: string, ...after: Node[]): HTMLElement {
  return element("p", "tile-figure", element("strong", undefined, value), ...after);
}

/**
 * The size tab: with several entrypoints, a strip to pick one, as the package's tabs are picked. For the one picked, a
 * card each for what it weighs and what it is made of, then what each export costs imported alone and which source
 * files its bytes come from, each table ordered from its headings.
 */
function sizeTab(context: Context, info: PackageInfo): HTMLElement {
  const entries = sizeEntries(context, info);
  const chosen = entries.find(({ subpath }) => subpath === sizeChoices.get(info.package)) ?? entries[0];
  if (chosen === undefined) {
    return element("div", "package-main wide", element("p", "empty", "size.json lists no entrypoint."));
  }
  const sections: Node[] = [];
  if (entries.length > 1) {
    const strip = element(
      "div",
      "segmented scrolls",
      ...entries.map(({ now, subpath }) => {
        const button = element(
          "button",
          "segment",
          icon("ic-file-code"),
          subpath === "." ? shortName(info.package) : subpath.replace(/^\.\//, ""),
          element("span", "tab-count", formatBytes(now.gzip)),
        );
        button.type = "button";
        button.setAttribute("aria-pressed", String(subpath === chosen.subpath));
        button.dataset.focusKey = `size-entry-${subpath}`;
        button.dataset.tabKey = subpath;
        button.addEventListener("click", () => {
          sizeChoices.set(info.package, subpath);
          render();
        });
        return button;
      }),
    );
    strip.dataset.tabGroup = `size-entry-${info.package}`;
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", "Entrypoint");
    sections.push(strip);
  }
  const breakdown = sizeBreakdown(context, info, chosen.subpath);
  const parts = typeof breakdown === "object" && breakdown !== null ? breakdown : null;
  const largest = <T>(rows: readonly T[], name: (row: T) => string): Node =>
    element("p", "tile-line muted", rows.length === 0 ? "None recorded" : `Largest: ${name(rows[0]!)}`);
  sections.push(
    element(
      "div",
      "tile-grid",
      tile(
        "ic-package",
        "Gzip",
        null,
        figure(formatBytes(chosen.now.gzip), ...(chosen.change.gzip === "" ? [] : [sizeChange(chosen.change.gzip)])),
        element("p", "tile-line muted", "What a browser downloads"),
      ),
      tile(
        "ic-file-code",
        "Minified",
        null,
        figure(
          formatBytes(chosen.now.minified),
          ...(chosen.change.minified === "" ? [] : [sizeChange(chosen.change.minified)]),
        ),
        element("p", "tile-line muted", "What a browser parses"),
      ),
      tile(
        "ic-braces",
        "Exports",
        null,
        figure(parts === null ? "–" : String(parts.exports.length)),
        ...(parts === null ? [] : [largest(parts.exports, ({ name }) => name)]),
      ),
      tile(
        "ic-files",
        "Source files",
        null,
        figure(parts === null ? "–" : String(parts.sources.length)),
        ...(parts === null ? [] : [largest(parts.sources, ({ file }) => file.replace(/^.*\//, ""))]),
      ),
    ),
  );
  if (parts === null) {
    sections.push(
      breakdown === null
        ? element("p", "status-text muted", icon("ic-loader-circle", "spin"), "Reading the size record")
        : typeof breakdown === "string"
          ? element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, breakdown))
          : element("p", "empty", "The release recorded no breakdown of this entrypoint."),
    );
  } else {
    const mostExport = Math.max(0, ...parts.exports.map(({ gzip }) => gzip));
    const mostSource = Math.max(0, ...parts.sources.map(({ bytes }) => bytes));
    type Export = (typeof parts.exports)[number];
    type Source = (typeof parts.sources)[number];
    sections.push(
      group(
        "Exports",
        parts.exports.length,
        parts.exports.length === 0
          ? element("p", "empty", "None recorded.")
          : dataTable<Export>(
              "size-exports",
              [
                { label: "Export", sortBy: ({ name }) => name },
                { descendingFirst: true, label: "Share", sortBy: ({ gzip }) => gzip },
                { className: "number", descendingFirst: true, label: "Gzip alone", sortBy: ({ gzip }) => gzip },
                { className: "number", descendingFirst: true, label: "Minified", sortBy: ({ minified }) => minified },
                { label: "Mostly from", sortBy: ({ sources }) => sources },
              ],
              parts.exports,
              ({ gzip, minified, name, sources }) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, name)),
                  shareCell(gzip, mostExport),
                  element("td", "number", formatBytes(gzip)),
                  element("td", "number muted", formatBytes(minified)),
                  element("td", "faint clip", sources),
                ),
            ),
      ),
      group(
        "Source files",
        parts.sources.length,
        parts.sources.length === 0
          ? element("p", "empty", "None recorded.")
          : dataTable<Source>(
              "size-sources",
              [
                { label: "File", sortBy: ({ file }) => file },
                { descendingFirst: true, label: "Share", sortBy: ({ bytes }) => bytes },
                { className: "number", descendingFirst: true, label: "Minified", sortBy: ({ bytes }) => bytes },
                { label: "Largest declarations", sortBy: ({ declarations }) => declarations },
              ],
              parts.sources,
              ({ bytes, declarations, file }) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, file)),
                  shareCell(bytes, mostSource),
                  element("td", "number", formatBytes(bytes)),
                  element("td", "faint clip", declarations),
                ),
            ),
      ),
    );
  }
  sections.push(element("p", "size-source faint", sizeSource(context, info, chosen)));
  return element("div", "package-main wide", ...sections);
}

/**
 * What each export of an entrypoint costs and which sources its bytes come from, as the release recorded them:
 * `null` while the record is read, which starts when the tab opens since the tab is opened for it, a string for why it
 * could not be read, and `undefined` when it holds nothing for this entrypoint.
 */
function sizeBreakdown(
  context: Context,
  info: PackageInfo,
  subpath: string,
): SizeRecordEntry | string | null | undefined {
  const record = sizeRecords.get(context.worktree, info);
  if (record === undefined || record === "loading") {
    if (record === undefined) {
      // Loading renders again at once, so it waits until this render has finished.
      queueMicrotask(() => void sizeRecords.load(context.worktree, info));
    }
    return null;
  }
  if (typeof record === "string") {
    return record;
  }
  return describeSizeRecord(record).find((candidate) => candidate.subpath === subpath);
}

// Copies text to the clipboard and persists the "Copied" state across live redraws for 1.5 s.
async function copyText(key: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    showMessage("Could not copy to clipboard.\n\nSelect the text and copy it manually.");
    return;
  }
  const previous = copiedCommands.get(key);
  if (previous !== undefined) {
    clearTimeout(previous);
  }
  copiedCommands.set(
    key,
    setTimeout(() => {
      copiedCommands.delete(key);
      render();
    }, 1500),
  );
  render();
}

/** A command set as code, with a button that copies it, since it is meant to be pasted into a terminal. */
function commandBlock(command: string): HTMLElement {
  const isCopied = copiedCommands.has(command);
  const button = element(
    "button",
    isCopied ? "icon-button copy copied" : "icon-button copy",
    icon(isCopied ? "ic-check" : "ic-copy"),
    element("span", "visually-hidden", isCopied ? "Copied" : "Copy"),
  );
  button.type = "button";
  button.title = isCopied ? "Copied" : "Copy command";
  button.dataset.focusKey = `copy-${command}`;
  button.addEventListener("click", () => void copyText(command, command));
  return element("div", "command", element("code", undefined, command), button);
}

/** A step as text, with its command in a block of its own, so it reads as something to copy. */
function stepItem(step: string): HTMLElement {
  const { command, text } = describeReleaseStep(step);
  return command === null
    ? element("li", undefined, element("span", undefined, text))
    : element("li", undefined, element("span", undefined, text), commandBlock(command));
}

/* Issues and pull requests */

function renderGitHub(context: Context): HTMLElement {
  const { github } = context.state;
  const hasPriorGitHub = github.pullRequests.length > 0 || github.issues.length > 0;
  const status = github.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Reading from GitHub…")
    : github.error !== null
      ? element(
          "span",
          undefined,
          icon("ic-circle-alert"),
          hasPriorGitHub ? "Last read failed · showing earlier results" : "Last read failed",
        )
      : github.readAt === null
        ? element("span", undefined, icon("ic-git-pull-request"), "Not read from GitHub yet")
        : element("span", undefined, icon("ic-git-pull-request"), `Updated ${describeAge(github.readAt, context.now)}`);
  const sections =
    github.readAt === null
      ? []
      : [
          group("Pull requests", github.pullRequests.length, pullRows(context, github.pullRequests, true)),
          group("Issues", github.issues.length, issueRows(context, github.issues, true)),
        ];
  return page(
    header(["Issues & PRs"], { facts: element("div", "status-line", status) }),
    ...gitHubNotice(context),
    ...sections,
  );
}

/* Servers */

function serversNotice(context: Context): HTMLElement[] {
  return noticeNode(describeServersNotice(context.state.servers), "ic-info");
}

/* Dialogs: one in-page dialog, for confirmations, refusals, and the keyboard shortcut reference. */

const dialog = element("dialog", "dialog");
dialog.setAttribute("aria-labelledby", "dialog-title");
document.body.append(dialog);

interface SavedFocus {
  focusKey: string | null;
  href: string | null;
  hrefIndex: number;
  fallback: HTMLElement | null;
}

function captureFocus(): SavedFocus {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active === null || active === document.body) {
    return { fallback: null, focusKey: null, href: null, hrefIndex: 0 };
  }
  const focusKey = active.dataset.focusKey ?? null;
  if (focusKey !== null) {
    return { fallback: active, focusKey, href: null, hrefIndex: 0 };
  }
  if (active instanceof HTMLAnchorElement && main.contains(active)) {
    const href = active.getAttribute("href");
    if (href !== null) {
      const same = [...main.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(href)}"]`)];
      return { fallback: active, focusKey: null, href, hrefIndex: Math.max(0, same.indexOf(active)) };
    }
  }
  return { fallback: active, focusKey: null, href: null, hrefIndex: 0 };
}

function restoreFocus(saved: SavedFocus): void {
  if (saved.focusKey !== null) {
    const target = document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(saved.focusKey)}"]`);
    if (target !== null) {
      target.focus();
      return;
    }
  }
  if (saved.href !== null) {
    const same = [...main.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(saved.href)}"]`)];
    const target = same[saved.hrefIndex] ?? same[0];
    if (target !== undefined) {
      target.focus();
      return;
    }
  }
  if (saved.fallback !== null && saved.fallback.isConnected) {
    saved.fallback.focus();
  }
}

/** The last question asked, so the next waits for its answer instead of replacing it in the one dialog. */
let asking: Promise<unknown> = Promise.resolve();

/** Asks in the page's own dialog, after any question still open; answers `true` only when the confirming button is chosen. */
async function ask(
  message: string,
  confirmLabel: string | null,
  confirmTier: "primary" | "danger" = "primary",
): Promise<boolean> {
  const before = asking;
  const answer = (async () => {
    await before;
    return showDialog(message, confirmLabel, confirmTier);
  })();
  asking = answer;
  return answer;
}

function showDialog(
  message: string,
  confirmLabel: string | null,
  confirmTier: "primary" | "danger" = "primary",
): Promise<boolean> {
  const saved = captureFocus();
  const [headline, ...rest] = message.split("\n\n");
  const title = element("h2", "dialog-title", headline ?? message);
  title.id = "dialog-title";
  const body = rest.length === 0 ? [] : [element("p", "dialog-body", rest.join("\n\n"))];
  const buttons = element("div", "dialog-actions");
  const choose = (value: string, tier: string): HTMLButtonElement => {
    const button = element("button", `text-button ${tier}`.trim());
    button.type = "submit";
    button.value = value;
    return button;
  };
  const dismiss = choose("cancel", confirmLabel === null ? "primary" : "");
  dismiss.append(confirmLabel === null ? "OK" : "Cancel");
  buttons.append(dismiss);
  if (confirmLabel !== null) {
    const confirm = choose("confirm", confirmTier);
    confirm.append(confirmLabel);
    buttons.append(confirm);
  }
  const form = element("form", undefined, title, ...body, buttons);
  form.method = "dialog";
  dialog.replaceChildren(form);
  dialog.returnValue = "";
  dialog.showModal();
  // The safe choice has focus, so Enter never stops something by accident.
  dismiss.focus();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => {
        restoreFocus(saved);
        resolve(dialog.returnValue === "confirm");
      },
      { once: true },
    );
  });
}

function showMessage(message: string): void {
  void ask(message, null);
}

const SHORTCUTS: readonly (readonly [string, readonly string[]])[] = [
  ["Go to Overview", ["G", "O"]],
  ["Go to Packages", ["G", "P"]],
  ["Go to Issues & PRs", ["G", "I"]],
  ["Go to Servers", ["G", "S"]],
  ["Go to Checks", ["G", "C"]],
  ["Switch worktree", ["W"]],
  ["Search packages", ["/"]],
  ["Keyboard shortcuts", ["?"]],
  ["Close menu or dialog", ["Esc"]],
];

function showShortcutsDialog(): void {
  if (dialog.open) {
    return;
  }
  const saved = captureFocus();
  const title = element("h2", "dialog-title", "Keyboard shortcuts");
  title.id = "dialog-title";
  const list = element(
    "ul",
    "shortcuts-list",
    ...SHORTCUTS.map(([label, keys]) =>
      element(
        "li",
        undefined,
        element("span", undefined, label),
        element(
          "span",
          "shortcut-keys",
          ...keys.flatMap((key, index) => [
            ...(index > 0 ? [document.createTextNode("then")] : []),
            element("kbd", "kbd", key),
          ]),
        ),
      ),
    ),
  );
  const close = element("button", "text-button primary", "Done");
  close.type = "submit";
  close.value = "close";
  const form = element("form", undefined, title, list, element("div", "dialog-actions", close));
  form.method = "dialog";
  dialog.replaceChildren(form);
  dialog.returnValue = "";
  dialog.showModal();
  close.focus();
  dialog.addEventListener("close", () => restoreFocus(saved), { once: true });
}

// Sends a request that starts or stops something, keeping its button disabled with a spinner across live updates.
async function act(focusKey: string, request: () => Promise<ActResult>): Promise<void> {
  if (inFlight.has(focusKey)) {
    return;
  }
  inFlight.add(focusKey);
  render();
  let result: ActResult;
  try {
    result = await request();
  } finally {
    inFlight.delete(focusKey);
    render();
  }
  if (!result.ok) {
    showMessage(result.refusal);
  }
}

interface ActionButtonOptions {
  focusKey: string;
  tier?: "primary" | "danger" | "";
}

function actionButton(
  label: string,
  iconName: string,
  onClick: () => unknown,
  { focusKey, tier = "" }: ActionButtonOptions,
): HTMLButtonElement {
  const busy = inFlight.has(focusKey);
  const button = element(
    "button",
    `text-button ${tier}`.trim(),
    busy ? icon("ic-loader-circle", "spin") : icon(iconName),
    label,
  );
  button.type = "button";
  button.dataset.focusKey = focusKey;
  button.addEventListener("click", () => void onClick());
  const blocked = describeActionBlock(token);
  if (busy) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  } else if (blocked !== null) {
    button.disabled = true;
    button.title = blocked;
  }
  return button;
}

function stopButton(server: Server, where: string): HTMLButtonElement {
  const focusKey = `stop-server-${server.pid}`;
  return actionButton(
    "Stop",
    "ic-square",
    async () => {
      if (await ask(describeStopServer(server, where), "Stop server", "danger")) {
        await act(focusKey, () => api.stopServer({ pid: server.pid }));
      }
    },
    { focusKey },
  );
}

function stateCell(row: ServerRow): HTMLElement {
  const status = describeServerState(row);
  return status.kind === "live"
    ? chips(
        ...row.server!.ports.map((port) => {
          const anchor = external(
            `http://localhost:${port}/`,
            "chip",
            element("span", "live-dot"),
            `:${port}`,
            icon("ic-arrow-up-right", "out"),
          );
          anchor.title = `Open localhost:${port}`;
          return anchor;
        }),
      )
    : statusNode(status);
}

function rowActions(context: Context, row: ServerRow, where: string): HTMLElement {
  const { started } = row;
  return element(
    "span",
    "row-actions",
    ...(started === null
      ? []
      : [outputLink(context, { id: started.id, kind: "servers" }, "text-button quiet", "Output")]),
    ...stopAction(row, where),
  );
}

function stopAction(row: ServerRow, where: string): HTMLElement[] {
  return row.server === null || !canStopRow(row) ? [] : [stopButton(row.server, where)];
}

function serverRows(context: Context, rows: readonly ServerRow[], where: string): HTMLElement {
  return table(
    [
      ["Status", ""],
      ["Server", ""],
      ["Started", ""],
      ["", ""],
    ],
    rows.map((row) => {
      const { server, started } = row;
      const runs = element("div", "cell-main", describeServerRow(row));
      if (server !== null) {
        runs.title = `${server.command}\nProcess ${server.pid}`;
      }
      const startedAt = server?.startedAt ?? started?.startedAt ?? null;
      const startedCell =
        startedAt === null
          ? (() => {
              const span = element("span", "faint", "Unknown");
              span.title = "Started outside the app";
              return span;
            })()
          : describeAge(startedAt, context.now);
      return element(
        "tr",
        undefined,
        rowHeader(stateCell(row)),
        element("td", undefined, runs),
        element("td", "muted", startedCell),
        element("td", "actions", rowActions(context, row, where)),
      );
    }),
  );
}

function renderServers(context: Context): HTMLElement {
  const { servers } = context.state;
  const status = servers.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Listing servers…")
    : servers.unavailable !== null
      ? element("span", undefined, icon("ic-info"), "Server listing unavailable")
      : servers.error !== null
        ? element(
            "span",
            undefined,
            icon("ic-circle-alert"),
            servers.servers.length > 0 ? "Last listing failed · showing earlier results" : "Last listing failed",
          )
        : servers.readAt === null
          ? element("span", undefined, icon("ic-radio"), "Not listed yet")
          : element("span", undefined, icon("ic-radio"), `Listed ${describeAge(servers.readAt, context.now)}`);
  const rows = serverRowsOf(context.state);
  const groups = serverGroups(rows, context.state.worktrees);
  return page(
    header(["Servers"], { facts: element("div", "status-line", status) }),
    ...serversNotice(context),
    ...(hasNoServers(context.state) ? [element("p", "empty", NO_SERVERS)] : []),
    ...groups.map(([name, list]) => group(name, list.length, serverRows(context, list, name))),
  );
}

/* Output */

interface OutputViewer {
  id: string;
  stop: () => void;
  shell: HTMLElement;
  setActive: (isActive: boolean) => void;
}

// The output being followed, kept across renders so live state does not restart the stream or drop selection.
let following: OutputViewer | null = null;

function stopFollowing(): void {
  following?.stop();
  following = null;
}

function follow(id: string, kind: "servers" | "runs" = "servers", isActive = true): HTMLElement {
  if (following?.id === `${kind}/${id}`) {
    following.setActive(isActive);
    return following.shell;
  }
  stopFollowing();

  let active = isActive;
  let currentLines: readonly string[] = [];
  let isMissing = false;
  let reachedCap = false;

  const meta = element("span", "output-meta");
  const copyButton = element("button", "text-button quiet", icon("ic-copy"), "Copy");
  copyButton.type = "button";
  copyButton.dataset.focusKey = `copy-output-${kind}-${id}`;
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(currentLines.join("\n"));
    } catch {
      showMessage("Could not copy output.\n\nSelect the text and copy it manually.");
      return;
    }
    copyButton.replaceChildren(icon("ic-check"), "Copied");
    copyButton.classList.add("copied");
    setTimeout(() => {
      copyButton.replaceChildren(icon("ic-copy"), "Copy");
      copyButton.classList.remove("copied");
    }, 1500);
  });

  const bar = element("div", "output-bar", meta, copyButton);
  const output = element("pre", "output");
  output.tabIndex = 0;
  output.dataset.focusKey = `output-log-${kind}-${id}`;

  const jumpButton = element("button", "text-button output-jump", icon("ic-arrow-down"), "Jump to latest");
  jumpButton.type = "button";
  jumpButton.hidden = true;
  jumpButton.dataset.focusKey = `output-jump-${kind}-${id}`;
  jumpButton.addEventListener("click", () => {
    output.scrollTop = output.scrollHeight;
    jumpButton.hidden = true;
  });

  const isPinned = (): boolean => output.scrollHeight - output.scrollTop - output.clientHeight < 12;

  output.addEventListener("scroll", () => {
    if (isPinned()) {
      jumpButton.hidden = true;
    }
  });

  const shell = element("div", "output-shell", bar, element("div", "output-body", output, jumpButton));

  const updateMeta = (): void => {
    const count = currentLines.length;
    copyButton.disabled = count === 0;
    const parts: Node[] = [];
    if (active) {
      parts.push(element("span", "live-dot"), element("span", undefined, "Streaming"));
    }
    if (count > 0) {
      const label = `${count.toLocaleString()} ${count === 1 ? "line" : "lines"}`;
      parts.push(
        element("span", "faint", reachedCap ? `${label} (capped at ${OUTPUT_LINE_LIMIT.toLocaleString()})` : label),
      );
    } else if (!active && !isMissing) {
      parts.push(element("span", "faint", "No output"));
    }
    meta.replaceChildren(...parts);
  };

  const renderEmpty = (): void => {
    if (isMissing) {
      output.replaceChildren(
        element(
          "div",
          "output-empty",
          "No output kept for this process. The app keeps output only for what it started since it last launched.",
        ),
      );
      return;
    }
    output.replaceChildren(
      active
        ? element("div", "output-empty", icon("ic-loader-circle", "spin"), "Waiting for output…")
        : element("div", "output-empty", "No output written."),
    );
  };

  updateMeta();
  renderEmpty();

  const stop = appStream.follow(
    { id, kind },
    {
      onLines: ({ appended, dropped, lines }) => {
        isMissing = false;
        const wasPinned = isPinned();
        const hadEmpty = currentLines.length === 0;
        currentLines = lines;
        if (lines.length >= OUTPUT_LINE_LIMIT) {
          reachedCap = true;
        }
        if (lines.length === 0) {
          renderEmpty();
          jumpButton.hidden = true;
          updateMeta();
          return;
        }
        if (hadEmpty) {
          output.replaceChildren();
        }
        // Remove dropped lines from top and compensate scrollTop so a scrolled-up reader stays anchored.
        if (dropped > 0 && output.childElementCount > 0) {
          const beforeHeight = output.scrollHeight;
          const beforeTop = output.scrollTop;
          const toRemove = Math.min(dropped, output.childElementCount);
          for (let i = 0; i < toRemove; i += 1) {
            output.firstElementChild?.remove();
          }
          if (!wasPinned) {
            const removedHeight = beforeHeight - output.scrollHeight;
            output.scrollTop = Math.max(0, beforeTop - removedHeight);
          }
        }
        // Append only the new lines so active text selections inside the log survive live streaming.
        if (appended > 0) {
          const fragment = document.createDocumentFragment();
          const start = lines.length - appended;
          for (let i = start; i < lines.length; i += 1) {
            fragment.append(element("span", "out-line", `${lines[i]}\n`));
          }
          output.append(fragment);
        }
        if (wasPinned) {
          output.scrollTop = output.scrollHeight;
          jumpButton.hidden = true;
        } else if (appended > 0) {
          jumpButton.hidden = false;
        }
        updateMeta();
      },
      onMissing: () => {
        isMissing = true;
        currentLines = [];
        jumpButton.hidden = true;
        renderEmpty();
        updateMeta();
      },
    },
  );

  following = {
    id: `${kind}/${id}`,
    setActive: (nextActive) => {
      if (active === nextActive) {
        return;
      }
      active = nextActive;
      updateMeta();
      if (currentLines.length === 0) {
        renderEmpty();
      }
    },
    shell,
    stop,
  };
  return shell;
}

function renderOutput(context: Context, id: string): HTMLElement {
  const started = context.state.started.find((candidate) => candidate.id === id);
  const crumb = link(at(context, { name: "servers" }), "crumb", icon("ic-arrow-left"), "Servers");
  if (started === undefined) {
    stopFollowing();
    return page(
      header(["Output not found"], {
        crumb,
        lede: [
          "The app keeps output only for servers it started since it last launched, and only the most recent start of each environment.",
        ],
      }),
    );
  }
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === started.worktree);
  const row = serverRowsOf(context.state).find((candidate) => candidate.started === started)!;
  const ports = row.server?.ports ?? [];
  const openPort =
    ports.length > 0 && isRunning(row)
      ? [
          (() => {
            const anchor = external(
              `http://localhost:${ports[0]}/`,
              "text-button primary",
              `Open :${ports[0]}`,
              icon("ic-arrow-up-right", "out"),
            );
            anchor.dataset.focusKey = `output-open-port-${id}`;
            return anchor;
          })(),
        ]
      : [];
  const title = header([packageName(started.package), element("span", "page-tag", started.script)], {
    actions: [...openPort, ...stopAction(row, worktree === undefined ? started.worktree : describeWorktree(worktree))],
    crumb,
    facts: facts([
      ["Worktree", worktree === undefined ? started.worktree : describeWorktree(worktree)],
      ["Started", describeAge(started.startedAt, context.now)],
      ["Status", stateCell(row)],
    ]),
  });
  return page(title, follow(id, "servers", isRunning(row)));
}

/* Checks */

function runStateCell(run: Run): HTMLElement {
  return statusNode(describeRunState(run));
}

function stepStatusCell(run: Run, step: RunStep): HTMLElement {
  return statusNode(
    step.status === "running" && run.exitedAt !== null
      ? { kind: "faint", text: "Did not finish" }
      : describeStepStatus(step),
  );
}

function openButton(worktree: Worktree): HTMLButtonElement {
  const focusKey = `open-${worktree.path}`;
  return actionButton(
    "Open in editor",
    "ic-folder-open",
    () => {
      void act(focusKey, () => api.open({ worktree: worktree.path }));
    },
    { focusKey },
  );
}

function runButton(worktree: Worktree, command: string, name: string | null, label = "Run"): HTMLButtonElement {
  const focusKey = `run-${worktree.path}-${command}-${name ?? "all"}`;
  const button = actionButton(
    label,
    "ic-play",
    () => {
      void act(focusKey, () =>
        api.startRun({ command, packages: name === null ? [] : [name], worktree: worktree.path }),
      );
    },
    { focusKey },
  );
  button.setAttribute("aria-label", `${label}: ${command}`);
  return button;
}

/**
 * Every check that can run, for a package or the whole worktree, one row each: what it looks at, how its last run
 * here ended and when, and the button that runs it or stops it.
 */
function checkList(context: Context, name: string | null): HTMLElement {
  const runs = runsFor(context.state.runs, context.worktree.path, name);
  return element(
    "ul",
    "card list check-list",
    ...RUN_COMMANDS.map((command) => {
      const last = runs.find((run) => run.command === command);
      const state = last === undefined ? null : describeRunState(last);
      const result =
        last === undefined || state === null
          ? element("span", "check-last faint", "Not run yet")
          : element(
              "span",
              "check-last",
              statusNode(state),
              element("span", "faint", describeAge(last.exitedAt ?? last.startedAt, context.now)),
            );
      const action =
        last !== undefined && canStopRun(last)
          ? stopRunButton(last)
          : runButton(context.worktree, command, name, "Run");
      return element(
        "li",
        `check-line${state === null ? " never" : ` ${state.kind}`}`,
        element(
          "div",
          "check-what",
          element("strong", "check-command", command),
          element("span", "check-purpose", describeCheck(command)),
        ),
        result,
        element(
          "span",
          "row-actions",
          ...(last === undefined
            ? []
            : [outputLink(context, { id: last.id, kind: "runs" }, "text-button quiet", "Output")]),
          action,
        ),
      );
    }),
  );
}

function stopRunButton(run: Run): HTMLButtonElement {
  const focusKey = `stop-run-${run.id}`;
  return actionButton(
    "Stop",
    "ic-square",
    async () => {
      if (await ask(describeStopRun(run), "Stop check", "danger")) {
        await act(focusKey, () => api.stopRun({ id: run.id }));
      }
    },
    { focusKey },
  );
}

function runRows(context: Context, runs: readonly Run[]): HTMLElement {
  const byPath = new Map(context.state.worktrees.map((worktree) => [worktree.path, worktree]));
  return table(
    [
      ["Status", ""],
      ["Check", ""],
      ["Worktree", ""],
      ["Started", ""],
      ["", ""],
    ],
    runs.map((run) => {
      const worktree = byPath.get(run.worktree);
      return element(
        "tr",
        undefined,
        rowHeader(runStateCell(run)),
        element("td", undefined, element("div", "cell-main", describeRun(run))),
        element("td", "muted", worktree === undefined ? run.worktree : describeWorktree(worktree)),
        element("td", "muted", describeAge(run.startedAt, context.now)),
        element(
          "td",
          "actions",
          element(
            "span",
            "row-actions",
            outputLink(context, { id: run.id, kind: "runs" }, "text-button quiet", "Output"),
            ...(canStopRun(run) ? [stopRunButton(run)] : []),
          ),
        ),
      );
    }),
  );
}

function renderRuns(context: Context): HTMLElement {
  const runs = context.state.runs.toReversed();
  return page(
    header(["Checks"]),
    group(`All packages in ${describeWorktree(context.worktree)}`, null, checkList(context, null)),
    runs.length === 0
      ? element("p", "empty", "No check has run since the app started.")
      : group("Recent runs — all worktrees", runs.length, runRows(context, runs)),
  );
}

function renderRun(context: Context, id: string): HTMLElement {
  const run = context.state.runs.find((candidate) => candidate.id === id);
  const crumb = link(at(context, { name: "runs" }), "crumb", icon("ic-arrow-left"), "Checks");
  if (run === undefined) {
    stopFollowing();
    return page(header(["Run not found"], { crumb, lede: ["The app keeps its recent runs since it last started."] }));
  }
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === run.worktree);
  const endMs = run.exitedAt === null ? context.now.getTime() : Date.parse(run.exitedAt);
  const durationMs = Math.max(0, endMs - Date.parse(run.startedAt));
  const title = header([describeRun(run)], {
    actions: canStopRun(run) ? [stopRunButton(run)] : [],
    crumb,
    facts: facts([
      ["Worktree", worktree === undefined ? run.worktree : describeWorktree(worktree)],
      ["Started", describeAge(run.startedAt, context.now)],
      ["Duration", describeDuration(durationMs)],
      ["Status", runStateCell(run)],
    ]),
  });
  const { notice, showsSteps } = describeRunSteps(run);
  const steps =
    notice !== null
      ? [element("p", "empty", notice)]
      : !showsSteps
        ? []
        : [
            group(
              "Packages",
              run.steps.length,
              table(
                [
                  ["Status", ""],
                  ["Package", ""],
                  ["Script", ""],
                  ["Duration", ""],
                ],
                run.steps.map((step) =>
                  element(
                    "tr",
                    undefined,
                    rowHeader(stepStatusCell(run, step)),
                    element("td", undefined, packageLink(context, step.package)),
                    element("td", "muted", step.script),
                    element("td", "muted", step.durationMs === null ? "" : describeDuration(step.durationMs)),
                  ),
                ),
              ),
            ),
          ];
  return page(title, ...steps, group("Output", null, follow(id, "runs", run.exitedAt === null)));
}

function renderMissing(state: AppState, route: Route): HTMLElement {
  const mainCheckout = state.worktrees.find(({ isMain }) => isMain);
  return page(
    header(["Worktree not found"], {
      lede: [
        "It was removed, or its folder moved. ",
        ...(mainCheckout === undefined ? [] : [link(from(mainCheckout, route.view), "", "See the main checkout")]),
      ],
    }),
  );
}

// Dedicated Output modal: lets users inspect run/server logs without leaving their current view.
const outputDialog = element("dialog", "dialog output-dialog");
outputDialog.setAttribute("aria-labelledby", "output-dialog-title");
document.body.append(outputDialog);

let modalOutput: { kind: "runs" | "servers"; id: string } | null = null;
let savedOutputFocus: SavedFocus | null = null;
let modalSlots: {
  consoleSlot: HTMLElement;
  content: HTMLElement;
  extras: HTMLElement;
  head: HTMLElement;
} | null = null;

function closeOutputModal(): void {
  modalOutput = null;
  if (outputDialog.open) {
    outputDialog.close();
  }
}

outputDialog.addEventListener("close", () => {
  // Ignore stale close events if another modal already opened synchronously before this task ran.
  if (outputDialog.open) {
    return;
  }
  modalOutput = null;
  modalSlots = null;
  const route = parseRoute(location.hash);
  if (route.view.name !== "output" && route.view.name !== "run") {
    stopFollowing();
  }
  outputDialog.replaceChildren();
  if (savedOutputFocus !== null) {
    const saved = savedOutputFocus;
    savedOutputFocus = null;
    restoreFocus(saved);
  }
});

// Clicking the dimmed backdrop outside the sheet closes the modal.
outputDialog.addEventListener("click", (event) => {
  if (event.target === outputDialog) {
    closeOutputModal();
  }
});

function ensureOutputModalSlots(): NonNullable<typeof modalSlots> {
  if (modalSlots !== null && outputDialog.contains(modalSlots.head) && outputDialog.contains(modalSlots.content)) {
    return modalSlots;
  }
  const head = element("header", "output-dialog-head");
  const extras = element("div", "output-dialog-extras");
  const consoleSlot = element("div", "output-dialog-console");
  const content = element("div", "output-dialog-content", extras, consoleSlot);
  outputDialog.replaceChildren(head, content);
  modalSlots = { consoleSlot, content, extras, head };
  return modalSlots;
}

function renderOutputModal(context: Context): void {
  if (modalOutput === null) {
    return;
  }
  const slots = ensureOutputModalSlots();
  // Capture active focus inside the modal before replacing header/extras DOM. Focus inside the mounted
  // console slot stays untouched because we leave the console shell mounted in place across live updates.
  const activeElement = outputDialog.contains(document.activeElement) ? document.activeElement : null;
  const focusInConsole = activeElement !== null && slots.consoleSlot.contains(activeElement);
  const activeKey =
    !focusInConsole && activeElement instanceof HTMLElement ? (activeElement.dataset.focusKey ?? null) : null;

  const { id, kind } = modalOutput;
  const fullPageHref = at(context, kind === "runs" ? { id, name: "run" } : { id, name: "output" });
  const fullPage = link(
    fullPageHref,
    "icon-button",
    icon("ic-arrow-up-right"),
    element("span", "visually-hidden", "Open full page"),
  );
  fullPage.title = "Open full page";
  fullPage.dataset.focusKey = "output-modal-full-page";
  fullPage.addEventListener("click", () => {
    savedOutputFocus = null;
    closeOutputModal();
  });

  const closeBtn = element("button", "icon-button", icon("ic-x"), element("span", "visually-hidden", "Close"));
  closeBtn.type = "button";
  closeBtn.title = "Close (Esc)";
  closeBtn.dataset.focusKey = "output-modal-close";
  closeBtn.addEventListener("click", closeOutputModal);

  let titleNodes: (Node | string)[];
  let factNodes: Node[] = [];
  const actionNodes: Node[] = [];
  const extraNodes: Node[] = [];
  let consoleNode: HTMLElement | null = null;

  if (kind === "runs") {
    const run = context.state.runs.find((candidate) => candidate.id === id);
    if (run === undefined) {
      titleNodes = ["Run not found"];
      extraNodes.push(element("p", "empty", "The app keeps its recent runs since it last started."));
    } else {
      const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === run.worktree);
      const endMs = run.exitedAt === null ? context.now.getTime() : Date.parse(run.exitedAt);
      const durationMs = Math.max(0, endMs - Date.parse(run.startedAt));
      titleNodes = [describeRun(run)];
      factNodes = [
        runStateCell(run),
        element("span", undefined, worktree === undefined ? run.worktree : describeWorktree(worktree)),
        element("span", undefined, `Started ${describeAge(run.startedAt, context.now)}`),
        element("span", undefined, describeDuration(durationMs)),
      ];
      if (canStopRun(run)) {
        actionNodes.push(stopRunButton(run));
      }
      const { notice, showsSteps } = describeRunSteps(run);
      if (notice !== null) {
        extraNodes.push(element("p", "empty", notice));
      } else if (showsSteps) {
        extraNodes.push(
          table(
            [
              ["Status", ""],
              ["Package", ""],
              ["Script", ""],
              ["Duration", ""],
            ],
            run.steps.map((step) =>
              element(
                "tr",
                undefined,
                rowHeader(stepStatusCell(run, step)),
                element(
                  "td",
                  undefined,
                  (() => {
                    const anchor = packageLink(context, step.package);
                    anchor.dataset.focusKey = `output-modal-step-${step.package}-${step.script}`;
                    anchor.addEventListener("click", () => {
                      savedOutputFocus = null;
                      closeOutputModal();
                    });
                    return anchor;
                  })(),
                ),
                element("td", "muted", step.script),
                element("td", "muted", step.durationMs === null ? "" : describeDuration(step.durationMs)),
              ),
            ),
          ),
        );
      }
      consoleNode = follow(id, "runs", run.exitedAt === null);
    }
  } else {
    const started = context.state.started.find((candidate) => candidate.id === id);
    if (started === undefined) {
      titleNodes = ["Output not found"];
      extraNodes.push(
        element(
          "p",
          "empty",
          "The app keeps output only for servers it started since it last launched, and only the most recent start of each environment.",
        ),
      );
    } else {
      const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === started.worktree);
      const row = serverRowsOf(context.state).find((candidate) => candidate.started === started)!;
      const ports = row.server?.ports ?? [];
      titleNodes = [packageName(started.package), element("span", "page-tag", started.script)];
      factNodes = [
        stateCell(row),
        element("span", undefined, worktree === undefined ? started.worktree : describeWorktree(worktree)),
        element("span", undefined, `Started ${describeAge(started.startedAt, context.now)}`),
      ];
      if (ports.length > 0 && isRunning(row)) {
        const openPort = external(
          `http://localhost:${ports[0]}/`,
          "text-button primary",
          `Open :${ports[0]}`,
          icon("ic-arrow-up-right", "out"),
        );
        openPort.dataset.focusKey = `output-modal-open-port-${id}`;
        actionNodes.push(openPort);
      }
      actionNodes.push(...stopAction(row, worktree === undefined ? started.worktree : describeWorktree(worktree)));
      consoleNode = follow(id, "servers", isRunning(row));
    }
  }

  const title = element("h2", "output-dialog-title", ...titleNodes);
  title.id = "output-dialog-title";
  slots.head.replaceChildren(
    element(
      "div",
      "output-dialog-heading",
      title,
      ...(factNodes.length === 0 ? [] : [element("div", "output-dialog-facts", ...factNodes)]),
    ),
    element("div", "output-dialog-actions", ...actionNodes, fullPage, closeBtn),
  );
  if (hasSelectionInside(slots.extras)) {
    pendingRender = true;
  } else {
    slots.extras.replaceChildren(...extraNodes);
  }
  if (consoleNode === null) {
    slots.consoleSlot.replaceChildren();
  } else if (consoleNode.parentElement !== slots.consoleSlot) {
    slots.consoleSlot.replaceChildren(consoleNode);
  }

  if (activeKey !== null) {
    outputDialog.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(activeKey)}"]`)?.focus();
  }
}

function openOutputModal(kind: "runs" | "servers", id: string): void {
  if (latest === undefined) {
    return;
  }
  const route = parseRoute(location.hash);
  const selection = selectWorktree(latest, route.worktree);
  if (selection === undefined) {
    return;
  }
  if (!outputDialog.open) {
    savedOutputFocus = captureFocus();
  }
  modalOutput = { id, kind };
  renderOutputModal({ ...selection, now: new Date(), route, state: latest });
  if (!outputDialog.open) {
    outputDialog.showModal();
    outputDialog.querySelector<HTMLElement>('[data-focus-key="output-modal-close"]')?.focus();
  }
}

/* Rendering */

let shownView = "";
let shownPackageKey = "";

// Whether the user currently holds a non-collapsed text selection inside `container`.
function hasSelectionInside(container: Node): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
    return false;
  }
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  return (anchor !== null && container.contains(anchor)) || (focus !== null && container.contains(focus));
}

document.addEventListener("selectionchange", () => {
  if (pendingRender && !hasSelectionInside(main) && (modalSlots === null || !hasSelectionInside(modalSlots.extras))) {
    pendingRender = false;
    render();
  }
});

function render(force = false): void {
  if (latest === undefined) {
    return;
  }
  const key = location.hash;
  const isSameView = key === shownView;
  // Never wipe an active text selection inside `main` during a background live update.
  if (!force && isSameView && hasSelectionInside(main)) {
    pendingRender = true;
    return;
  }
  pendingRender = false;

  const route = parseRoute(key);
  const selection = selectWorktree(latest, route.worktree);
  const context: Context | null =
    selection === undefined ? null : { ...selection, now: new Date(), route, state: latest };
  const worktree = selection?.worktree;

  // Capture focus inside `main` BEFORE building the replacement view, because `renderOutput`/`renderRun`
  // reuse and reparent `following.shell` before `main.replaceChildren(view)` runs.
  const scroll = main.scrollTop;
  const active = main.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  const focusKey = active?.dataset.focusKey ?? null;
  const caret =
    active instanceof HTMLInputElement
      ? ([active.selectionStart, active.selectionEnd] as const)
      : ([null, null] as const);
  let focusedHref: string | null = null;
  let focusedHrefIndex = 0;
  if (focusKey === null && active instanceof HTMLAnchorElement) {
    focusedHref = active.getAttribute("href");
    if (focusedHref !== null) {
      const same = [...main.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(focusedHref)}"]`)];
      focusedHrefIndex = Math.max(0, same.indexOf(active));
    }
  }

  captureTabRects(document);
  renderSidebar(latest, context, route);
  const view =
    context === null
      ? renderMissing(latest, route)
      : route.view.name === "overview"
        ? renderOverview(context)
        : route.view.name === "packages"
          ? renderPackages(context)
          : route.view.name === "package"
            ? renderPackage(context, route.view.package, route.view.tab)
            : route.view.name === "servers"
              ? renderServers(context)
              : route.view.name === "output"
                ? renderOutput(context, route.view.id)
                : route.view.name === "runs"
                  ? renderRuns(context)
                  : route.view.name === "run"
                    ? renderRun(context, route.view.id)
                    : renderGitHub(context);
  // Without a token every action is off; say so once at the top, not only in each disabled button's tooltip.
  if (token === null) {
    view.prepend(
      element(
        "div",
        "notice read-only",
        icon("ic-lock"),
        element("div", undefined, element("strong", undefined, "Read-only. "), NO_TOKEN),
      ),
    );
  }
  if (route.view.name !== "output" && route.view.name !== "run" && modalOutput === null) {
    stopFollowing();
  }

  const packageKey = route.view.name === "package" ? `${route.worktree ?? ""}:${route.view.package}` : "";
  const isSamePackageTabSwitch = !isSameView && packageKey !== "" && packageKey === shownPackageKey;

  main.replaceChildren(view);
  if (isSameView) {
    main.scrollTop = scroll;
    if (focusKey !== null) {
      const next = main.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`);
      next?.focus();
      if (next instanceof HTMLInputElement && caret[0] !== null) {
        next.setSelectionRange(caret[0], caret[1]);
      }
    } else if (focusedHref !== null) {
      const same = [...main.querySelectorAll<HTMLAnchorElement>(`a[href="${CSS.escape(focusedHref)}"]`)];
      (same[focusedHrefIndex] ?? same[0])?.focus();
    }
  } else {
    main.scrollTop = 0;
    document.title = describeTitle(route.view, worktree);
    if (isSamePackageTabSwitch) {
      // Switching tabs within a package eases only the tab body, keeping the header steady.
      view.querySelector(".package-main")?.classList.add("enter");
    } else {
      view.classList.add("enter");
    }
  }
  syncTabThumbs(true, document);
  if (isSameView) {
    animateCheckTransitions();
  } else {
    // Seed current strip kinds so subsequent live updates animate from this view's initial state.
    for (const step of main.querySelectorAll<HTMLElement>("[data-strip-key]")) {
      lastCheckKinds.set(step.dataset.stripKey!, step.dataset.stripKind ?? "never");
    }
  }
  if (modalOutput !== null && outputDialog.open) {
    if (context === null) {
      savedOutputFocus = null;
      closeOutputModal();
    } else {
      renderOutputModal(context);
    }
  }
  shownView = key;
  shownPackageKey = packageKey;
}

let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let connectionState: "live" | "reconnecting" | "lost" | "connecting" = "connecting";

function setConnection(state: "live" | "reconnecting" | "lost" | "connecting", text: string): void {
  connectionState = state;
  connection.dataset.state = state;
  connection.textContent = text;
}

window.addEventListener("hashchange", () => {
  if (outputDialog.open || modalOutput !== null) {
    savedOutputFocus = null;
    closeOutputModal();
  }
  render(true);
  if (!worktreeMenu.matches(":popover-open")) {
    main.focus({ preventScroll: true });
  }
});

/** Follows the app through the events stream every tab shares, or one of this tab's own where shared workers are missing. */
function openConnection(handlers: {
  onState: (state: AppState) => void;
  onStatus: (status: ConnectionStatus) => void;
}): Connection {
  if (typeof SharedWorker === "undefined") {
    return connect(transport, handlers);
  }
  const worker = new SharedWorker(new URL("./connection-worker.ts", import.meta.url), { type: "module" });
  return connectThroughPort(worker.port, handlers);
}

const appStream = openConnection({
  onState: (state) => {
    latest = state;
    render();
  },
  onStatus: (status) => {
    if (status === "live") {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      setConnection("live", "Live");
    } else if (connectionState !== "lost") {
      setConnection("reconnecting", "Reconnecting…");
      if (reconnectTimer === undefined) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined;
          setConnection("lost", "Disconnected");
        }, 10_000);
      }
    }
  },
});

// A tab cannot say reliably that it closed, so it says so as it is hidden; one restored from the
// back-forward cache has left the shared stream, and loads again to join it.
window.addEventListener("pagehide", () => appStream.close());
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    location.reload();
  }
});

/*
 * Keyboard: G then a view's letter opens it, W opens the worktree list, / focuses search, ? opens shortcuts.
 * Inactive while typing, with a modifier held, or with a dialog or menu open.
 */
const VIEW_KEYS: Record<string, "overview" | "packages" | "github" | "servers" | "runs"> = {
  c: "runs",
  i: "github",
  o: "overview",
  p: "packages",
  s: "servers",
};
let awaitsView = 0;

document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    target.isContentEditable ||
    target.closest("input, textarea, select") !== null ||
    dialog.open ||
    outputDialog.open ||
    worktreeMenu.matches(":popover-open")
  ) {
    return;
  }
  if (event.key === "?") {
    event.preventDefault();
    showShortcutsDialog();
    return;
  }
  if (event.key === "/") {
    const searchInput = main.querySelector<HTMLInputElement>('[data-focus-key="package-search"]');
    if (searchInput !== null) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
    return;
  }
  const key = event.key.toLowerCase();
  const view = VIEW_KEYS[key];
  if (Date.now() - awaitsView < 1200 && view !== undefined) {
    awaitsView = 0;
    event.preventDefault();
    location.hash = routeHref({ name: view }, parseRoute(location.hash).worktree);
  } else if (key === "g") {
    awaitsView = Date.now();
  } else if (key === "w") {
    event.preventDefault();
    worktreeMenu.showPopover();
  }
});

shortcutsButton.addEventListener("click", showShortcutsDialog);

refresh.addEventListener("click", async () => {
  refresh.disabled = true;
  refreshIcon.classList.add("spin");
  const failure = describeRefresh(await api.refresh());
  refreshIcon.classList.remove("spin");
  refresh.disabled = false;
  if (failure !== null) {
    showMessage(`${failure}\n\nTry refreshing again, or check that the dev app server is still running.`);
  }
});

// Ages such as "2 min ago" move on without new state.
setInterval(() => render(), 30_000);
