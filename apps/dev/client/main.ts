import "./style.css";
import { createTheme } from "@codenhub/theme";

import { themeOptions } from "../shared/theme-options.ts";
import type {
  AppState,
  AttentionItem,
  Issue,
  PackageInfo,
  PullRequest,
  ReleaseCheck,
  Run,
  RunStep,
  Server,
  UnreleasedCommit,
  Worktree,
} from "../shared/types.ts";
import { RELEASE_COMMAND, RUN_COMMANDS } from "../shared/types.ts";
import { createApi, readToken, type ActResult } from "./api.ts";
import {
  describeActionBlock,
  describeAge,
  describeChanges,
  describeDivergence,
  describeDocumentation,
  describeDuration,
  describeGitHubNotice,
  describeOverviewTiles,
  describePackagesNotice,
  describePackageStatus,
  describeRefresh,
  describeRegistry,
  describeRegistryStatus,
  describeReleaseCheck,
  describeReleaseStage,
  describeReleaseStatus,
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
  describeStepStatus,
  describeStopRun,
  describeStopServer,
  describeTitle,
  describeTranslations,
  describeVersionAgainst,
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
  flaggedWorktrees,
  hasNoServers,
  inProgress,
  isRunning,
  isWebAddress,
  otherReports,
  overviewCounts,
  type PackageSection,
  packageSections,
  packagesOfIssue,
  packagesChangedBy,
  type PackageWork,
  pullRequestOf,
  releaseOf,
  runningReleaseOf,
  runsFor,
  type Selection,
  selectWorktree,
  serverGroups,
  type ServerRow,
  serverRowsOf,
  sortWorktrees,
} from "./model.ts";
import { createCommitLists, createSizeRecords } from "./records.ts";
import { parseRoute, type Route, routeHref, type View } from "./route.ts";
import { connectThroughPort } from "./shared-connection.ts";
import { connect, type Connection, type ConnectionStatus } from "./streams.ts";
import { transport } from "./transport.ts";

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
  worktreeName.textContent = describeWorktree(worktree);
  worktreeButton.title = worktree.path;
  worktreeIcon.className = worktree.isMain ? "ic-house" : "ic-git-branch";

  for (const [id, { count, title, tone }] of Object.entries(describeSidebar(state, worktree))) {
    const node = document.querySelector<HTMLElement>(`#count-${id}`)!;
    node.hidden = count === 0;
    node.textContent = String(count);
    node.title = title;
    node.className = `count ${tone ?? ""}`.trim();
  }

  renderMenu(context);
}

function renderMenu(context: Context): void {
  const flagged = flaggedWorktrees(context.state.attention);
  const items = sortWorktrees(context.state.worktrees).map((worktree) => {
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
        element("span", "menu-name", describeWorktree(worktree)),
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
  const tiles = describeOverviewTiles(overviewCounts(context, context.state));
  return element(
    "div",
    "tiles",
    ...tiles.map(({ detail, label, tone, value, view }) =>
      tile(at(context, { name: view }), label, value, detail, tone ?? ""),
    ),
  );
}

function renderInProgress(context: Context): HTMLElement {
  const versions = new Map(context.worktree.packages?.map((info) => [info.package, info.version]) ?? []);
  const rows = inProgress(context.work).map(([name, { branches, pullRequests, issues }]) =>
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
      ["Overview", element("span", "page-tag", worktree.isMain ? "Main checkout" : describeWorktree(worktree))],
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
  const status = describePackageStatus(info);
  if (status.kind === "danger") {
    const problem = statusNode(status);
    problem.title = info.errors.join("\n");
    return element("td", undefined, problem);
  }
  return element("td", "muted", status.text);
}

function releaseText(info: PackageInfo, isMain: boolean): HTMLElement {
  return statusNode(describeReleaseStatus(info, isMain));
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
      ["Packages", element("span", "page-tag", worktree.isMain ? "Main checkout" : describeWorktree(worktree))],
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
        ["Seen from", context.worktree.isMain ? "Main checkout" : describeWorktree(context.worktree)],
      ]),
    );
  }
  const section = (part: PackageSection): HTMLElement[] => {
    switch (part) {
      case "packages notice":
        return packageNotices(context);
      case "branches":
        return [group("Branches changing it", work.branches.length, branchRows(context, work.branches))];
      case "pull requests":
        return [group("Pull requests", work.pullRequests.length, pullRows(context, work.pullRequests, false))];
      case "issues":
        return [group("Issues", work.issues.length, issueRows(context, work.issues, false))];
    }
    // packageSections names the rest only for a package the worktree's hub reports.
    const reported = info!;
    switch (part) {
      case "errors":
        return [
          element(
            "div",
            "notice danger",
            icon("ic-circle-alert"),
            element("div", undefined, reported.errors.join(" ")),
          ),
        ];
      case "environments":
        return [group("Environments", reported.environments.length, environmentRows(context, reported))];
      case "checks":
        return [checksGroup(context, reported.package)];
      case "release":
        return [releaseGroup(context, reported.package)];
      case "commits":
        return unreleasedGroup(context, reported);
      case "documentation":
        return [documentationGroup(reported)];
      case "size":
        return [sizeGroup(context, reported)];
      case "other worktrees":
        return [otherWorktreesGroup(context, reported.package)];
    }
  };
  return page(title, ...packageSections(info).flatMap(section));
}

