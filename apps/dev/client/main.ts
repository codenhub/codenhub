import "./style.css";
import { createTheme } from "@codenhub/theme";

import { isStartedAs } from "../shared/servers.ts";
import { themeOptions } from "../shared/theme-options.ts";
import type {
  AppState,
  AttentionItem,
  Issue,
  PackageInfo,
  PullRequest,
  ReleaseCheck,
  ReleaseReadiness,
  Run,
  RunStep,
  Server,
  SizeRecord,
  SourceBreakdown,
  StartedServer,
  UnreleasedCommit,
  Worktree,
} from "../shared/types.ts";
import { RELEASE_COMMAND, RUN_COMMANDS } from "../shared/types.ts";
import {
  describeAge,
  describeChanges,
  describeDivergence,
  describeDuration,
  describeRegistry,
  describeRelease,
  describeSize,
  describeSizeChange,
  describeTranslations,
  formatBytes,
} from "./describe.ts";
import {
  knownPackageNames,
  packagesOfIssue,
  packagesChangedBy,
  type PackageWork,
  pullRequestOf,
  shortName,
  workByPackage,
} from "./model.ts";
import { parseRoute, type Route, routeHref, type View } from "./route.ts";

const theme = createTheme(themeOptions).init();
document.querySelector("#theme-toggle")?.addEventListener("click", theme.toggle);

const main = document.querySelector<HTMLElement>("#main")!;
const worktreeButton = document.querySelector<HTMLButtonElement>("#worktree-button")!;
const worktreeIcon = document.querySelector<HTMLElement>("#worktree-icon")!;
const worktreeName = document.querySelector<HTMLElement>("#worktree-name")!;
const worktreeMenu = document.querySelector<HTMLElement>("#worktree-menu")!;
const tabs = [...document.querySelectorAll<HTMLAnchorElement>(".tabs [data-view]")];
const connection = document.querySelector<HTMLElement>("#connection")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;

let latest: AppState | undefined;

/**
 * The token the app printed in its address, which every request that stops or starts something carries.
 * Kept so a reload or a link opened later still has it; taken out of the address so it is not shared with it.
 */
const TOKEN_KEY = "codenhub-dev-token";
const token = ((): string | null => {
  const fromAddress = new URLSearchParams(location.search).get("token");
  if (fromAddress !== null) {
    history.replaceState(null, "", location.pathname + location.hash);
    try {
      localStorage.setItem(TOKEN_KEY, fromAddress);
    } catch {
      // Storage may be blocked; the token still works until the page reloads.
    }
    return fromAddress;
  }
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
})();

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

