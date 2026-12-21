import { resolveNavLinks } from "@codenhub/site/nav";
import { packageDocsUrl } from "@codenhub/site/package-links";
import { nextTheme, resolveInitialTheme, themeToggleAria, THEME_STORAGE_KEY } from "@codenhub/site/theme";
import type { Report } from "frisket/browser";

import "virtual:icons.css";
import "./style.css";

import type { KeptSelector } from "./kept.ts";
import { PRESETS, type Preset } from "./presets.ts";
import { decodeState, encodeState, fileNameProblem, MAX_FILES, StateError } from "./state.ts";
import type { PlaygroundFile, PlaygroundState } from "./trim.ts";
import type { ExplainedResult, TrimRequest, TrimResponse } from "./worker.ts";

const TYPING_DELAY_MS = 250;
// How long a build may run before the page gives up on it and starts a fresh worker.
const BUILD_TIMEOUT_MS = 10_000;
// A build that ends sooner shows no "Trimming…", so a quick one does not flash it.
const BUSY_DELAY_MS = 300;

const bytes = new Intl.NumberFormat("en", { style: "unit", unit: "byte", unitDisplay: "long" });
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });

function required<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);

  if (!found) {
    throw new Error(`The page has no #${id}.`);
  }
  return found as T;
}

const ui = {
  presetList: required<HTMLDivElement>("preset-list"),
  presetSummary: required<HTMLParagraphElement>("preset-summary"),
  css: required<HTMLTextAreaElement>("css-input"),
  tabs: required<HTMLDivElement>("file-tabs"),
  panel: required<HTMLDivElement>("file-panel"),
  addFile: required<HTMLButtonElement>("add-file"),
  removeFile: required<HTMLButtonElement>("remove-file"),
  fileName: required<HTMLInputElement>("file-name"),
  fileNameError: required<HTMLSpanElement>("file-name-error"),
  fileText: required<HTMLTextAreaElement>("file-text"),
  dropUnreferenced: required<HTMLInputElement>("drop-unreferenced"),
  minify: required<HTMLInputElement>("minify"),
  keep: required<HTMLTextAreaElement>("keep-input"),
  copyLink: required<HTMLButtonElement>("copy-link"),
  resultStatus: required<HTMLParagraphElement>("result-status"),
  shareStatus: required<HTMLParagraphElement>("share-status"),
  resultError: required<HTMLDivElement>("result-error"),
  resultBody: required<HTMLDivElement>("result-body"),
  bytesBefore: required<HTMLElement>("bytes-before"),
  bytesAfter: required<HTMLElement>("bytes-after"),
  bytesSaved: required<HTMLElement>("bytes-saved"),
  notices: required<HTMLDivElement>("notices"),
  droppedSummary: required<HTMLParagraphElement>("dropped-summary"),
  droppedWrap: required<HTMLDivElement>("dropped-wrap"),
  droppedRows: required<HTMLTableSectionElement>("dropped-rows"),
  keptSummary: required<HTMLParagraphElement>("kept-summary"),
  keptWrap: required<HTMLDivElement>("kept-wrap"),
  keptRows: required<HTMLTableSectionElement>("kept-rows"),
  unjudgedWrap: required<HTMLDivElement>("unjudged-wrap"),
  unjudged: required<HTMLElement>("unjudged"),
  output: required<HTMLElement>("output"),
};

function noPresets(): never {
  throw new Error("The playground has no examples.");
}

const firstPreset: Preset = PRESETS[0] ?? noPresets();

let state: PlaygroundState = firstPreset.state;
let activeFile = 0;
// The hash this page last wrote, so its own writes do not reload the inputs.
let writtenHash = "";

// ---- Theme, navigation, and footer, as every package demo has them.

function currentTheme(): "dark" | "light" {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function updateThemeToggleLabel(): void {
  const button = document.getElementById("theme-toggle");

  if (!button) {
    return;
  }
  const { checked, label } = themeToggleAria(currentTheme());
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-checked", String(checked));
  button.title = label;
}

function readStoredTheme(): string | null {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function initTheme(): void {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", resolveInitialTheme(readStoredTheme(), prefersDark));
  updateThemeToggleLabel();
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const next = nextTheme(currentTheme());
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // The theme still applies to this visit.
    }
    updateThemeToggleLabel();
  });
}

