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

const connection = document.querySelector<HTMLElement>("#connection")!;
const attention = document.querySelector<HTMLElement>("#attention")!;
const worktrees = document.querySelector<HTMLElement>("#worktrees")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh")!;

/** Worktrees whose package table the maintainer opened, kept open across updates. */
const opened = new Set<string>();
let latest: AppState | undefined;

/** Builds an element with text. Never parses HTML: branch names and messages come from the repository. */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function facts(entries: [string, string][]): HTMLDListElement {
  const list = element("dl", "facts");
  for (const [term, value] of entries) {
    const row = element("div");
    row.append(element("dt", undefined, term), element("dd", undefined, value));
    list.append(row);
  }
  return list;
}

function renderAttentionItem(item: AttentionItem): HTMLElement {
  const box = element("div", `alert ${item.severity === "error" ? "destructive" : "warning"}`);
  box.setAttribute("role", "group");
  const label = item.severity === "error" ? "Error" : "Warning";
  const title = element("p");
  title.append(element("strong", undefined, `${label}: `), item.title);
  box.append(title, element("p", undefined, item.detail), element("p", "muted mono", item.worktree));
  return box;
}

function renderAttention(items: AttentionItem[]): void {
  attention.replaceChildren(
    ...(items.length === 0 ? [element("p", "muted", "Nothing needs attention.")] : items.map(renderAttentionItem)),
  );
}

function renderPackages(packages: PackageInfo[]): HTMLElement {
  const wrap = element("div", "table-wrap");
  const table = element("table", "data-table");
  const head = element("tr");
  for (const name of ["Package", "Version", "Status", "Release", "Translations", "Size", "Problems"]) {
    const cell = element("th", undefined, name);
    cell.scope = "col";
    head.append(cell);
  }
  table.append(element("thead"));
  table.tHead!.append(head);
  const body = element("tbody");
  for (const info of packages) {
    const row = element("tr");
    const name = element("th", "mono", info.package);
    name.scope = "row";
    row.append(
      name,
      element("td", undefined, info.version ?? "none"),
      element("td", undefined, info.status ?? "none"),
      element("td", undefined, describeRelease(info)),
      element("td", undefined, describeTranslations(info)),
      element("td", undefined, describeSize(info)),
      element("td", undefined, info.errors.length === 0 ? "none" : info.errors.join("; ")),
    );
    body.append(row);
  }
  table.append(body);
  wrap.append(table);
  return wrap;
}

function renderWorktree(worktree: Worktree, now: Date): HTMLElement {
  const card = element("article", "card stack");
  const header = element("div", "cluster worktree-header");
  const title = element("h3", "text-title-sm", worktree.branch ?? `detached at ${worktree.head.slice(0, 8)}`);
  const badges = element("div", "cluster");
  if (worktree.isMain) {
    badges.append(element("span", "badge info", "main checkout"));
  }
  if (worktree.isReading) {
    badges.append(element("span", "badge", "reading packages…"));
  }
  if (worktree.packagesError !== null) {
    badges.append(element("span", "badge destructive", "packages unreadable"));
  }
  header.append(title, badges);

  const packageCount = worktree.packages === null ? "unknown" : String(worktree.packages.length);
  card.append(
    header,
    element("p", "muted mono", worktree.path),
    facts([
      ["Against main", describeDivergence(worktree)],
      ["Working tree", describeChanges(worktree.changes)],
      ["Packages", packageCount],
      ["Packages read", describeAge(worktree.packagesReadAt, now)],
    ]),
  );
  if (worktree.packagesError !== null) {
    card.append(element("p", undefined, worktree.packagesError));
  }
  if (worktree.packages !== null && worktree.packages.length > 0) {
    const details = element("details");
    details.open = opened.has(worktree.path);
    details.addEventListener("toggle", () => {
      if (details.open) {
        opened.add(worktree.path);
      } else {
        opened.delete(worktree.path);
      }
    });
    const summary = element("summary", undefined, "Package details");
    summary.dataset.worktree = worktree.path;
    details.append(summary, renderPackages(worktree.packages));
    card.append(details);
  }
  return card;
}

function render(): void {
  if (latest === undefined) {
    return;
  }
  const now = new Date();
  // Updates replace the cards, so the summary a keyboard user is on gets its focus back.
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.worktree : undefined;
  renderAttention(latest.attention);
  worktrees.replaceChildren(...latest.worktrees.map((worktree) => renderWorktree(worktree, now)));
  if (focused !== undefined) {
    [...worktrees.querySelectorAll<HTMLElement>("summary")].find((node) => node.dataset.worktree === focused)?.focus();
  }
}

const events = new EventSource("/api/events");
events.addEventListener("state", (event) => {
  latest = JSON.parse((event as MessageEvent<string>).data) as AppState;
  connection.textContent = "Live";
  render();
});
events.addEventListener("error", () => {
  connection.textContent = "Lost the connection to the app; retrying…";
});

refresh.addEventListener("click", async () => {
  refresh.disabled = true;
  try {
    const answer = await fetch("/api/refresh", { method: "POST" });
    if (!answer.ok) {
      connection.textContent = `Could not read again: ${await answer.text()}`;
    }
  } catch {
    connection.textContent = "Could not reach the app to read again.";
  } finally {
    refresh.disabled = false;
  }
});

// Ages such as "2 min ago" move on without new state.
setInterval(render, 30_000);