function link(href: string, className: string, ...children: (Node | string)[]): HTMLAnchorElement {
  const node = element("a", className, ...children);
  node.href = href;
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

function nameOf(worktree: Worktree): string {
  return worktree.branch ?? `Detached at ${worktree.head.slice(0, 7)}`;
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

function header(title: (Node | string)[], ...rest: Node[]): HTMLElement {
  return element("header", "page-header", element("h1", "page-title", ...title), ...rest);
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

/** A number cell that fades when there is nothing to count. */
function countCell(count: number): HTMLTableCellElement {
  return element("td", count === 0 ? "number faint" : "number", String(count));
}

/** Sorted the way the list should hold still: main checkout first, then by branch name. */
function sorted(worktrees: readonly Worktree[]): Worktree[] {
  return [...worktrees].sort((a, b) => Number(b.isMain) - Number(a.isMain) || nameOf(a).localeCompare(nameOf(b)));
}

/* What one render needs */

interface Context {
  state: AppState;
  route: Route;
  /** The worktree the hub is seen from. */
  worktree: Worktree;
  /** Package names to match branches, pull requests, and issues against. */
  names: string[];
  work: Map<string, PackageWork>;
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
    nameOf(worktree),
  );
  node.title = `See the hub from ${nameOf(worktree)}`;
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
  if (pull.isDraft) {
    return element("span", "muted", "Draft");
  }
  switch (pull.reviewDecision) {
    case "APPROVED":
      return element("span", "status-text success", icon("ic-circle-check"), "Approved");
    case "CHANGES_REQUESTED":
      return element("span", "status-text warning", icon("ic-triangle-alert"), "Changes requested");
    case "REVIEW_REQUIRED":
      return element("span", "muted", "Review required");
    default:
      // The repository requires no review, so saying so on every pull request says nothing.
      return element("span", "faint");
  }
}

/* Sidebar */

function renderSidebar(context: Context | null, route: Route): void {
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
    worktreeIcon.className = "ic-circle-alert";
    return;
  }
  const { state, worktree } = context;
  worktreeName.textContent = nameOf(worktree);
  worktreeButton.title = worktree.path;
  worktreeIcon.className = worktree.isMain ? "ic-house" : "ic-git-branch";

  const setCount = (id: string, count: number, title: string, tone = ""): void => {
    const node = document.querySelector<HTMLElement>(`#count-${id}`)!;
    node.hidden = count === 0;
    node.textContent = String(count);
    node.title = title;
    node.className = `count ${tone}`.trim();
  };
  const errors = state.attention.filter(({ severity }) => severity === "error").length;
  setCount(
    "overview",
    state.attention.length,
    `${state.attention.length} item(s) need attention`,
    errors > 0 ? "danger" : "warning",
  );
  setCount("packages", worktree.packages?.length ?? 0, "Packages this worktree's hub reports");
  const open = state.github.pullRequests.length + state.github.issues.length;
  setCount(
    "github",
    open,
    `${state.github.pullRequests.length} pull requests and ${state.github.issues.length} issues open`,
  );
  setCount("servers", state.servers.servers.length, "Development servers running on this machine");
  const running = state.runs.filter(({ exitedAt }) => exitedAt === null).length;
  setCount("runs", running, `${running} check(s) running`);

  renderMenu(context);
}

function renderMenu(context: Context): void {
  const flagged = new Set(context.state.attention.map(({ worktree }) => worktree));
  const items = sorted(context.state.worktrees).map((worktree) => {
    const meta = [worktree.isMain ? "Main checkout" : describeDivergence(worktree)];
    if (worktree.changes > 0) {
      meta.push(`${describeChanges(worktree.changes)} uncommitted`);
    }
    const pull = pullRequestOf(worktree, context.state.github.pullRequests);
    if (pull !== undefined) {
      meta.push(`#${pull.number}`);
    }
    const isSelected = worktree.path === context.worktree.path;
    const item = link(
      from(worktree, context.route.view),
      "menu-item",
      icon(flagged.has(worktree.path) ? "ic-circle-alert" : worktree.isMain ? "ic-house" : "ic-git-branch"),
      element(
        "span",
        "menu-text",
        element("span", "menu-name", nameOf(worktree)),
        element("span", "menu-meta", meta.join(" · ")),
      ),
      icon(isSelected ? "ic-check" : "", "menu-check"),
    );
    item.title = worktree.path;
    if (isSelected) {
      item.setAttribute("aria-current", "true");
    }
    if (flagged.has(worktree.path)) {
      item.classList.add("flagged");
    }
    return item;
  });
  const focused = worktreeMenu.contains(document.activeElement) ? document.activeElement?.getAttribute("href") : null;
  worktreeMenu.replaceChildren(element("div", "menu-heading", "Worktrees"), ...items);
  if (focused !== null && focused !== undefined) {
    worktreeMenu.querySelector<HTMLElement>(`a[href="${CSS.escape(focused)}"]`)?.focus();
  }
}

/** Opens the list under its button; anchor positioning is not in every browser yet, so it is placed by hand. */
worktreeMenu.addEventListener("toggle", (event) => {
  if ((event as ToggleEvent).newState !== "open") {
    worktreeButton.setAttribute("aria-expanded", "false");
    return;
  }
  worktreeButton.setAttribute("aria-expanded", "true");
  const box = worktreeButton.getBoundingClientRect();
  worktreeMenu.style.top = `${box.bottom + 4}px`;
  worktreeMenu.style.left = `${box.left}px`;
  worktreeMenu.style.minWidth = `${box.width}px`;
  (worktreeMenu.querySelector<HTMLElement>('[aria-current="true"]') ?? worktreeMenu.querySelector("a"))?.focus();
});

worktreeMenu.addEventListener("keydown", (event) => {
  const items = [...worktreeMenu.querySelectorAll<HTMLElement>("a")];
  const index = items.indexOf(document.activeElement as HTMLElement);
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

/** Why this worktree shows no packages, or that it shows old ones; empty when they read fine. */
function packageNotices(context: Context): HTMLElement[] {
  const { worktree } = context;
  if (worktree.packagesUnavailable !== null) {
    const notice = element(
      "div",
      "notice",
      icon("ic-package"),
      element("div", undefined, worktree.packagesUnavailable),
    );
    const main = context.state.worktrees.find(({ isMain }) => isMain);
    if (main !== undefined && main !== worktree) {
      notice.lastElementChild!.append(" ", link(from(main, context.route.view), "", "See the main checkout"));
    }
    return [notice];
  }
  if (worktree.packagesError !== null) {
    return [
      element(
        "div",
        "notice danger",
        icon("ic-circle-alert"),
        element(
          "div",
          undefined,
          element("strong", undefined, "Packages could not be read. "),
          worktree.packagesError,
          worktree.packages === null ? "" : " What shows is what was last read.",
        ),
      ),
    ];
  }
  if (worktree.packages === null && worktree.isReading) {
    return [element("p", "empty status-text", icon("ic-loader-circle", "spin"), "Reading packages")];
  }
  return [];
}

function gitHubNotice(context: Context): HTMLElement[] {
  const { github } = context.state;
  if (github.error !== null) {
    return [
      element(
        "div",
        "notice danger",
        icon("ic-circle-alert"),
        element(
          "div",
          undefined,
          element("strong", undefined, "GitHub could not be read. "),
          github.error,
          github.pullRequests.length + github.issues.length === 0 ? "" : " What shows is what was last read.",
        ),
      ),
    ];
  }
  if (github.readAt === null) {
    return [element("p", "empty status-text", icon("ic-loader-circle", "spin"), "Reading GitHub")];
  }
  return [];
}

/* Overview */

function renderAttentionItem(item: AttentionItem, context: Context): HTMLElement {
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === item.worktree);
  const row = element(
    "li",
    `attention-item ${item.severity}`,
    icon(item.severity === "error" ? "ic-circle-alert" : "ic-triangle-alert"),
    element(
      "div",
      "attention-text",
      element(
        "strong",
        undefined,
        element("span", "visually-hidden", item.severity === "error" ? "Error: " : "Warning: "),
        item.title,
      ),
      element("p", undefined, item.detail),
    ),
  );
  if (worktree !== undefined) {
    row.append(branchLink(worktree, { name: "overview" }));
  }
  return row;
}

function tile(href: string, label: string, value: string, detail: string, tone = ""): HTMLElement {
  return link(
    href,
    `tile ${tone}`.trim(),
    element("span", "tile-label", label),
    element("span", "tile-value", value),
    element("span", "tile-detail", detail),
  );
}

function renderTiles(context: Context): HTMLElement {
  const { worktree, work, state } = context;
  const packages = worktree.packages;
  const published = packages?.filter(({ isPrivate }) => !isPrivate) ?? [];
  const unreleased = published.filter((info) => describeRelease(info).isPending).length;
  const active = [...work.values()].filter(({ branches }) => branches.length > 0);
  const branches = new Set(active.flatMap(({ branches: list }) => list.map(({ path: where }) => where)));
  const github = state.github.readAt === null ? null : state.github;
  const packagesView = at(context, { name: "packages" });
  const githubView = at(context, { name: "github" });
  return element(
    "div",
    "tiles",
    tile(
      packagesView,
      "Packages",
      packages === null ? "–" : String(packages.length),
      packages === null
        ? "Not read here"
        : `${published.length} published, ${packages.length - published.length} internal`,
    ),
    tile(
      packagesView,
      "Changed since release",
      packages === null ? "–" : String(unreleased),
      unreleased === 0 ? "Every version carries its changes" : "Commits the version does not carry yet",
      unreleased > 0 && worktree.isMain ? "warning" : "",
    ),
    tile(
      packagesView,
      "Being worked on",
      String(active.length),
      active.length === 0
        ? "No branch changes a package"
        : `By ${branches.size} branch${branches.size === 1 ? "" : "es"}`,
    ),
    tile(
      githubView,
      "Pull requests",
      github === null ? "–" : String(github.pullRequests.length),
      github === null ? "Not read yet" : `${github.pullRequests.filter(({ isDraft }) => isDraft).length} drafts`,
    ),
    tile(
      githubView,
      "Issues",
      github === null ? "–" : String(github.issues.length),
      github === null ? "Not read yet" : "Open on GitHub",
    ),
  );
}

function renderInProgress(context: Context): HTMLElement {
  const versions = new Map(context.worktree.packages?.map((info) => [info.package, info.version]) ?? []);
  const rows = [...context.work]
    .filter(([, { branches, pullRequests }]) => branches.length > 0 || pullRequests.length > 0)
    .map(([name, { branches, pullRequests, issues }]) =>
      element(
        "tr",
        "row-link",
        rowHeader(packageLink(context, name, "cover")),
        element("td", undefined, versions.get(name) ?? ""),
        element(
          "td",
          undefined,
          branches.length === 0
            ? element("span", "faint", "None here")
            : chips(...branches.map((worktree) => branchLink(worktree, context.route.view))),
        ),
        element(
          "td",
          undefined,
          pullRequests.length === 0 ? element("span", "faint", "None") : chips(...pullRequests.map(pullLink)),
        ),
        countCell(issues.length),
      ),
    );
  return group(
    "In progress",
    rows.length,
    rows.length === 0
      ? element("p", "empty", "No branch or pull request changes a package.")
      : table(
          [
            ["Package", ""],
            ["Version", ""],
            ["Branches", ""],
            ["Pull requests", ""],
            ["Issues", "number"],
          ],
          rows,
        ),
  );
}

function renderOverview(context: Context): HTMLElement {
  const { worktree, state } = context;
  const pull = pullRequestOf(worktree, state.github.pullRequests);
  const read = worktree.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Reading now")
    : describeAge(worktree.packagesReadAt, context.now);
  const entries: [string, Node | string][] = [
    ["Against main", describeDivergence(worktree)],
    ["Uncommitted", describeChanges(worktree.changes)],
    ["Packages read", read],
  ];
  if (!worktree.isMain) {
    entries.push([
      "Changes",
      worktree.touched === null
        ? "Not read yet"
        : worktree.touched.length === 0
          ? "No package"
          : chips(
              ...worktree.touched.map((name) =>
                link(at(context, { name: "package", package: name }), "chip", shortName(name)),
              ),
            ),
    ]);
  }
  if (pull !== undefined) {
    entries.push(["Pull request", chips(pullLink(pull), review(pull))]);
  }
  return page(
    header(
      ["Overview", element("span", "page-tag", worktree.isMain ? "Main checkout" : nameOf(worktree))],
      element(
        "p",
        "lede",
        worktree.isMain
          ? "The hub as the main checkout has it, and what every branch and pull request is doing to it."
          : "The hub as this branch has it. Versions and release state are this branch's own.",
      ),
      path(worktree.path),
      element("div", "row-actions", openButton(worktree)),
      facts(entries),
    ),
    ...packageNotices(context),
    renderTiles(context),
    renderInProgress(context),
    group(
      "Needs attention",
      state.attention.length === 0 ? null : state.attention.length,
      state.attention.length === 0
        ? element("p", "empty", "Nothing needs attention.")
        : element(
            "div",
            "sheet",
            element("ul", "list", ...state.attention.map((item) => renderAttentionItem(item, context))),
          ),
    ),
  );
}

/* Packages */

function statusCell(info: PackageInfo): HTMLTableCellElement {
  if (info.errors.length > 0) {
    const problem = element("span", "status-text danger", icon("ic-circle-alert"), "Fact unreadable");
    problem.title = info.errors.join("\n");
    return element("td", undefined, problem);
  }
  const status = info.status ?? "";
  return element("td", "muted", status.charAt(0).toUpperCase() + status.slice(1));
}

function releaseText(info: PackageInfo, isMain: boolean): HTMLElement {
  const release = describeRelease(info);
  // Every branch carries commits since the last release by design; only on main is that something to act on.
  return release.isPending && isMain
    ? element("span", "status-text warning", icon("ic-triangle-alert"), release.text)
    : element("span", release.text === "Nothing new" ? "faint" : "", release.text);
}

/** Branches, pull requests, and issues on a package, as icon counts; only what there is. */
function workCell(work: PackageWork | undefined): HTMLTableCellElement {
  const counts = [
    ["ic-git-branch", work?.branches.length ?? 0, "branch", "branches"],
    ["ic-git-pull-request", work?.pullRequests.length ?? 0, "pull request", "pull requests"],
    ["ic-circle-dot", work?.issues.length ?? 0, "issue", "issues"],
  ] as const;
  const shown = counts.filter(([, count]) => count > 0);
  if (shown.length === 0) {
    return element("td", "faint", "None");
  }
  return element(
    "td",
    undefined,
    element(
      "span",
      "work",
      ...shown.map(([name, count, one, many]) => {
        const item = element("span", undefined, icon(name), String(count));
        item.title = `${count} ${count === 1 ? one : many}`;
        return item;
      }),
    ),
  );
}

function nameCell(context: Context, info: PackageInfo): HTMLTableCellElement {
  return rowHeader(element("div", "cell-main", packageLink(context, info.package, "cover"), path(info.location)));
}

function renderPackages(context: Context): HTMLElement {
  const { worktree } = context;
  const sections: HTMLElement[] = [];
  if (worktree.packages !== null) {
    const published = worktree.packages.filter(({ isPrivate }) => !isPrivate);
    const internal = worktree.packages.filter(({ isPrivate }) => isPrivate);
    sections.push(
      group(
        "Published",
        published.length,
        table(
          [
            ["Package", ""],
            ["Version", ""],
            ["On npm", ""],
            ["Since release", ""],
            ["Work", ""],
            ["Size, gzipped", "number"],
            ["Status", ""],
          ],
          published.map((info) => {
            const size = describeSize(info);
            return element(
              "tr",
              "row-link",
              nameCell(context, info),
              element("td", undefined, info.version ?? ""),
              registryCell(context, info),
              element("td", undefined, releaseText(info, worktree.isMain)),
              workCell(context.work.get(info.package)),
              element("td", size === null ? "number faint" : "number", size ?? "Not measured"),
              statusCell(info),
            );
          }),
        ),
      ),
      group(
        "Internal",
        internal.length,
        table(
          [
            ["Package", ""],
            ["Version", ""],
            ["Environments", ""],
            ["Work", ""],
          ],
          internal.map((info) =>
            element(
              "tr",
              "row-link",
              nameCell(context, info),
              element("td", undefined, info.version ?? ""),
              element("td", info.environments.length === 0 ? "faint" : "", info.environments.join(", ") || "None"),
              workCell(context.work.get(info.package)),
            ),
          ),
        ),
      ),
    );
  }
  return page(
    header(
      ["Packages", element("span", "page-tag", worktree.isMain ? "Main checkout" : nameOf(worktree))],
      element("p", "lede", "Versions and release state as this worktree's hub reports them, with the work on each."),
    ),
    ...packageNotices(context),
    ...sections,
  );
}

/* One package */

function branchRows(context: Context, branches: readonly Worktree[]): HTMLElement {
  return branches.length === 0
    ? element("p", "empty", "No branch changes it.")
    : table(
        [
          ["Branch", ""],
          ["Against main", ""],
          ["Uncommitted", ""],
          ["Pull request", ""],
        ],
        branches.map((worktree) => {
          const pull = pullRequestOf(worktree, context.state.github.pullRequests);
          return element(
            "tr",
            undefined,
            rowHeader(branchLink(worktree, context.route.view)),
            element("td", undefined, describeDivergence(worktree)),
            element("td", worktree.changes === 0 ? "faint" : "", describeChanges(worktree.changes)),
            element(
              "td",
              undefined,
              pull === undefined ? element("span", "faint", "None") : chips(pullLink(pull), review(pull)),
            ),
          );
        }),
      );
}

function pullRows(context: Context, pulls: readonly PullRequest[], withPackages: boolean): HTMLElement {
  if (pulls.length === 0) {
    return element("p", "empty", "No open pull request.");
  }
  const branches = new Map(
    context.state.worktrees.flatMap((worktree) => (worktree.branch === null ? [] : [[worktree.branch, worktree]])),
  );
  const columns: [string, string][] = [
    ["Pull request", ""],
    ...(withPackages ? [["Packages", ""] as [string, string]] : []),
    ["Branch", ""],
    ["Review", ""],
    ["Updated", ""],
  ];
  return table(
    columns,
    pulls.map((pull) => {
      const local = branches.get(pull.branch);
      const title = rowHeader(
        element(
          "div",
          "cell-main cell-title",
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
        ...(withPackages
          ? [
              element(
                "td",
                undefined,
                packageChips(context, packagesChangedBy(pull, context.state.worktrees, context.names)),
              ),
            ]
          : []),
        element(
          "td",
          undefined,
          local === undefined ? element("span", "muted", pull.branch) : branchLink(local, context.route.view),
        ),
        element("td", undefined, review(pull)),
        element("td", "faint", describeAge(pull.updatedAt, context.now)),
      );
    }),
  );
}

function issueRows(context: Context, issues: readonly Issue[], withPackages: boolean): HTMLElement {
  if (issues.length === 0) {
    return element("p", "empty", "No open issue.");
  }
  const columns: [string, string][] = [
    ["Issue", ""],
    ...(withPackages ? [["Packages", ""] as [string, string]] : []),
    ["Updated", ""],
  ];
  return table(
    columns,
    issues.map((issue) =>
      element(
        "tr",
        undefined,
        rowHeader(
          element(
            "div",
            "cell-main cell-title",
            external(
              issue.url,
              "title-link",
              element("span", "faint", `#${issue.number} `),
              issue.title,
              icon("ic-arrow-up-right", "out"),
            ),
          ),
        ),
        ...(withPackages
          ? [element("td", undefined, packageChips(context, packagesOfIssue(issue, context.names)))]
          : []),
        element("td", "faint", describeAge(issue.updatedAt, context.now)),
      ),
    ),
  );
}

function renderPackage(context: Context, name: string): HTMLElement {
  const info = context.worktree.packages?.find(({ package: candidate }) => candidate === name);
  const work = context.work.get(name);
  const crumb = link(at(context, { name: "packages" }), "crumb", icon("ic-arrow-left"), "Packages");
  if (work === undefined) {
    const missing = header(
      ["Package not found"],
      element("p", "lede", "This worktree's hub does not report a package by that name."),
    );
    missing.prepend(crumb);
    return page(missing);
  }
  const title = header([packageName(name), element("span", "page-tag", info?.version ?? "")]);
  title.prepend(crumb);
  if (info !== undefined) {
    const size = describeSize(info);
    const npm = describeRegistry(info, context.state.registry.versions);
    const links = [
      ...(isWebAddress(info.homepage) ? [external(info.homepage, "chip", icon("ic-house"), "Homepage")] : []),
      ...(isWebAddress(info.metadata?.demoUrl)
        ? [external(info.metadata.demoUrl, "chip", icon("ic-play"), "Demo")]
        : []),
    ];
    title.append(
      ...(info.description ? [element("p", "lede", info.description)] : []),
      path(info.location),
      facts([
        ["Since release", releaseText(info, context.worktree.isMain)],
        ...(npm === null
          ? []
          : [["On npm", `${npm} · read ${describeAge(context.state.registry.readAt, context.now)}`] as const]),
        ...(info.isPrivate
          ? [["Environments", info.environments.join(", ") || "None"] as const]
          : [
              ["Translations", describeTranslations(info)] as const,
              ["Size, gzipped", size ?? "Not measured"] as const,
            ]),
        ...(info.metadata ? [["Catalogs", info.metadata.listed ? "Listed" : "Not listed"] as const] : []),
        ...(links.length === 0 ? [] : [["Links", chips(...links)] as const]),
        ["Status", statusCell(info).textContent || "Unknown"],
        ["Seen from", context.worktree.isMain ? "Main checkout" : nameOf(context.worktree)],
      ]),
    );
  }
  return page(
    title,
    ...(info === undefined ? packageNotices(context) : []),
    ...(info !== undefined && info.errors.length > 0
      ? [element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, info.errors.join(" ")))]
      : []),
    ...(info === undefined || info.environments.length === 0
      ? []
      : [group("Environments", info.environments.length, environmentRows(context, info))]),
    ...(info === undefined ? [] : [checksGroup(context, info.package)]),
    ...(info === undefined || info.isPrivate ? [] : [releaseGroup(context, info.package)]),
    ...(info?.release ? unreleasedGroup(context, info) : []),
    ...(info === undefined ? [] : [documentationGroup(info)]),
    ...(info?.size ? [sizeGroup(context, info)] : []),
    ...(info === undefined ? [] : [otherWorktreesGroup(context, info.package)]),
    group("Branches changing it", work.branches.length, branchRows(context, work.branches)),
    group("Pull requests", work.pullRequests.length, pullRows(context, work.pullRequests, false)),
    group("Issues", work.issues.length, issueRows(context, work.issues, false)),
  );
}

/* Package facts */

/** Whether an address from a manifest is a web page, so a link never runs a `javascript:` address. */
function isWebAddress(value: string | null | undefined): value is string {
  try {
    return typeof value === "string" && ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function registryCell(context: Context, info: PackageInfo): HTMLTableCellElement {
  const text = describeRegistry(info, context.state.registry.versions) ?? "";
  return element("td", text === info.version ? "" : "faint", text);
}

/**
 * Commit lists the page asked for, by worktree and package, with when that worktree's packages were read;
 * `commits` keeps the last list while the next loads, and is `null` when the worktree's hub does not list them.
 */
const commitLists = new Map<string, { readAt: string | null; commits: UnreleasedCommit[] | null }>();

async function loadCommits(worktree: Worktree, info: PackageInfo, key: string): Promise<void> {
  const readAt = worktree.packagesReadAt;
  commitLists.set(key, { commits: commitLists.get(key)?.commits ?? null, readAt });
  try {
    const query = new URLSearchParams({ package: info.package, worktree: worktree.path });
    const answer = await fetch(`/api/packages/commits?${query}`);
    const commits = answer.ok ? ((await answer.json()) as UnreleasedCommit[]) : null;
    if (commitLists.get(key)?.readAt === readAt) {
      commitLists.set(key, { commits, readAt });
      render();
    }
  } catch {
    // Shown as absent, as from a hub that does not list them; the next read of the packages asks again.
  }
}

function unreleasedGroup(context: Context, info: PackageInfo): HTMLElement[] {
  const key = JSON.stringify([context.worktree.path, info.package]);
  const loaded = commitLists.get(key);
  if (loaded?.readAt !== context.worktree.packagesReadAt) {
    void loadCommits(context.worktree, info, key);
  }
  return loaded?.commits ? [commitsGroup(context, loaded.commits)] : [];
}

function commitsGroup(context: Context, commits: readonly UnreleasedCommit[]): HTMLElement {
  return group(
    "Since the last release",
    commits.length,
    commits.length === 0
      ? element("p", "faint", "No commit touched this package since its last release.")
      : table(
          [
            ["Commit", ""],
            ["Subject", ""],
            ["Committed", ""],
          ],
          commits.map((commit) =>
            element(
              "tr",
              undefined,
              rowHeader(element("code", undefined, commit.hash)),
              element("td", undefined, element("div", "cell-main", commit.subject)),
              element("td", "muted", describeAge(commit.date, context.now)),
            ),
          ),
        ),
  );
}

function documentationGroup(info: PackageInfo): HTMLElement {
  const missing = info.documentation?.missing ?? [];
  const stale = info.translations?.stale ?? [];
  const unsourced = info.translations?.unsourced ?? [];
  const rows = [
    ...missing.map((file) => [file, "Missing; hub check requires it", ""] as const),
    ...stale.map((file) => [file, "Behind its English", info.translations?.staleSources?.[file] ?? ""] as const),
    ...unsourced.map((file) => [file, "Records no English source, so its drift cannot be judged", ""] as const),
  ];
  const summary =
    info.documentation === undefined
      ? "This worktree's hub does not report missing documentation files."
      : info.documentation === null
        ? "No rule asks this package for documentation files."
        : "Every required file is present, and every translation follows its English.";
  return group(
    "Documentation",
    rows.length,
    rows.length === 0
      ? element("p", "faint", summary)
      : table(
          [
            ["File", ""],
            ["State", ""],
            ["Follows", ""],
          ],
          rows.map(([file, state, english]) =>
            element(
              "tr",
              undefined,
              rowHeader(element("code", undefined, file)),
              element("td", undefined, state),
              element("td", "muted", english),
            ),
          ),
        ),
  );
}

const RELEASE_STAGES: Record<NonNullable<ReleaseReadiness["report"]>["next"]["stage"], string> = {
  cut: "This version is released. The next release starts with a new version:",
  fix: "Not ready to publish. Fix each of these first:",
  tag: "Ready. To publish it:",
  unknown: "The next step cannot be told:",
};

function releaseCheckCell(check: ReleaseCheck): HTMLElement {
  switch (check.status) {
    case "ready":
      return element("span", "status-text success", icon("ic-circle-check"), "Ready");
    case "blocked":
      return element("span", "status-text danger", icon("ic-circle-alert"), "Blocked");
    default:
      return element("span", "status-text warning", icon("ic-triangle-alert"), "Unresolved");
  }
}

/** A step as text, with the command after its colon set as code, so it reads as something to copy. */
function stepItem(step: string): HTMLElement {
  const colon = step.indexOf(": ");
  const command = colon === -1 ? "" : step.slice(colon + 2);
  return /^(pnpm|git) /.test(command)
    ? element("li", undefined, step.slice(0, colon + 1), " ", element("code", undefined, command))
    : element("li", undefined, step);
}

/**
 * Whether the package could be published from this worktree, as its `hub release` last reported it,
 * with the button that asks again. Asking builds the package, so it runs only when asked.
 */
function releaseGroup(context: Context, name: string): HTMLElement {
  const worktree = context.worktree;
  const readiness = context.state.releases.find(
    (candidate) => candidate.worktree === worktree.path && candidate.package === name,
  );
  const running = context.state.runs.find(
    (run) =>
      run.worktree === worktree.path &&
      run.package === name &&
      run.command === RELEASE_COMMAND &&
      run.exitedAt === null,
  );
  const button = actionButton("Check release readiness", "ic-play", (target) => {
    void act("/api/runs", { command: RELEASE_COMMAND, package: name, worktree: worktree.path }, target);
  });
  const content: Node[] = [
    element(
      "p",
      "muted",
      "Checks what hub publish would: the version against npm, uncommitted changes, the tarball, translations, and size.json against a fresh build. It builds the package and leaves verify to the checks above.",
    ),
    element(
      "div",
      "row-actions",
      ...(running === undefined
        ? [button]
        : [
            element("span", "status-text muted", icon("ic-loader-circle", "spin"), "Checking"),
            link(at(context, { name: "run", id: running.id }), "text-button", "Output"),
          ]),
    ),
  ];
  if (readiness !== undefined) {
    content.push(
      element(
        "p",
        "faint",
        `Last checked ${describeAge(readiness.readAt, context.now)}. `,
        link(at(context, { name: "run", id: readiness.runId }), "text-button", "Output"),
      ),
    );
  }
  if (readiness?.error) {
    content.push(element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, readiness.error)));
  }
  const report = readiness?.report;
  if (report) {
    content.push(
      element("p", undefined, RELEASE_STAGES[report.next.stage]),
      element("ol", undefined, ...report.next.steps.map(stepItem)),
      table(
        [
          ["Check", ""],
          ["State", ""],
          ["Detail", ""],
        ],
        report.checks.map((check) =>
          element(
            "tr",
            undefined,
            rowHeader(element("code", undefined, check.name)),
            element("td", undefined, releaseCheckCell(check)),
            element("td", "muted", check.detail),
          ),
        ),
      ),
    );
    const sizes = Object.entries(report.sizes);
    if (sizes.length > 0) {
      content.push(
        element(
          "p",
          "muted",
          report.releasedTag === null
            ? "Size now. The package was never released, so there is nothing to compare with."
            : `Size now, against ${report.releasedTag}.`,
        ),
        table(
          [
            ["Entrypoint", ""],
            ["Gzipped", "number"],
            ["Since release", "number"],
            ["Minified", "number"],
            ["Since release", "number"],
          ],
          sizes.map(([subpath, { now, released }]) =>
            element(
              "tr",
              undefined,
              rowHeader(element("code", undefined, subpath)),
              element("td", "number", now === null ? "" : formatBytes(now.gzip)),
              element("td", "number", describeSizeChange(now?.gzip ?? null, released?.gzip ?? null)),
              element("td", "number", now === null ? "" : formatBytes(now.minified)),
              element("td", "number", describeSizeChange(now?.minified ?? null, released?.minified ?? null)),
            ),
          ),
        ),
      );
    }
  }
  return group("Release", null, ...content);
}

/** Whole size records the page asked for, by worktree, package, and bundle hash; a string says why one failed. */
const sizeRecords = new Map<string, SizeRecord | "loading" | string>();

function sizeKey(worktree: Worktree, info: PackageInfo): string {
  const hashes = Object.values(info.size?.entrypoints ?? {}).map(({ sha256 }) => sha256 ?? "");
  return JSON.stringify([worktree.path, info.package, hashes]);
}

async function loadSizeRecord(worktree: Worktree, info: PackageInfo, key: string): Promise<void> {
  sizeRecords.set(key, "loading");
  render();
  try {
    const query = new URLSearchParams({ package: info.package, worktree: worktree.path });
    const answer = await fetch(`/api/packages/size?${query}`);
    sizeRecords.set(key, answer.ok ? ((await answer.json()) as SizeRecord) : await answer.text());
  } catch {
    sizeRecords.set(key, "The app could not be reached.");
  }
  render();
}

function breakdownText(files: SourceBreakdown | undefined): string {
  if (files === undefined) {
    return "";
  }
  return Object.entries(files)
    .sort(([, a], [, b]) => b.bytes - a.bytes)
    .slice(0, 3)
    .map(([file, { bytes }]) => `${file} ${formatBytes(bytes)}`)
    .join(", ");
}

function sizeGroup(context: Context, info: PackageInfo): HTMLElement {
  const entrypoints = Object.entries(info.size!.entrypoints);
  const key = sizeKey(context.worktree, info);
  const record = sizeRecords.get(key);
  const content: Node[] = [
    element("p", "muted", `As the last release recorded it, measured with ${info.size!.bundler}.`),
    table(
      [
        ["Entrypoint", ""],
        ["Minified", "number"],
        ["Gzipped", "number"],
      ],
      entrypoints.map(([subpath, { gzip, minified }]) =>
        element(
          "tr",
          undefined,
          rowHeader(element("code", undefined, subpath)),
          element("td", "number", formatBytes(minified)),
          element("td", "number", formatBytes(gzip)),
        ),
      ),
    ),
  ];
  if (record === undefined) {
    const button = element("button", "text-button", icon("ic-list"), "Show each export and source file");
    button.type = "button";
    button.addEventListener("click", () => void loadSizeRecord(context.worktree, info, key));
    content.push(button);
  } else if (record === "loading") {
    content.push(element("p", "status-text", icon("ic-loader-circle", "spin"), "Reading the size record"));
  } else if (typeof record === "string") {
    content.push(element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, record)));
  } else {
    for (const [subpath, entry] of Object.entries(record.entrypoints)) {
      const exports = Object.entries(entry.exports ?? {}).sort(([, a], [, b]) => b.gzip - a.gzip);
      const files = Object.entries(entry.files ?? {}).sort(([, a], [, b]) => b.bytes - a.bytes);
      content.push(
        element("h3", "section-title", `Exports of ${subpath}, each imported alone`),
        exports.length === 0
          ? element("p", "faint", "The last release recorded no export costs.")
          : table(
              [
                ["Export", ""],
                ["Minified", "number"],
                ["Gzipped", "number"],
                ["Largest sources", ""],
              ],
              exports.map(([name, cost]) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, name)),
                  element("td", "number", formatBytes(cost.minified)),
                  element("td", "number", formatBytes(cost.gzip)),
                  element("td", "muted", breakdownText(cost.files)),
                ),
              ),
            ),
        element("h3", "section-title", `Sources of ${subpath}`),
        files.length === 0
          ? element("p", "faint", "The last release recorded no source breakdown.")
          : table(
              [
                ["Source", ""],
                ["Minified", "number"],
                ["Largest declarations", ""],
              ],
              files.map(([file, { bytes, declarations }]) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, file)),
                  element("td", "number", formatBytes(bytes)),
                  element(
                    "td",
                    "muted",
                    Object.entries(declarations ?? {})
                      .slice(0, 3)
                      .map(([declaration, size]) => `${declaration} ${formatBytes(size)}`)
                      .join(", "),
                  ),
                ),
              ),
            ),
      );
    }
  }
  return group("Size", entrypoints.length, ...content);
}