function initNav(): void {
  const nav = document.getElementById("shell-nav");

  if (!nav) {
    return;
  }
  const links = resolveNavLinks({
    docsUrl: packageDocsUrl("https://docs.codenhub.dev", "frisket"),
    wwwUrl: "https://codenhub.dev",
  });
  nav.replaceChildren(
    ...links.map(({ href, label }) => {
      const link = document.createElement("a");
      const arrow = document.createElement("i");
      link.className = "shell-nav-link";
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      arrow.className = "ic-lucide-arrow-up-right shell-nav-link-arrow";
      arrow.setAttribute("aria-hidden", "true");
      link.append(label, arrow);
      return link;
    }),
  );
}

function initFooterYear(): void {
  const year = document.querySelector<HTMLElement>("[data-footer-year]");

  if (year) {
    year.textContent = String(new Date().getFullYear());
  }
}

// ---- The worker that runs frisket, restarted when a build runs too long.

let worker: Worker | undefined;
let latestRequest = 0;
let buildTimer: ReturnType<typeof setTimeout> | undefined;
let busyTimer: ReturnType<typeof setTimeout> | undefined;

function startWorker(): Worker {
  const started = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  started.addEventListener("message", (event: MessageEvent<TrimResponse>) => receive(event.data));
  started.addEventListener("error", (event) => {
    event.preventDefault();
    restartWorker();
    showError("The playground could not start frisket in this browser. Reload the page to try again.");
  });
  return started;
}

function restartWorker(): void {
  worker?.terminate();
  worker = undefined;
  finishBuild();
}

function requestBuild(): void {
  showFileNameProblem(fileNameProblem(state.files, activeFile));
  if (state.files.some((_, index) => fileNameProblem(state.files, index) !== undefined)) {
    // The build in flight is for the inputs before this edit; its answer would replace this message.
    latestRequest += 1;
    finishBuild();
    showError("Give each markup file its own name to trim again. The result below is from the last build.");
    return;
  }

  latestRequest += 1;
  const request: TrimRequest = { id: latestRequest, state };

  worker ??= startWorker();
  worker.postMessage(request);

  clearTimeout(buildTimer);
  clearTimeout(busyTimer);
  buildTimer = setTimeout(() => {
    restartWorker();
    showError(
      `frisket took more than ${BUILD_TIMEOUT_MS / 1000} seconds, so the playground stopped it. Try a shorter input.`,
    );
  }, BUILD_TIMEOUT_MS);
  busyTimer = setTimeout(() => {
    ui.resultBody.setAttribute("aria-busy", "true");
    announce("Trimming…");
  }, BUSY_DELAY_MS);
}

function finishBuild(): void {
  clearTimeout(buildTimer);
  clearTimeout(busyTimer);
  ui.resultBody.removeAttribute("aria-busy");
}

function receive(response: TrimResponse): void {
  // An answer to inputs edited since is stale: a newer request is on its way, or the edit cannot build.
  if (response.id !== latestRequest) {
    return;
  }
  finishBuild();
  if (response.ok) {
    showResult(response.result);
  } else {
    showError(`frisket stopped: ${response.message}`);
  }
}

let typingTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleBuild(delay: number): void {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingTimer = undefined;
    requestBuild();
    void writeHash("replace");
  }, delay);
}

// ---- Rendering the result, with `textContent` only: everything shown here came from the inputs.

function showError(message: string): void {
  const alert = document.createElement("div");
  alert.className = "alert destructive";
  alert.textContent = message;
  ui.resultError.replaceChildren(alert);
  announce("");
}

function announce(message: string): void {
  if (ui.resultStatus.textContent !== message) {
    ui.resultStatus.textContent = message;
  }
}

function code(text: string): HTMLElement {
  const element = document.createElement("code");
  element.className = "code";
  element.textContent = text;
  return element;
}