/* Package facts */

function registryCell(context: Context, info: PackageInfo): HTMLTableCellElement {
  const status = describeRegistryStatus(info, context.state.registry.versions);
  return status === null
    ? element("td", "faint", "")
    : element("td", status.kind === "plain" ? "" : status.kind, status.text);
}

function unreleasedGroup(context: Context, info: PackageInfo): HTMLElement[] {
  const commits = commitLists.get(context.worktree, info);
  return commits ? [commitsGroup(context, commits)] : [];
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
  const { rows, summary } = describeDocumentation(info);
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
          rows.map(({ file, follows, state }) =>
            element(
              "tr",
              undefined,
              rowHeader(element("code", undefined, file)),
              element("td", undefined, state),
              element("td", "muted", follows),
            ),
          ),
        ),
  );
}

function releaseCheckCell(check: ReleaseCheck): HTMLElement {
  return statusNode(describeReleaseCheck(check));
}

/** A step as text, with its command set as code, so it reads as something to copy. */
function stepItem(step: string): HTMLElement {
  const { command, text } = describeReleaseStep(step);
  return command === null
    ? element("li", undefined, text)
    : element("li", undefined, text, " ", element("code", undefined, command));
}

/**
 * Whether the package could be published from this worktree, as its `hub release` last reported it,
 * with the button that asks again. Asking builds the package, so it runs only when asked.
 */
function releaseGroup(context: Context, name: string): HTMLElement {
  const worktree = context.worktree;
  const readiness = releaseOf(context.state.releases, worktree.path, name);
  const running = runningReleaseOf(context.state.runs, worktree.path, name);
  const button = actionButton("Check release readiness", "ic-play", (target) => {
    void act(() => api.startRun({ command: RELEASE_COMMAND, packages: [name], worktree: worktree.path }), target);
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
      element("p", undefined, describeReleaseStage(report.next.stage)),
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

function sizeGroup(context: Context, info: PackageInfo): HTMLElement {
  const entrypoints = Object.entries(info.size!.entrypoints);
  const record = sizeRecords.get(context.worktree, info);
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
    button.addEventListener("click", () => void sizeRecords.load(context.worktree, info));
    content.push(button);
  } else if (record === "loading") {
    content.push(element("p", "status-text", icon("ic-loader-circle", "spin"), "Reading the size record"));
  } else if (typeof record === "string") {
    content.push(element("div", "notice danger", icon("ic-circle-alert"), element("div", undefined, record)));
  } else {
    for (const { exports, sources, subpath } of describeSizeRecord(record)) {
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
              exports.map(({ gzip, minified, name, sources: largest }) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, name)),
                  element("td", "number", formatBytes(minified)),
                  element("td", "number", formatBytes(gzip)),
                  element("td", "muted", largest),
                ),
              ),
            ),
        element("h3", "section-title", `Sources of ${subpath}`),
        sources.length === 0
          ? element("p", "faint", "The last release recorded no source breakdown.")
          : table(
              [
                ["Source", ""],
                ["Minified", "number"],
                ["Largest declarations", ""],
              ],
              sources.map(({ bytes, declarations, file }) =>
                element(
                  "tr",
                  undefined,
                  rowHeader(element("code", undefined, file)),
                  element("td", "number", formatBytes(bytes)),
                  element("td", "muted", declarations),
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
  const others = otherReports(context.state.worktrees, context.worktree.path, name);
  const seen = context.worktree.packages?.find((info) => info.package === name)?.version;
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
              rowHeader(link(from(worktree, { name: "package", package: name }), "", describeWorktree(worktree))),
              versionCell(describeVersionAgainst(info.version, seen)),
              element("td", undefined, releaseText(info, worktree.isMain)),
              element("td", "number", describeSize(info) ?? "Not measured"),
            ),
          ),
        ),
  );
}