/** The package as every other worktree's hub reports it, so a branch's change to it reads at a glance. */
function otherWorktreesGroup(context: Context, name: string): HTMLElement {
  const others = sorted(context.state.worktrees).flatMap((worktree) => {
    const info =
      worktree.path === context.worktree.path
        ? undefined
        : worktree.packages?.find((candidate) => candidate.package === name);
    return info === undefined ? [] : [{ info, worktree }];
  });
  return group(
    "In other worktrees",
    others.length,
    others.length === 0
      ? element("p", "faint", "No other worktree's hub reports this package.")
      : table(
          [
            ["Worktree", ""],
            ["Version", ""],
            ["Since release", ""],
            ["Size, gzipped", "number"],
          ],
          others.map(({ info, worktree }) =>
            element(
              "tr",
              undefined,
              rowHeader(link(from(worktree, { name: "package", package: name }), "", nameOf(worktree))),
              element(
                "td",
                info.version === context.worktree.packages?.find((p) => p.package === name)?.version ? "muted" : "",
                info.version ?? "",
              ),
              element("td", undefined, releaseText(info, worktree.isMain)),
              element("td", "number", describeSize(info) ?? "Not measured"),
            ),
          ),
        ),
  );
}

/* Issues and pull requests */

function renderGitHub(context: Context): HTMLElement {
  const { github } = context.state;
  const read = github.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Reading now")
    : describeAge(github.readAt, context.now);
  return page(
    header(
      ["Issues & pull requests"],
      element("p", "lede", "Open on GitHub, matched to packages by their pkg: labels and titles. Read only."),
      facts([["Read", read]]),
    ),
    ...gitHubNotice(context),
    group("Pull requests", github.pullRequests.length, pullRows(context, github.pullRequests, true)),
    group("Issues", github.issues.length, issueRows(context, github.issues, true)),
  );
}