function cell(...content: (Node | string)[]): HTMLTableCellElement {
  const element = document.createElement("td");
  element.append(...content);
  return element;
}

function list(names: readonly string[]): (Node | string)[] {
  return names.flatMap((name, index) => (index === 0 ? [code(name)] : [", ", code(name)]));
}

function selectorRow({ selector, missing }: Report["selectors"][number]): HTMLTableRowElement {
  const row = document.createElement("tr");
  const why =
    missing.length === 0 ? cell("It can never match an element.") : cell(`No markup file uses `, ...list(missing), ".");
  row.append(cell(code(selector)), why);
  return row;
}

const UNREFERENCED: Record<Report["unreferenced"][number]["kind"], { rule: (name: string) => string; why: string }> = {
  property: { rule: (name) => name, why: "No var() reads this custom property." },
  keyframes: { rule: (name) => `@keyframes ${name}`, why: "No animation names these keyframes." },
  "font-face": { rule: (name) => `@font-face ${name}`, why: "No font-family names this font." },
};

function unreferencedRow({ kind, name }: Report["unreferenced"][number]): HTMLTableRowElement {
  const row = document.createElement("tr");
  const { rule, why } = UNREFERENCED[kind];
  row.append(cell(code(rule(name))), cell(why));
  return row;
}

// "a.html", "a.html and b.html", "a.html, b.html, and c.html".
const and = new Intl.ListFormat("en", { type: "conjunction" });

function keptRow({ selector, shown, keptBy, marked }: KeptSelector): HTMLTableRowElement {
  const row = document.createElement("tr");
  const reasons: (Node | string)[][] = [
    ...shown.map(({ name, files }) => [code(name), ` is in ${and.format(files)}.`]),
    ...keptBy.map((line) => ["The keep entry ", code(line), " keeps it."]),
    ...(marked ? [["A ", code("/* frisket keep */"), " comment keeps it."]] : []),
  ];
  const why = document.createElement("td");

  if (reasons.length === 0) {
    why.append("frisket keeps it, though no single file, keep entry, or comment explains it alone.");
  } else {
    why.append(...reasons.flatMap((reason, index) => (index === 0 ? reason : [" ", ...reason])));
  }
  row.append(cell(code(selector)), why);
  return row;
}

function showResult(result: ExplainedResult): void {
  const { report } = result;
  const dropped = report.selectors.length + report.unreferenced.length;
  const saved = result.bytesBefore === 0 ? 0 : (result.bytesBefore - result.bytesAfter) / result.bytesBefore;

  ui.resultError.replaceChildren();
  ui.bytesBefore.textContent = bytes.format(result.bytesBefore);
  ui.bytesAfter.textContent = bytes.format(result.bytesAfter);
  ui.bytesSaved.textContent = percent.format(saved);

  ui.notices.replaceChildren(...result.notices.map(notice));

  ui.droppedSummary.textContent =
    dropped === 0 ? "Nothing. Every rule matches something in the markup, or is kept." : report.summary;
  ui.droppedWrap.hidden = dropped === 0;
  ui.droppedRows.replaceChildren(...report.selectors.map(selectorRow), ...report.unreferenced.map(unreferencedRow));

  const { kept } = result;
  ui.keptSummary.textContent =
    kept.selectors.length === 0
      ? "No rule needed a name from the markup to stay."
      : `${kept.selectors.length} ${kept.selectors.length === 1 ? "selector" : "selectors"} stayed for what the markup shows or what keeps it.`;
  ui.keptWrap.hidden = kept.selectors.length === 0;
  ui.keptRows.replaceChildren(...kept.selectors.map(keptRow));
  ui.unjudgedWrap.hidden = kept.unjudged.trim() === "";
  ui.unjudged.textContent = kept.unjudged;

  ui.output.textContent = result.css;

  announce(
    `${dropped === 0 ? "Nothing dropped." : report.summary} ${bytes.format(result.bytesBefore)} down to ${bytes.format(result.bytesAfter)}.`,
  );
}