function versionCell({ kind, text }: Status): HTMLTableCellElement {
  return element("td", kind === "plain" ? "" : kind, text);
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
  return noticeNode(describeServersNotice(context.state.servers), "ic-info");
}

/** Sends a request that starts or stops something, and says why when the app refuses it. */
async function act(request: () => Promise<ActResult>, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  const result = await request();
  if (!result.ok) {
    alert(result.refusal);
  }
  button.disabled = false;
}

function actionButton(
  label: string,
  iconName: string,
  onClick: (button: HTMLButtonElement) => void,
): HTMLButtonElement {
  const button = element("button", "text-button", icon(iconName), label);
  button.type = "button";
  button.addEventListener("click", () => onClick(button));
  const blocked = describeActionBlock(token);
  if (blocked !== null) {
    button.disabled = true;
    button.title = blocked;
  }
  return button;
}

function stopButton(server: Server, where: string): HTMLButtonElement {
  return actionButton("Stop", "ic-square", (button) => {
    if (confirm(describeStopServer(server, where))) {
      void act(() => api.stopServer({ pid: server.pid }), button);
    }
  });
}

function startButton(worktree: Worktree, name: string, script: string): HTMLButtonElement {
  return actionButton("Start", "ic-play", (button) => {
    void act(() => api.startServer({ package: name, script, worktree: worktree.path }), button);
  });
}

function stateCell(row: ServerRow): HTMLElement {
  const status = describeServerState(row);
  return status.kind === "live"
    ? chips(...row.server!.ports.map((port) => external(`http://localhost:${port}/`, "chip", `:${port}`)))
    : statusNode(status);
}

function rowActions(context: Context, row: ServerRow, where: string): HTMLElement {
  const { started } = row;
  return element(
    "span",
    "row-actions",
    ...(started === null ? [] : [link(at(context, { name: "output", id: started.id }), "text-button", "Output")]),
    ...stopAction(row, where),
  );
}

function stopAction(row: ServerRow, where: string): HTMLElement[] {
  return row.server === null || !canStopRow(row) ? [] : [stopButton(row.server, where)];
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
      const runs = element("div", "cell-main", describeServerRow(row));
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
  const rows = serverRowsOf(context.state);
  const groups = serverGroups(rows, context.state.worktrees);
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
    ...(hasNoServers(context.state) ? [element("p", "empty", NO_SERVERS)] : []),
    ...groups.map(([name, list]) => group(name, list.length, serverRows(context, list, name))),
  );
}

/** A package's environments in the worktree seen from, each with whether it runs and how to start it. */
function environmentRows(context: Context, info: PackageInfo): HTMLElement {
  const where = describeWorktree(context.worktree);
  const rows = serverRowsOf(context.state);
  return table(
    [
      ["Environment", ""],
      ["State", ""],
      ["", ""],
    ],
    info.environments.map((script) => {
      const row = environmentRow(rows, { package: info.package, script, worktree: context.worktree.path });
      const isOn = row !== undefined && isRunning(row);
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
            ...(isOn ? [] : [startButton(context.worktree, info.package, script)]),
          ),
        ),
      );
    }),
  );
}

/* Output */

/** The output being followed, kept across renders so live state does not restart the stream. */
let following: { id: string; stop: () => void; output: HTMLPreElement } | null = null;

function stopFollowing(): void {
  following?.stop();
  following = null;
}