/* Servers */

function serversNotice(context: Context): HTMLElement[] {
  const { servers } = context.state;
  if (servers.unavailable !== null) {
    return [element("div", "notice", icon("ic-info"), element("div", undefined, servers.unavailable))];
  }
  if (servers.error !== null) {
    return [
      element(
        "div",
        "notice danger",
        icon("ic-circle-alert"),
        element(
          "div",
          undefined,
          element("strong", undefined, "Servers could not be listed. "),
          servers.error,
          servers.servers.length === 0 ? "" : " What shows is what was last listed.",
        ),
      ),
    ];
  }
  if (servers.readAt === null) {
    return [element("p", "empty status-text", icon("ic-loader-circle", "spin"), "Listing servers")];
  }
  return [];
}

/** What a server runs, as people know it: the package and script `hub` recorded, or the command found. */
function describeServer(server: Server): string {
  return server.package === null ? server.command : `${server.package} › ${server.script ?? "?"}`;
}

const NO_TOKEN =
  "Open the app from the address it printed, which carries its token, to start or stop servers and checks, or open the editor.";

/** Sends a request that starts or stops something, and says why when the app refuses it. */
async function act(url: string, body: unknown, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  try {
    const answer = await fetch(url, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", "x-codenhub-token": token ?? "" },
      method: "POST",
    });
    if (!answer.ok) {
      alert(await answer.text());
    }
  } catch {
    alert("The app could not be reached.");
  } finally {
    button.disabled = false;
  }
}