function notice(text: string): HTMLElement {
  const alert = document.createElement("div");
  alert.className = "alert warning";
  alert.textContent = text;
  return alert;
}

// ---- The inputs.

function update(next: Partial<PlaygroundState>, delay = TYPING_DELAY_MS): void {
  state = { ...state, ...next };
  scheduleBuild(delay);
}

function setFiles(files: readonly PlaygroundFile[]): void {
  update({ files });
}

function renderTabs(): void {
  ui.tabs.replaceChildren(
    ...state.files.map((file, index) => {
      const tab = document.createElement("button");
      const selected = index === activeFile;
      tab.type = "button";
      tab.className = "file-tab";
      tab.id = `file-tab-${index}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(selected));
      tab.setAttribute("aria-controls", "file-panel");
      tab.tabIndex = selected ? 0 : -1;
      tab.textContent = file.path.trim() === "" ? "Unnamed file" : file.path;
      tab.addEventListener("click", () => selectFile(index));
      return tab;
    }),
  );
  ui.panel.setAttribute("aria-labelledby", `file-tab-${activeFile}`);
  ui.addFile.disabled = state.files.length >= MAX_FILES;
  ui.addFile.title = ui.addFile.disabled ? `The playground holds up to ${MAX_FILES} files.` : "";
  ui.removeFile.disabled = state.files.length <= 1;
}

function renderFile(): void {
  const file = state.files[activeFile];

  if (!file) {
    return;
  }
  ui.fileName.value = file.path;
  ui.fileText.value = file.text;
  ui.fileText.setAttribute("aria-label", `Markup of ${file.path.trim() || "the unnamed file"}`);
  showFileNameProblem(fileNameProblem(state.files, activeFile));
}

function showFileNameProblem(problem: string | undefined): void {
  ui.fileNameError.textContent = problem ?? "";
  ui.fileName.setAttribute("aria-invalid", String(problem !== undefined));
}

function selectFile(index: number, focus = false): void {
  activeFile = index;
  renderTabs();
  renderFile();
  if (focus) {
    ui.tabs.querySelector<HTMLButtonElement>(`#file-tab-${index}`)?.focus();
  }
}

function newFileName(): string {
  const taken = new Set(state.files.map((file) => file.path.trim()));
  let number = state.files.length + 1;

  while (taken.has(`page-${number}.html`)) {
    number += 1;
  }
  return `page-${number}.html`;
}

function renderInputs(): void {
  ui.css.value = state.css;
  ui.keep.value = state.keep;
  ui.dropUnreferenced.checked = state.dropUnreferenced;
  ui.minify.checked = state.minify;
  activeFile = Math.min(activeFile, state.files.length - 1);
  renderTabs();
  renderFile();
}

function showPreset(preset: Preset | undefined): void {
  for (const button of ui.presetList.querySelectorAll<HTMLButtonElement>("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.preset === preset?.id));
  }
  ui.presetSummary.replaceChildren(
    ...(preset?.summary ?? "").split("`").map((part, index) => (index % 2 === 1 ? code(part) : part)),
  );
  ui.presetSummary.hidden = preset === undefined;
}

function load(next: PlaygroundState, preset?: Preset): void {
  state = next;
  activeFile = 0;
  renderInputs();
  showPreset(preset);
  clearTimeout(typingTimer);
  typingTimer = undefined;
  requestBuild();
}

function initInputs(): void {
  ui.presetList.replaceChildren(
    ...PRESETS.map((preset) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn soft sm";
      button.dataset.preset = preset.id;
      button.textContent = preset.label;
      button.addEventListener("click", () => {
        load(preset.state, preset);
        void writeHash("push");
      });
      return button;
    }),
  );

  ui.css.addEventListener("input", () => {
    showPreset(undefined);
    update({ css: ui.css.value });
  });
  ui.keep.addEventListener("input", () => update({ keep: ui.keep.value }));
  ui.dropUnreferenced.addEventListener("change", () => update({ dropUnreferenced: ui.dropUnreferenced.checked }, 0));
  ui.minify.addEventListener("change", () => update({ minify: ui.minify.checked }, 0));

  ui.fileName.addEventListener("input", () => {
    showPreset(undefined);
    setFiles(state.files.map((file, index) => (index === activeFile ? { ...file, path: ui.fileName.value } : file)));
    renderTabs();
    showFileNameProblem(fileNameProblem(state.files, activeFile));
  });
  ui.fileText.addEventListener("input", () => {
    showPreset(undefined);
    setFiles(state.files.map((file, index) => (index === activeFile ? { ...file, text: ui.fileText.value } : file)));
  });

  ui.addFile.addEventListener("click", () => {
    if (state.files.length >= MAX_FILES) {
      return;
    }
    setFiles([...state.files, { path: newFileName(), text: "" }]);
    selectFile(state.files.length - 1);
    ui.fileName.focus();
    ui.fileName.select();
  });
  ui.removeFile.addEventListener("click", () => {
    if (state.files.length <= 1) {
      return;
    }
    setFiles(state.files.filter((_, index) => index !== activeFile));
    selectFile(Math.min(activeFile, state.files.length - 1), true);
  });

  ui.tabs.addEventListener("keydown", (event) => {
    const last = state.files.length - 1;
    const target = {
      ArrowLeft: activeFile === 0 ? last : activeFile - 1,
      ArrowRight: activeFile === last ? 0 : activeFile + 1,
      Home: 0,
      End: last,
    }[event.key];

    if (target !== undefined) {
      event.preventDefault();
      selectFile(target, true);
    }
  });

  ui.copyLink.addEventListener("click", () => void copyLink());
}

// ---- The link: the inputs live in the hash, so nothing leaves the browser.

// The hash for the inputs as they were when called, or undefined when they make no link.
async function writeHash(mode: "push" | "replace"): Promise<string | undefined> {
  const snapshot = state;
  let hash: string;

  try {
    hash = `#${await encodeState(snapshot)}`;
  } catch (error) {
    if (!(error instanceof StateError)) {
      throw error;
    }
    ui.shareStatus.textContent = `No link for this input: ${error.message}`;
    return undefined;
  }
  ui.shareStatus.textContent = "";
  // An edit made meanwhile writes its own hash once the typing delay ends.
  if (snapshot === state) {
    writtenHash = hash;
    if (location.hash !== hash) {
      history[mode === "push" ? "pushState" : "replaceState"](null, "", hash);
    }
  }
  return hash;
}

async function copyLink(): Promise<void> {
  // An edit the typing delay still holds back is in the link, so the result it promises is built now.
  if (typingTimer !== undefined) {
    clearTimeout(typingTimer);
    typingTimer = undefined;
    requestBuild();
  }
  const hash = await writeHash("replace");

  if (hash === undefined) {
    return;
  }
  const link = new URL(location.href);
  link.hash = hash;
  try {
    await navigator.clipboard.writeText(link.href);
    ui.shareStatus.textContent = "Link copied. It holds every input, so whoever opens it sees this result.";
  } catch {
    ui.shareStatus.textContent = "This browser kept the link from the clipboard. Copy it from the address bar.";
  }
}

async function loadHash(): Promise<void> {
  const hash = location.hash;

  if (hash === writtenHash && writtenHash !== "") {
    return;
  }
  try {
    const decoded = await decodeState(hash);

    // The hash changed while this one decoded; its own load, or the edit that wrote it, wins.
    if (location.hash !== hash) {
      return;
    }
    writtenHash = hash;
    load(decoded ?? firstPreset.state, decoded ? undefined : firstPreset);
    ui.shareStatus.textContent = "";
  } catch (error) {
    if (!(error instanceof StateError)) {
      throw error;
    }
    if (location.hash !== hash) {
      return;
    }
    load(firstPreset.state, firstPreset);
    ui.shareStatus.textContent = `This link could not be opened: ${error.message} The first example is shown instead.`;
  }
}

initTheme();
initNav();
initFooterYear();
initInputs();
// Back, forward, and a hash typed into the address bar; the page's own writes fire none.
window.addEventListener("hashchange", () => void loadHash());
void loadHash();