function follow(id: string, kind: "servers" | "runs" = "servers"): HTMLPreElement {
  if (following?.id === `${kind}/${id}`) {
    return following.output;
  }
  stopFollowing();
  const output = element("pre", "output");
  output.tabIndex = 0;
  const stop = appStream.follow(
    { id, kind },
    {
      onLines: ({ lines }) => {
        const isAtEnd = output.scrollHeight - output.scrollTop - output.clientHeight < 8;
        output.textContent = lines.join("\n");
        if (isAtEnd) {
          output.scrollTop = output.scrollHeight;
        }
      },
      onMissing: () => {
        output.textContent = "The app keeps no output by this ID; it keeps only what it started since it last started.";
      },
    },
  );
  following = { id: `${kind}/${id}`, output, stop };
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
      ["Worktree", worktree === undefined ? started.worktree : describeWorktree(worktree)],
      ["Started", describeAge(started.startedAt, context.now)],
      ["State", stateCell(row)],
    ]),
    // The Output page leaves out the link to itself.
    element(
      "span",
      "row-actions",
      ...stopAction(row, worktree === undefined ? started.worktree : describeWorktree(worktree)),
    ),
  );
  title.prepend(crumb);
  return page(title, follow(id));
}

/* Checks */

function runStateCell(run: Run): HTMLElement {
  return statusNode(describeRunState(run));
}

function stepStatusCell(step: RunStep): HTMLElement {
  return statusNode(describeStepStatus(step));
}

function openButton(worktree: Worktree): HTMLButtonElement {
  return actionButton("Open in editor", "ic-folder-open", (button) => {
    void act(() => api.open({ worktree: worktree.path }), button);
  });
}

function runButton(worktree: Worktree, command: string, name: string | null): HTMLButtonElement {
  return actionButton(command, "ic-play", (button) => {
    void act(() => api.startRun({ command, packages: name === null ? [] : [name], worktree: worktree.path }), button);
  });
}

function stopRunButton(run: Run): HTMLButtonElement {
  return actionButton("Stop", "ic-square", (button) => {
    if (confirm(describeStopRun(run))) {
      void act(() => api.stopRun({ id: run.id }), button);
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
        element("td", "muted", worktree === undefined ? run.worktree : describeWorktree(worktree)),
        element("td", "muted", describeAge(run.startedAt, context.now)),
        element(
          "td",
          "actions",
          element(
            "span",
            "row-actions",
            link(at(context, { name: "run", id: run.id }), "text-button", "Output"),
            ...(canStopRun(run) ? [stopRunButton(run)] : []),
          ),
        ),
      );
    }),
  );
}

/** The checks that can run for a package, or the whole worktree, and the runs of them so far. */
function checksGroup(context: Context, name: string | null): HTMLElement {
  const runs = runsFor(context.state.runs, context.worktree.path, name);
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
        `Run a check on every package of ${describeWorktree(context.worktree)}, through its own hub, or on one package from its page. One check runs at a time in each worktree. The app keeps the last runs until it stops.`,
      ),
    ),
    group(
      `Run in ${describeWorktree(context.worktree)}`,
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
      ["Worktree", worktree === undefined ? run.worktree : describeWorktree(worktree)],
      ["Started", describeAge(run.startedAt, context.now)],
      ["State", runStateCell(run)],
    ]),
    ...(canStopRun(run) ? [element("span", "row-actions", stopRunButton(run))] : []),
  );
  title.prepend(crumb);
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

let shownView = "";

function render(): void {
  if (latest === undefined) {
    return;
  }
  const route = parseRoute(location.hash);
  const selection = selectWorktree(latest, route.worktree);
  const context: Context | null =
    selection === undefined ? null : { ...selection, now: new Date(), route, state: latest };
  const worktree = selection?.worktree;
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
    document.title = describeTitle(route.view, worktree);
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
      setConnection("live", "Live");
    } else {
      setConnection("lost", "Reconnecting");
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

refresh.addEventListener("click", async () => {
  refresh.disabled = true;
  const failure = describeRefresh(await api.refresh());
  if (failure !== null) {
    setConnection("lost", failure);
  }
  refresh.disabled = false;
});

// Ages such as "2 min ago" move on without new state.
setInterval(render, 30_000);