function actionButton(
  label: string,
  iconName: string,
  onClick: (button: HTMLButtonElement) => void,
): HTMLButtonElement {
  const button = element("button", "text-button", icon(iconName), label);
  button.type = "button";
  button.addEventListener("click", () => onClick(button));
  if (token === null) {
    button.disabled = true;
    button.title = NO_TOKEN;
  }
  return button;
}

function stopButton(server: Server, where: string): HTMLButtonElement {
  return actionButton("Stop", "ic-square", (button) => {
    const ports = server.ports.length === 0 ? "" : ` on ${server.ports.map((port) => `:${port}`).join(", ")}`;
    const question = `Stop ${describeServer(server)}${ports} in ${where}?\n\nThis ends process ${server.pid} and every process it started.`;
    if (confirm(question)) {
      void act("/api/servers/stop", { pid: server.pid }, button);
    }
  });
}

function startButton(worktree: Worktree, name: string, script: string): HTMLButtonElement {
  return actionButton("Start", "ic-play", (button) => {
    void act("/api/servers", { package: name, script, worktree: worktree.path }, button);
  });
}

/** A server as one row shows it: listed, started by the app, or both. */
interface ServerRow {
  server: Server | null;
  started: StartedServer | null;
}

/** Every listed server, with the app's start it came from, then the app's starts the list does not show. */
function serverRowsOf(state: AppState): ServerRow[] {
  const rows: ServerRow[] = state.servers.servers.map((server) => ({
    server,
    started: state.started.find((started) => isStartedAs(server, started)) ?? null,
  }));
  for (const started of state.started) {
    if (!rows.some((row) => row.started === started)) {
      rows.push({ server: null, started });
    }
  }
  return rows;
}

function stateCell({ server, started }: ServerRow): HTMLElement {
  if (server !== null && server.ports.length > 0) {
    return chips(...server.ports.map((port) => external(`http://localhost:${port}/`, "chip", `:${port}`)));
  }
  if (started !== null && started.exitedAt !== null) {
    return started.isStopped
      ? element("span", "muted", "Stopped")
      : started.exitCode === 0 || started.exitCode === null
        ? element("span", "muted", "Ended")
        : element("span", "status-text danger", icon("ic-circle-alert"), `Ended with code ${started.exitCode}`);
  }
  return element("span", "status-text muted", icon("ic-loader-circle", "spin"), "Starting");
}

function rowActions(context: Context, { server, started }: ServerRow, where: string): HTMLElement {
  return element(
    "span",
    "row-actions",
    ...(started === null ? [] : [link(at(context, { name: "output", id: started.id }), "text-button", "Output")]),
    ...(server === null ? [] : [stopButton(server, where)]),
  );
}

function serverRows(context: Context, rows: readonly ServerRow[], where: string): HTMLElement {
  return table(
    [
      ["Port", ""],
      ["Runs", ""],
      ["Started", ""],
      ["", ""],
    ],
    rows.map((row) => {
      const { server, started } = row;
      const runs = element(
        "div",
        "cell-main",
        server === null ? `${started!.package} › ${started!.script}` : describeServer(server),
      );
      if (server !== null) {
        runs.title = `${server.command}\nProcess ${server.pid}`;
      }
      const startedAt = server?.startedAt ?? started?.startedAt ?? null;
      return element(
        "tr",
        undefined,
        rowHeader(stateCell(row)),
        element("td", undefined, runs),
        element(
          "td",
          "muted",
          startedAt === null ? element("span", "faint", "Found running") : describeAge(startedAt, context.now),
        ),
        element("td", "actions", rowActions(context, row, where)),
      );
    }),
  );
}

function renderServers(context: Context): HTMLElement {
  const { servers } = context.state;
  const read = servers.isReading
    ? element("span", "status-text", icon("ic-loader-circle", "spin"), "Listing now")
    : describeAge(servers.readAt, context.now);
  const byPath = new Map(context.state.worktrees.map((worktree) => [worktree.path.toLowerCase(), worktree]));
  const rows = serverRowsOf(context.state);
  const groups = new Map<string, ServerRow[]>();
  for (const row of rows) {
    const path = row.server?.worktree ?? row.started?.worktree ?? null;
    const worktree = path === null ? undefined : byPath.get(path.toLowerCase());
    const name = worktree === undefined ? (path ?? "Worktree unknown") : nameOf(worktree);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return page(
    header(
      ["Servers"],
      element(
        "p",
        "lede",
        "Development servers running on this machine, from every worktree: the ones hub started, and Node processes found listening. Start one from its package's page.",
      ),
      facts([["Listed", read]]),
    ),
    ...serversNotice(context),
    ...(rows.length === 0 && servers.readAt !== null && servers.unavailable === null
      ? [element("p", "empty", "No development server is running.")]
      : []),
    ...[...groups].map(([name, list]) => group(name, list.length, serverRows(context, list, name))),
  );
}

/** A package's environments in the worktree seen from, each with whether it runs and how to start it. */
function environmentRows(context: Context, info: PackageInfo): HTMLElement {
  const where = nameOf(context.worktree);
  const rows = serverRowsOf(context.state);
  return table(
    [
      ["Environment", ""],
      ["State", ""],
      ["", ""],
    ],
    info.environments.map((script) => {
      const row = rows.find(
        ({ server, started }) =>
          (server !== null &&
            server.isRegistered &&
            server.worktree?.toLowerCase() === context.worktree.path.toLowerCase() &&
            server.package === info.package &&
            server.script === script) ||
          (started !== null &&
            started.worktree === context.worktree.path &&
            started.package === info.package &&
            started.script === script),
      );
      const isRunning = row !== undefined && (row.server !== null || row.started?.exitedAt === null);
      return element(
        "tr",
        undefined,
        rowHeader(element("div", "cell-main", script)),
        element("td", undefined, row === undefined ? element("span", "faint", "Not running") : stateCell(row)),
        element(
          "td",
          "actions",
          element(
            "span",
            "row-actions",
            ...(row === undefined ? [] : [rowActions(context, row, where)]),
            ...(isRunning ? [] : [startButton(context.worktree, info.package, script)]),
          ),
        ),
      );
    }),
  );
}

/* Output */

/** The output being followed, kept across renders so live state does not restart the stream. */
let following: { id: string; source: EventSource; output: HTMLPreElement } | null = null;

function stopFollowing(): void {
  following?.source.close();
  following = null;
}

function follow(id: string, kind: "servers" | "runs" = "servers"): HTMLPreElement {
  if (following?.id === `${kind}/${id}`) {
    return following.output;
  }
  stopFollowing();
  const output = element("pre", "output");
  output.tabIndex = 0;
  const lines: string[] = [];
  const source = new EventSource(`/api/${kind}/output?${new URLSearchParams({ id })}`);
  source.addEventListener("lines", (event) => {
    const isAtEnd = output.scrollHeight - output.scrollTop - output.clientHeight < 8;
    lines.push(...(JSON.parse((event as MessageEvent<string>).data) as string[]));
    lines.splice(0, Math.max(0, lines.length - 5_000));
    output.textContent = lines.join("\n");
    if (isAtEnd) {
      output.scrollTop = output.scrollHeight;
    }
  });
  source.addEventListener("error", () => {
    if (source.readyState === EventSource.CLOSED && lines.length === 0) {
      output.textContent = "The app keeps no output by this ID; it keeps only what it started since it last started.";
    }
  });
  following = { id: `${kind}/${id}`, output, source };
  return output;
}

function renderOutput(context: Context, id: string): HTMLElement {
  const started = context.state.started.find((candidate) => candidate.id === id);
  const crumb = link(at(context, { name: "servers" }), "crumb", icon("ic-arrow-left"), "Servers");
  if (started === undefined) {
    stopFollowing();
    const missing = header(
      ["Output not found"],
      element(
        "p",
        "lede",
        "The app keeps the output of what it started since it last started, and only the last start of each environment.",
      ),
    );
    missing.prepend(crumb);
    return page(missing);
  }
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === started.worktree);
  const row = serverRowsOf(context.state).find((candidate) => candidate.started === started)!;
  const title = header(
    [packageName(started.package), element("span", "page-tag", started.script)],
    facts([
      ["Worktree", worktree === undefined ? started.worktree : nameOf(worktree)],
      ["Started", describeAge(started.startedAt, context.now)],
      ["State", stateCell(row)],
    ]),
    rowActions(context, { ...row, started: null }, worktree === undefined ? started.worktree : nameOf(worktree)),
  );
  title.prepend(crumb);
  return page(title, follow(id));
}

/* Checks */

function describeRun(run: Run): string {
  return `hub ${run.command} ${run.package === null ? "(all packages)" : shortName(run.package)}`;
}

function runStateCell(run: Run): HTMLElement {
  if (run.exitedAt === null) {
    const done = run.steps.filter(({ status }) => status !== "running").length;
    const progress = run.steps.length === 0 ? "" : `, ${done} of ${run.steps.length} done`;
    return element("span", "status-text muted", icon("ic-loader-circle", "spin"), `Running${progress}`);
  }
  if (run.isStopped) {
    return element("span", "muted", "Stopped");
  }
  return run.exitCode === 0
    ? element("span", "status-text success", icon("ic-circle-check"), "Passed")
    : element(
        "span",
        "status-text danger",
        icon("ic-circle-alert"),
        run.exitCode === null ? "Failed" : `Failed with code ${run.exitCode}`,
      );
}

function stepStatusCell(step: RunStep): HTMLElement {
  switch (step.status) {
    case "running":
      return element("span", "status-text muted", icon("ic-loader-circle", "spin"), "Running");
    case "passed":
      return element("span", "status-text success", icon("ic-circle-check"), "Passed");
    case "skipped":
      return element("span", "muted", "Skipped");
    case "warned":
      return element("span", "status-text warning", icon("ic-triangle-alert"), "Warned");
    default:
      return element(
        "span",
        "status-text danger",
        icon("ic-circle-alert"),
        step.status === "timed-out" ? "Timed out" : "Failed",
      );
  }
}

function openButton(worktree: Worktree): HTMLButtonElement {
  return actionButton("Open in editor", "ic-folder-open", (button) => {
    void act("/api/open", { worktree: worktree.path }, button);
  });
}

function runButton(worktree: Worktree, command: string, name: string | null): HTMLButtonElement {
  return actionButton(command, "ic-play", (button) => {
    void act("/api/runs", { command, package: name, worktree: worktree.path }, button);
  });
}

function stopRunButton(run: Run): HTMLButtonElement {
  return actionButton("Stop", "ic-square", (button) => {
    if (confirm(`Stop ${describeRun(run)}?\n\nThis ends the run and every process it started.`)) {
      void act("/api/runs/stop", { id: run.id }, button);
    }
  });
}

function runRows(context: Context, runs: readonly Run[]): HTMLElement {
  const byPath = new Map(context.state.worktrees.map((worktree) => [worktree.path, worktree]));
  return table(
    [
      ["State", ""],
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
        element("td", "muted", worktree === undefined ? run.worktree : nameOf(worktree)),
        element("td", "muted", describeAge(run.startedAt, context.now)),
        element(
          "td",
          "actions",
          element(
            "span",
            "row-actions",
            link(at(context, { name: "run", id: run.id }), "text-button", "Output"),
            ...(run.exitedAt === null ? [stopRunButton(run)] : []),
          ),
        ),
      );
    }),
  );
}

/** The checks that can run for a package, or the whole worktree, and the runs of them so far. */
function checksGroup(context: Context, name: string | null): HTMLElement {
  const runs = context.state.runs
    .filter((run) => run.worktree === context.worktree.path && run.package === name)
    .toReversed();
  return group(
    "Checks",
    null,
    element("div", "row-actions", ...RUN_COMMANDS.map((command) => runButton(context.worktree, command, name))),
    ...(runs.length === 0 ? [] : [runRows(context, runs)]),
  );
}

function renderRuns(context: Context): HTMLElement {
  const runs = context.state.runs.toReversed();
  return page(
    header(
      ["Checks"],
      element(
        "p",
        "lede",
        `Run a check on every package of ${nameOf(context.worktree)}, through its own hub, or on one package from its page. One check runs at a time in each worktree. The app keeps the last runs until it stops.`,
      ),
    ),
    group(
      `Run in ${nameOf(context.worktree)}`,
      null,
      element("div", "row-actions", ...RUN_COMMANDS.map((command) => runButton(context.worktree, command, null))),
    ),
    runs.length === 0
      ? element("p", "empty", "No check has run since the app started.")
      : group("Runs", runs.length, runRows(context, runs)),
  );
}

function renderRun(context: Context, id: string): HTMLElement {
  const run = context.state.runs.find((candidate) => candidate.id === id);
  const crumb = link(at(context, { name: "runs" }), "crumb", icon("ic-arrow-left"), "Checks");
  if (run === undefined) {
    stopFollowing();
    const missing = header(
      ["Run not found"],
      element("p", "lede", "The app keeps its last runs since it last started."),
    );
    missing.prepend(crumb);
    return page(missing);
  }
  const worktree = context.state.worktrees.find(({ path: candidate }) => candidate === run.worktree);
  const title = header(
    [describeRun(run)],
    facts([
      ["Worktree", worktree === undefined ? run.worktree : nameOf(worktree)],
      ["Started", describeAge(run.startedAt, context.now)],
      ["State", runStateCell(run)],
    ]),
    ...(run.exitedAt === null ? [element("span", "row-actions", stopRunButton(run))] : []),
  );
  title.prepend(crumb);
  const steps =
    run.hasSteps === false
      ? [
          element(
            "p",
            "empty",
            "This worktree's hub predates --events, so the run shows its output without each package's progress.",
          ),
        ]
      : run.steps.length === 0
        ? []
        : [
            group(
              "Packages",
              run.steps.length,
              table(
                [
                  ["State", ""],
                  ["Package", ""],
                  ["Script", ""],
                  ["Took", ""],
                ],
                run.steps.map((step) =>
                  element(
                    "tr",
                    undefined,
                    rowHeader(stepStatusCell(step)),
                    element("td", undefined, packageLink(context, step.package)),
                    element("td", "muted", step.script),
                    element("td", "muted", step.durationMs === null ? "" : describeDuration(step.durationMs)),
                  ),
                ),
              ),
            ),
          ];
  return page(title, ...steps, group("Output", null, follow(id, "runs")));
}

function renderMissing(state: AppState, route: Route): HTMLElement {
  const main = state.worktrees.find(({ isMain }) => isMain);
  return page(
    header(
      ["Worktree not found"],
      element(
        "p",
        "lede",
        "It was removed, or its folder moved. ",
        ...(main === undefined ? [] : [link(from(main, route.view), "", "See the main checkout")]),
      ),
    ),
  );
}

/* Rendering */

const TITLES = {
  github: "Issues & PRs",
  overview: "Overview",
  package: "Package",
  packages: "Packages",
  runs: "Checks",
  servers: "Servers",
} as const;

let shownView = "";

function render(): void {
  if (latest === undefined) {
    return;
  }
  const route = parseRoute(location.hash);
  const worktree =
    route.worktree === null
      ? latest.worktrees.find(({ isMain }) => isMain)
      : latest.worktrees.find(({ path: candidate }) => candidate === route.worktree);
  let context: Context | null = null;
  if (worktree !== undefined) {
    const names = knownPackageNames(worktree, latest.worktrees);
    context = { names, now: new Date(), route, state: latest, work: workByPackage(latest, names), worktree };
  }
  renderSidebar(context, route);
  const view =
    context === null
      ? renderMissing(latest, route)
      : route.view.name === "overview"
        ? renderOverview(context)
        : route.view.name === "packages"
          ? renderPackages(context)
          : route.view.name === "package"
            ? renderPackage(context, route.view.package)
            : route.view.name === "servers"
              ? renderServers(context)
              : route.view.name === "output"
                ? renderOutput(context, route.view.id)
                : route.view.name === "runs"
                  ? renderRuns(context)
                  : route.view.name === "run"
                    ? renderRun(context, route.view.id)
                    : renderGitHub(context);
  if (route.view.name !== "output" && route.view.name !== "run") {
    stopFollowing();
  }

  // Live updates replace the view in place; keep the scroll position and the focused link, so the page holds still.
  const key = location.hash;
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
    const subject =
      route.view.name === "package"
        ? route.view.package
        : route.view.name === "output"
          ? "Output"
          : route.view.name === "run"
            ? "Check"
            : TITLES[route.view.name];
    const where = worktree === undefined || worktree.isMain ? "" : `, ${nameOf(worktree)}`;
    document.title = `${subject}${where}, CodenHub dev`;
  }
  shownView = key;
}

function setConnection(state: "live" | "lost" | "connecting", text: string): void {
  connection.dataset.state = state;
  connection.textContent = text;
}

window.addEventListener("hashchange", () => {
  render();
  if (!worktreeMenu.matches(":popover-open")) {
    main.focus({ preventScroll: true });
  }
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
