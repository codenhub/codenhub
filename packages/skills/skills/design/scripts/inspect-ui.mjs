// Captures multi-viewport, light/dark, and increased-contrast screenshots plus a DOM/style audit.
// Usage: node inspect-ui.mjs <url-or-html-file> [--out <dir>] [--viewports 375x812,768x1024,1280x800]
//   [--themes light,dark] [--no-contrast] [--theme-attr <name>] [--wait-ms 150] [--timeout 15000]
//   [--full-page] [--no-sheet] [--channel <name>] [--fail-on-issues] [--browser-module <path>]
import { statSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const DEFAULT_VIEWPORTS = "375x812,768x1024,1280x800";
const DEFAULT_THEMES = "light,dark";
const DEFAULT_WAIT_MS = "150";
const DEFAULT_TIMEOUT = "15000";
const MAX_VIEWPORT_DIM = 4096;
const MIN_VIEWPORT_DIM = 200;
const MAX_WAIT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const VALID_THEMES = new Set(["light", "dark"]);

const usage =
  "Usage: node inspect-ui.mjs <url-or-file> [--out <dir>] [--viewports 375x812,768x1024,1280x800] [--themes light,dark] [--no-contrast] [--theme-attr <name>] [--wait-ms 150] [--timeout 15000] [--full-page] [--no-sheet] [--channel <name>] [--fail-on-issues] [--browser-module <path>]";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    viewports: { type: "string", default: DEFAULT_VIEWPORTS },
    themes: { type: "string", default: DEFAULT_THEMES },
    "no-contrast": { type: "boolean", default: false },
    "theme-attr": { type: "string" },
    "wait-ms": { type: "string", default: DEFAULT_WAIT_MS },
    timeout: { type: "string", default: DEFAULT_TIMEOUT },
    "full-page": { type: "boolean", default: false },
    "no-sheet": { type: "boolean", default: false },
    channel: { type: "string" },
    "fail-on-issues": { type: "boolean", default: false },
    "browser-module": { type: "string" },
  },
});

if (positionals.length !== 1 || !positionals[0]?.trim()) {
  throw new Error(usage);
}

const parseInteger = (raw, label, min, max) => {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`${label} must be an integer: ${raw}`);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < min || num > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}: ${raw}`);
  }
  return num;
};

const parseViewports = (raw) => {
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(`--viewports must name at least one WIDTHxHEIGHT entry: ${raw}`);
  }
  const seen = new Set();
  return parts
    .map((part) => {
      const match = part.match(/^(\d+)x(\d+)$/i);
      if (!match) {
        throw new Error(`Invalid viewport "${part}"; expected WIDTHxHEIGHT such as 1280x800`);
      }
      const width = parseInteger(match[1], "viewport width", MIN_VIEWPORT_DIM, MAX_VIEWPORT_DIM);
      const height = parseInteger(match[2], "viewport height", MIN_VIEWPORT_DIM, MAX_VIEWPORT_DIM);
      const key = `${width}x${height}`;
      if (seen.has(key)) {
        return null;
      }
      seen.add(key);
      return { width, height, label: key };
    })
    .filter(Boolean);
};

const parseThemes = (raw) => {
  const parts = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(`--themes must name at least one theme (light, dark): ${raw}`);
  }
  const unique = [];
  for (const theme of parts) {
    if (!VALID_THEMES.has(theme)) {
      throw new Error(`Unsupported theme "${theme}"; expected light or dark`);
    }
    if (!unique.includes(theme)) {
      unique.push(theme);
    }
  }
  return unique;
};

const resolveTargetUrl = (rawTarget) => {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)) {
    // Windows drive letters like C:\path look like 1-char schemes.
    if (!/^[a-zA-Z]:[\\/]/.test(rawTarget)) {
      const parsed = new URL(rawTarget);
      if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
        const hint = /^[\w.-]+:\d+(?:[/?#]|$)/.test(rawTarget) ? `; did you mean http://${rawTarget}?` : "";
        throw new Error(
          `Unsupported URL scheme "${parsed.protocol}"; expected http:, https:, file:, or a local path${hint}`,
        );
      }
      return parsed.href;
    }
  }
  const resolved = path.resolve(rawTarget);
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      throw new Error(`Target file not found: ${resolved}`, { cause: error });
    }
    throw error;
  }
  if (!stats.isFile()) {
    throw new Error(`Target path is not a file: ${resolved}`);
  }
  return pathToFileURL(resolved).href;
};

const targetUrl = resolveTargetUrl(positionals[0].trim());
const viewports = parseViewports(values.viewports);
const themes = parseThemes(values.themes);
const waitMs = parseInteger(values["wait-ms"], "--wait-ms", 0, MAX_WAIT_MS);
const timeoutMs = parseInteger(values.timeout, "--timeout", 100, MAX_TIMEOUT_MS);
const themeAttr = values["theme-attr"]?.trim() || null;

const loadPlaywright = async (overridePath) => {
  if (overridePath) {
    const resolved = path.resolve(overridePath);
    return import(pathToFileURL(resolved).href);
  }
  const resolvers = [createRequire(path.join(process.cwd(), "package.json")), createRequire(import.meta.url)];
  for (const pkg of ["playwright", "playwright-core", "@playwright/test"]) {
    for (const req of resolvers) {
      try {
        const entry = req.resolve(pkg);
        // oxlint-disable-next-line no-await-in-loop -- fallback resolution stops on first hit.
        return await import(pathToFileURL(entry).href);
      } catch {
        // Try next resolver.
      }
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- fallback resolution stops on first hit.
      return await import(pkg);
    } catch {
      // Try next package.
    }
  }
  throw new Error(
    "Playwright is not installed or resolvable from this directory. Install playwright (for example `npm install --prefix scripts playwright` or add `playwright` to the project) and install Chromium (`npx playwright install chromium`), or pass `--browser-module <path>`.",
  );
};

// Runs inside the browser page to inspect rendered fonts, overflow, sizes, names, focus, and contrast.
const inPageAudit = ({ theme, contrast, viewportWidth, themeAttrName }) => {
  const SYSTEM_FONT_PREFIXES = new Set([
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "segoe ui",
    "segoe ui variable",
    "segoe ui variable text",
    "segoe ui variable display",
    "segoe ui variable small",
    "roboto",
    "helvetica",
    "helvetica neue",
    "arial",
    "noto sans",
    "liberation sans",
    "sans-serif",
    "serif",
    "monospace",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
    "apple color emoji",
    "segoe ui emoji",
    "noto color emoji",
    "sf pro",
    "sf pro text",
    "sf pro display",
    "sf mono",
    "consolas",
    "menlo",
    "monaco",
    "courier new",
  ]);

  const hasDarkSelector = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && /(?:^|\s|,)\.dark\b/.test(rule.selectorText)) {
        return true;
      }
      if ("cssRules" in rule && rule.cssRules && hasDarkSelector(rule.cssRules)) {
        return true;
      }
    }
    return false;
  };

  const applyThemeWithNoTransition = (fn) => {
    const style = document.createElement("style");
    style.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head?.append(style);
    try {
      fn();
      void document.documentElement.offsetHeight;
    } finally {
      style.remove();
    }
  };

  if (themeAttrName) {
    applyThemeWithNoTransition(() => {
      document.documentElement.setAttribute(themeAttrName, theme);
    });
  } else {
    const root = document.documentElement;
    const current = root.getAttribute("data-theme");
    let usesDarkClass = root.classList.contains("dark") || root.classList.contains("light");
    if (!usesDarkClass) {
      for (const sheet of document.styleSheets) {
        try {
          if (hasDarkSelector(sheet.cssRules)) {
            usesDarkClass = true;
            break;
          }
        } catch {
          // Ignore cross-origin stylesheets.
        }
      }
    }
    if (current === "light" || current === "dark" || usesDarkClass) {
      applyThemeWithNoTransition(() => {
        if (current === "light" || current === "dark") {
          root.setAttribute("data-theme", theme);
        }
        if (usesDarkClass) {
          root.classList.toggle("dark", theme === "dark");
          if (root.classList.contains("light")) {
            root.classList.toggle("light", theme === "light");
          }
        }
      });
    }
  }

  const normalizeFontName = (name) =>
    name
      .trim()
      .replace(/^["']|["']$/g, "")
      .toLowerCase();

  const cssSelector = (el) => {
    if (!(el instanceof Element)) {
      return "unknown";
    }
    if (el.id) {
      return `#${el.id}`;
    }
    const tag = el.tagName.toLowerCase();
    const cls =
      typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".")
        : "";
    return `${tag}${cls}`;
  };

  const isVisible = (el) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0.5 || rect.height <= 0.5) {
      return false;
    }
    // Common sr-only pattern.
    if (rect.width <= 2 && rect.height <= 2 && style.overflow === "hidden") {
      return false;
    }
    return true;
  };

  // Offscreen 1x1 canvas accurately resolves oklch(), oklab(), color-mix(), rgb(), hsl() in sRGB.
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const parseColorRgba = (cssColor) => {
    if (!ctx || !cssColor || cssColor === "transparent") {
      return [0, 0, 0, 0];
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(0, 0, 0, 0)";
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return [data[0], data[1], data[2], data[3] / 255];
  };

  const compositeOver = (fg, bg) => {
    const a = fg[3] + bg[3] * (1 - fg[3]);
    if (a <= 0) {
      return [255, 255, 255, 1];
    }
    return [
      (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
      (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
      (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
      a,
    ];
  };

  const luminance = ([r, g, b]) => {
    const channel = (v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };

  const contrastRatio = (c1, c2) => {
    const l1 = luminance(c1);
    const l2 = luminance(c2);
    const light = Math.max(l1, l2);
    const dark = Math.min(l1, l2);
    return (light + 0.05) / (dark + 0.05);
  };

  // The browser paints its dark canvas (#121212 in Chromium) only when the page opts into a dark
  // color scheme, through the root's `color-scheme` or a `<meta name="color-scheme">`.
  const canvasIsDark = (() => {
    let scheme = getComputedStyle(document.documentElement).colorScheme;
    if (!scheme || scheme === "normal") {
      scheme = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") ?? "";
    }
    const tokens = scheme.toLowerCase().split(/\s+/);
    return tokens.includes("dark") && (theme === "dark" || !tokens.includes("light"));
  })();
  const canvasColor = canvasIsDark ? [18, 18, 18, 1] : [255, 255, 255, 1];

  // Returns null when a background image or gradient shows through behind the text, since its
  // colors cannot be read from computed styles.
  const getPaintedBackground = (el) => {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const style = getComputedStyle(cur);
      // An element's image paints over its own background color.
      if (style.backgroundImage && style.backgroundImage !== "none") {
        return null;
      }
      const layer = parseColorRgba(style.backgroundColor);
      if (layer[3] > 0) {
        layers.push(layer);
        if (layer[3] >= 1) {
          break;
        }
      }
      cur = cur.parentElement;
    }
    let bg = canvasColor;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      bg = compositeOver(layers[i], bg);
    }
    return bg;
  };

  const isAriaHidden = (el) => Boolean(el.closest('[aria-hidden="true"]'));
  const isDisabledControl = (el) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute("disabled") || cur.getAttribute("aria-disabled") === "true") {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  // 1. Loaded fonts.
  const loadedFonts = new Set();
  for (const face of document.fonts) {
    if (face.status === "loaded") {
      loadedFonts.add(normalizeFontName(face.family));
    }
  }
  const unloadedDeclaredFonts = new Set();
  for (const el of document.querySelectorAll("body, h1, h2, h3, p, button, a, input, label, code")) {
    if (!isVisible(el)) {
      continue;
    }
    const primary = getComputedStyle(el).fontFamily.split(",")[0];
    if (!primary) {
      continue;
    }
    const normalized = normalizeFontName(primary);
    if (normalized && !SYSTEM_FONT_PREFIXES.has(normalized) && !loadedFonts.has(normalized)) {
      unloadedDeclaredFonts.add(primary.trim().replace(/^["']|["']$/g, ""));
    }
  }

  // 2. Horizontal overflow.
  const overflowPx = Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth));
  const overflowingElements = [];
  if (overflowPx > 1) {
    for (const el of document.querySelectorAll("*")) {
      if (!isVisible(el)) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.right > window.innerWidth + 1 || rect.left < -1) {
        overflowingElements.push({
          selector: cssSelector(el),
          right: Math.round(rect.right),
          viewportWidth: window.innerWidth,
        });
        if (overflowingElements.length >= 5) {
          break;
        }
      }
    }
  }

  // 3. Small text (<12px) and 4. Composited text contrast.
  const smallText = [];
  const contrastFailures = [];
  const unmeasuredContrast = [];
  const seenSmall = new Set();
  const seenContrast = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();
  while (textNode) {
    const value = textNode.nodeValue?.trim();
    const el = textNode.parentElement;
    if (value && el && isVisible(el) && !isAriaHidden(el)) {
      const style = getComputedStyle(el);
      const fontSize = Number.parseFloat(style.fontSize);
      const sel = cssSelector(el);
      if (Number.isFinite(fontSize) && fontSize < 12 && !seenSmall.has(sel) && smallText.length < 10) {
        seenSmall.add(sel);
        smallText.push({ selector: sel, fontSize: Math.round(fontSize * 10) / 10, sample: value.slice(0, 40) });
      }
      if (!isDisabledControl(el) && !seenContrast.has(sel) && contrastFailures.length < 15) {
        const bg = getPaintedBackground(el);
        if (!bg) {
          seenContrast.add(sel);
          if (unmeasuredContrast.length < 5) {
            unmeasuredContrast.push({ selector: sel, sample: value.slice(0, 40) });
          }
        } else {
          const fgRaw = parseColorRgba(style.color);
          const fg = compositeOver(fgRaw, bg);
          const ratio = contrastRatio(fg, bg);
          const weight = Number.parseInt(style.fontWeight, 10) || 400;
          const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
          const minimum = isLarge ? 3.0 : 4.5;
          if (ratio < minimum) {
            seenContrast.add(sel);
            contrastFailures.push({
              selector: sel,
              ratio: Math.round(ratio * 100) / 100,
              minimum,
              fontSize: Math.round(fontSize * 10) / 10,
              sample: value.slice(0, 40),
            });
          }
        }
      }
    }
    textNode = walker.nextNode();
  }

  // 5. Interactive target sizes and 6. Accessible names.
  const interactiveSelector =
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [tabindex="0"]';
  const smallTargets = [];
  const missingNames = [];
  const targets = [];
  for (const el of document.querySelectorAll(interactiveSelector)) {
    if (!isVisible(el) || isDisabledControl(el)) {
      continue;
    }
    // Non-control scrollable containers with tabindex="0" (such as <pre>) are regions, not controls.
    const isScrollableRegionOnly =
      el.getAttribute("tabindex") === "0" &&
      !el.hasAttribute("role") &&
      !["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"].includes(el.tagName) &&
      (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
    if (isScrollableRegionOnly) {
      continue;
    }
    let rect = el.getBoundingClientRect();
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      const labelEl =
        el.closest("label") || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
      if (labelEl && isVisible(labelEl)) {
        rect = labelEl.getBoundingClientRect();
      }
    }
    const style = getComputedStyle(el);
    const sel = cssSelector(el);
    // WCAG 2.5.8 exempts a link inside a sentence, whose size the line of text sets.
    const parentText = el.parentElement?.textContent?.trim() ?? "";
    const isInlineTextLink =
      el.tagName === "A" && style.display === "inline" && parentText.length > (el.textContent?.trim().length ?? 0);
    targets.push({
      sel,
      rect,
      exempt: isInlineTextLink,
      undersized: !isInlineTextLink && (rect.width < 23.5 || rect.height < 23.5),
    });

    const resolveAccessibleText = (node) => {
      if (!node) {
        return "";
      }
      const label = node.getAttribute("aria-label")?.trim();
      if (label) {
        return label;
      }
      const alt = node.getAttribute("alt")?.trim();
      if (alt) {
        return alt;
      }
      const innerText = node.textContent?.trim();
      if (innerText) {
        return innerText;
      }
      const nestedAlt = node.querySelector("img[alt]")?.getAttribute("alt")?.trim();
      if (nestedAlt) {
        return nestedAlt;
      }
      const nestedLabel = node.querySelector("[aria-label]")?.getAttribute("aria-label")?.trim();
      if (nestedLabel) {
        return nestedLabel;
      }
      return node.querySelector("svg title")?.textContent?.trim() || "";
    };
    const ariaLabel = el.getAttribute("aria-label")?.trim();
    const labelledByAttr = el.getAttribute("aria-labelledby")?.trim() ?? "";
    const labelledBy = labelledByAttr
      ? labelledByAttr
          .split(/\s+/)
          .map((id) => resolveAccessibleText(document.getElementById(id)))
          .filter(Boolean)
          .join(" ")
      : "";
    const title = el.getAttribute("title")?.trim();
    const text = el.textContent?.trim();
    const imgAlt = el.querySelector("img[alt]")?.getAttribute("alt")?.trim();
    const svgLabel =
      el.querySelector("svg[aria-label], svg title")?.textContent?.trim() ||
      el.querySelector("svg[aria-label]")?.getAttribute("aria-label")?.trim();
    let formLabel = "";
    if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
      if (el.id) {
        formLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() || "";
      }
      if (!formLabel) {
        formLabel = el.closest("label")?.textContent?.trim() || "";
      }
      if (!formLabel && el instanceof HTMLInputElement && ["submit", "button", "reset"].includes(el.type)) {
        formLabel = el.value?.trim() || "";
      }
    }
    if (
      !ariaLabel &&
      !labelledBy &&
      !title &&
      !text &&
      !imgAlt &&
      !svgLabel &&
      !formLabel &&
      missingNames.length < 10
    ) {
      missingNames.push({ selector: sel, tag: el.tagName.toLowerCase() });
    }
  }

  // WCAG 2.5.8 passes an undersized target when a 24px circle centered on it touches no other
  // target and no other undersized target's circle.
  const center = (rect) => [rect.left + rect.width / 2, rect.top + rect.height / 2];
  const distanceToRect = ([x, y], rect) =>
    Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom));
  for (const target of targets) {
    if (smallTargets.length >= 10) {
      break;
    }
    if (target.exempt) {
      continue;
    }
    const size = { selector: target.sel, width: Math.round(target.rect.width), height: Math.round(target.rect.height) };
    const point = center(target.rect);
    const crowded =
      target.undersized &&
      targets.some((other) => {
        if (other === target) {
          return false;
        }
        if (other.undersized) {
          const [ox, oy] = center(other.rect);
          return Math.hypot(point[0] - ox, point[1] - oy) < 24;
        }
        return distanceToRect(point, other.rect) < 12;
      });
    if (crowded) {
      smallTargets.push({ ...size, severity: "error" });
    } else if (viewportWidth <= 480 && (target.rect.width < 43.5 || target.rect.height < 43.5)) {
      smallTargets.push({ ...size, severity: "warning" });
    }
  }

  // 7. Non-text control boundary contrast (WCAG 1.4.11).
  const borderContrastFailures = [];
  const seenBorderContrast = new Set();
  const boundaryControlSelector =
    'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]), select, textarea, [role="combobox"], [role="switch"]';
  for (const el of document.querySelectorAll(boundaryControlSelector)) {
    if (borderContrastFailures.length >= 10) {
      break;
    }
    if (!isVisible(el) || isDisabledControl(el)) {
      continue;
    }
    const style = getComputedStyle(el);
    if (
      el instanceof HTMLInputElement &&
      (el.type === "checkbox" || el.type === "radio") &&
      style.appearance !== "none"
    ) {
      continue;
    }
    const sel = cssSelector(el);
    if (seenBorderContrast.has(sel)) {
      continue;
    }
    const parentBg = el.parentElement ? getPaintedBackground(el.parentElement) : canvasColor;
    const ownBg = getPaintedBackground(el);
    if (!parentBg || !ownBg) {
      continue;
    }
    const fillRatio = contrastRatio(ownBg, parentBg);
    const sides = [
      [style.borderTopStyle, Number.parseFloat(style.borderTopWidth) || 0, style.borderTopColor],
      [style.borderRightStyle, Number.parseFloat(style.borderRightWidth) || 0, style.borderRightColor],
      [style.borderBottomStyle, Number.parseFloat(style.borderBottomWidth) || 0, style.borderBottomColor],
      [style.borderLeftStyle, Number.parseFloat(style.borderLeftWidth) || 0, style.borderLeftColor],
    ];
    let maxBorderRatio = 0;
    for (const [bStyle, bWidth, bColor] of sides) {
      if (bStyle === "none" || bWidth < 1) {
        continue;
      }
      const rgba = parseColorRgba(bColor);
      if (rgba[3] <= 0) {
        continue;
      }
      const composited = compositeOver(rgba, parentBg);
      const ratio = contrastRatio(composited, parentBg);
      if (ratio > maxBorderRatio) {
        maxBorderRatio = ratio;
      }
    }
    if (fillRatio < 3.0 && maxBorderRatio < 3.0 && style.boxShadow && style.boxShadow !== "none") {
      for (const token of style.boxShadow.split(/,(?![^(]*\))/)) {
        const trimmed = token.trim();
        const m = trimmed.match(
          /^(.*?)\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px(?:\s+(inset))?$/i,
        );
        if (!m) {
          continue;
        }
        const spread = Number.parseFloat(m[5]);
        if (spread < 1) {
          continue;
        }
        const rgba = parseColorRgba(m[1].trim());
        if (rgba[3] <= 0) {
          continue;
        }
        const backing = m[6] ? ownBg : parentBg;
        const composited = compositeOver(rgba, backing);
        const ratio = contrastRatio(composited, backing);
        if (ratio > maxBorderRatio) {
          maxBorderRatio = ratio;
        }
      }
    }
    if (fillRatio < 3.0 && maxBorderRatio < 3.0) {
      seenBorderContrast.add(sel);
      borderContrastFailures.push({
        selector: sel,
        ratio: Math.round(Math.max(fillRatio, maxBorderRatio) * 100) / 100,
      });
    }
  }

  // 8. Broken images and clipped overflow text.
  const isImageRendered = (img) => {
    if (isAriaHidden(img)) {
      return false;
    }
    let cur = img;
    while (cur && cur.nodeType === 1) {
      const s = getComputedStyle(cur);
      if (s.display === "none" || s.visibility === "hidden" || Number.parseFloat(s.opacity) === 0) {
        return false;
      }
      cur = cur.parentElement;
    }
    return true;
  };
  const brokenImages = [];
  for (const img of document.images) {
    if (brokenImages.length >= 10) {
      break;
    }
    if (!isImageRendered(img)) {
      continue;
    }
    if (img.complete && img.naturalWidth === 0) {
      brokenImages.push({ selector: cssSelector(img), src: (img.getAttribute("src") ?? "").slice(0, 80) });
    }
  }

  const clippedText = [];
  const seenClipped = new Set();
  for (const el of document.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, button, a, label, td, th, span, div")) {
    if (clippedText.length >= 10) {
      break;
    }
    if (!isVisible(el) || isAriaHidden(el)) {
      continue;
    }
    const hasDirectText = [...el.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim());
    if (!hasDirectText) {
      continue;
    }
    const style = getComputedStyle(el);
    if (style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none")) {
      continue;
    }
    const clipsY = ["hidden", "clip"].includes(style.overflowY) || ["hidden", "clip"].includes(style.overflow);
    const clipsX = ["hidden", "clip"].includes(style.overflowX) || ["hidden", "clip"].includes(style.overflow);
    const clippedY = clipsY && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 3;
    const clippedX = clipsX && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3;
    if (clippedY || clippedX) {
      const sel = cssSelector(el);
      if (!seenClipped.has(sel)) {
        seenClipped.add(sel);
        clippedText.push({ selector: sel, sample: (el.textContent ?? "").trim().slice(0, 40) });
      }
    }
  }

  const rootBg = getPaintedBackground(document.body) ?? canvasColor;
  const rootText = compositeOver(parseColorRgba(getComputedStyle(document.body).color), rootBg);

  return {
    theme,
    contrast,
    loadedFonts: [...loadedFonts],
    unloadedDeclaredFonts: [...unloadedDeclaredFonts],
    overflowPx,
    overflowingElements,
    smallText,
    contrastFailures,
    unmeasuredContrast,
    smallTargets,
    missingNames,
    borderContrastFailures,
    brokenImages,
    clippedText,
    rootBgLuminance: luminance(rootBg),
    rootTextLuminance: luminance(rootText),
  };
};

// Focus probe runs via real Tab presses so `:focus-visible` triggers authentically.
const MAX_TAB_STOPS = 40;
const probeFocus = async (page, theme) => {
  // Record each focusable element's resting ring styles, so a shadow or outline it always wears is
  // not taken for a focus indicator.
  await page.evaluate(() => {
    const state = { resting: new WeakMap(), seen: new WeakSet() };
    for (const el of document.querySelectorAll(
      'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"], [contenteditable=""]',
    )) {
      const style = getComputedStyle(el);
      state.resting.set(el, {
        boxShadow: style.boxShadow,
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
      });
    }
    globalThis[Symbol.for("inspect-ui.focus")] = state;
  });
  const focusIssues = [];
  const reported = new Set();
  for (let step = 0; step < MAX_TAB_STOPS; step += 1) {
    // oxlint-disable-next-line no-await-in-loop -- sequential keyboard navigation across Tab stops.
    await page.keyboard.press("Tab");
    // oxlint-disable-next-line no-await-in-loop -- inspect current focused element after Tab press.
    const info = await page.evaluate((currentTheme) => {
      const state = globalThis[Symbol.for("inspect-ui.focus")];
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement || state.seen.has(el)) {
        return null;
      }
      state.seen.add(el);
      const style = getComputedStyle(el);
      const resting = state.resting.get(el);
      const rect = el.getBoundingClientRect();
      const outlineWidth = Number.parseFloat(style.outlineWidth) || 0;
      const outlineOffset = Number.parseFloat(style.outlineOffset) || 0;
      const outline = `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`;
      const outlineTransparent = style.outlineColor === "transparent" || /,\s*0\)$/.test(style.outlineColor);
      const hasOutline =
        style.outlineStyle !== "none" && outlineWidth >= 1 && !outlineTransparent && outline !== resting?.outline;
      const hasShadow = style.boxShadow !== "none" && style.boxShadow !== "" && style.boxShadow !== resting?.boxShadow;
      const selector = el.id
        ? `#${el.id}`
        : `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`;

      // Measure outline contrast against the surrounding parent background.
      let outlineContrast = null;
      if (hasOutline) {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          const parseRgba = (cssColor) => {
            if (!cssColor || cssColor === "transparent") {
              return [0, 0, 0, 0];
            }
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = "rgba(0, 0, 0, 0)";
            ctx.fillStyle = cssColor;
            ctx.fillRect(0, 0, 1, 1);
            const data = ctx.getImageData(0, 0, 1, 1).data;
            return [data[0], data[1], data[2], data[3] / 255];
          };
          const composite = (fg, bg) => {
            const a = fg[3] + bg[3] * (1 - fg[3]);
            if (a <= 0) {
              return [255, 255, 255, 1];
            }
            return [
              (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
              (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
              (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
              a,
            ];
          };
          const lum = ([r, g, b]) => {
            const ch = (v) => {
              const c = v / 255;
              return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
          };
          let scheme = getComputedStyle(document.documentElement).colorScheme;
          if (!scheme || scheme === "normal") {
            scheme = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") ?? "";
          }
          const tokens = scheme.toLowerCase().split(/\s+/);
          const isDarkCanvas = tokens.includes("dark") && (currentTheme === "dark" || !tokens.includes("light"));
          let bg = isDarkCanvas ? [18, 18, 18, 1] : [255, 255, 255, 1];
          const layers = [];
          let cur = outlineOffset < 0 ? el : el.parentElement;
          let hasImageBg = false;
          while (cur && cur.nodeType === 1) {
            const cStyle = getComputedStyle(cur);
            if (cStyle.backgroundImage && cStyle.backgroundImage !== "none") {
              hasImageBg = true;
              break;
            }
            const layer = parseRgba(cStyle.backgroundColor);
            if (layer[3] > 0) {
              layers.push(layer);
              if (layer[3] >= 1) {
                break;
              }
            }
            cur = cur.parentElement;
          }
          if (!hasImageBg) {
            for (let i = layers.length - 1; i >= 0; i -= 1) {
              bg = composite(layers[i], bg);
            }
            const fg = composite(parseRgba(style.outlineColor), bg);
            const l1 = lum(fg);
            const l2 = lum(bg);
            outlineContrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          }
        }
      }

      let shadowPad = 0;
      let maxShadowContrast = null;
      if (hasShadow) {
        for (const token of style.boxShadow.split(/,(?![^(]*\))/)) {
          const trimmed = token.trim();
          const m = trimmed.match(
            /^(.*?)\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px(?:\s+(inset))?$/i,
          );
          const isInset = Boolean(m?.[6]) || /\binset\b/i.test(trimmed);
          if (!isInset) {
            const blur = m ? Number.parseFloat(m[4]) : 0;
            const spread = m ? Number.parseFloat(m[5]) : 0;
            shadowPad = Math.max(shadowPad, 2, spread + Math.ceil(blur / 2));
          }
          if (m) {
            const canvas = document.createElement("canvas");
            canvas.width = 1;
            canvas.height = 1;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              const parseRgba = (cssColor) => {
                if (!cssColor || cssColor === "transparent") {
                  return [0, 0, 0, 0];
                }
                ctx.clearRect(0, 0, 1, 1);
                ctx.fillStyle = "rgba(0, 0, 0, 0)";
                ctx.fillStyle = cssColor;
                ctx.fillRect(0, 0, 1, 1);
                const data = ctx.getImageData(0, 0, 1, 1).data;
                return [data[0], data[1], data[2], data[3] / 255];
              };
              const composite = (fg, bg) => {
                const a = fg[3] + bg[3] * (1 - fg[3]);
                if (a <= 0) {
                  return [255, 255, 255, 1];
                }
                return [
                  (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
                  (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
                  (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
                  a,
                ];
              };
              const lum = ([r, g, b]) => {
                const ch = (v) => {
                  const c = v / 255;
                  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
                };
                return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
              };
              let scheme = getComputedStyle(document.documentElement).colorScheme;
              if (!scheme || scheme === "normal") {
                scheme = document.querySelector('meta[name="color-scheme"]')?.getAttribute("content") ?? "";
              }
              const tokens = scheme.toLowerCase().split(/\s+/);
              const isDarkCanvas = tokens.includes("dark") && (currentTheme === "dark" || !tokens.includes("light"));
              let bg = isDarkCanvas ? [18, 18, 18, 1] : [255, 255, 255, 1];
              const layers = [];
              let cur = isInset ? el : el.parentElement;
              let hasImageBg = false;
              while (cur && cur.nodeType === 1) {
                const cStyle = getComputedStyle(cur);
                if (cStyle.backgroundImage && cStyle.backgroundImage !== "none") {
                  hasImageBg = true;
                  break;
                }
                const layer = parseRgba(cStyle.backgroundColor);
                if (layer[3] > 0) {
                  layers.push(layer);
                  if (layer[3] >= 1) {
                    break;
                  }
                }
                cur = cur.parentElement;
              }
              if (!hasImageBg) {
                for (let i = layers.length - 1; i >= 0; i -= 1) {
                  bg = composite(layers[i], bg);
                }
                const fg = composite(parseRgba(m[1].trim()), bg);
                const l1 = lum(fg);
                const l2 = lum(bg);
                const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                maxShadowContrast = maxShadowContrast === null ? ratio : Math.max(maxShadowContrast, ratio);
              }
            }
          }
        }
      }

      let clippedBy = null;
      let parent = el.parentElement;
      const pad = Math.max(hasOutline ? Math.max(0, outlineWidth + outlineOffset) : 0, shadowPad);
      while (parent && parent !== document.body) {
        const pStyle = getComputedStyle(parent);
        if (
          ["hidden", "clip"].includes(pStyle.overflow) ||
          ["hidden", "clip"].includes(pStyle.overflowX) ||
          ["hidden", "clip"].includes(pStyle.overflowY)
        ) {
          const pRect = parent.getBoundingClientRect();
          if (
            rect.left - pad < pRect.left - 0.5 ||
            rect.right + pad > pRect.right + 0.5 ||
            rect.top - pad < pRect.top - 0.5 ||
            rect.bottom + pad > pRect.bottom + 0.5
          ) {
            clippedBy = parent.id ? `#${parent.id}` : parent.tagName.toLowerCase();
            break;
          }
        }
        parent = parent.parentElement;
      }

      return { selector, hasOutline, hasShadow, clippedBy, outlineContrast, maxShadowContrast };
    }, theme);
    if (!info) {
      break;
    }
    // Report each selector once, but keep probing: controls that share one, such as toolbar
    // buttons, are often followed by different ones.
    if (reported.has(info.selector)) {
      continue;
    }
    const bestContrast =
      info.outlineContrast !== null && info.maxShadowContrast !== null
        ? Math.max(info.outlineContrast, info.maxShadowContrast)
        : (info.outlineContrast ?? info.maxShadowContrast);
    const hasIndependentShadow = info.hasShadow && (info.maxShadowContrast === null || info.maxShadowContrast >= 3.0);
    if (!info.hasOutline && !info.hasShadow) {
      reported.add(info.selector);
      focusIssues.push({ selector: info.selector, issue: "no visible :focus-visible outline or ring" });
    } else if (info.clippedBy) {
      reported.add(info.selector);
      focusIssues.push({ selector: info.selector, issue: `focus ring clipped by ${info.clippedBy}` });
    } else if (bestContrast !== null && bestContrast < 3.0 && !hasIndependentShadow) {
      reported.add(info.selector);
      focusIssues.push({
        selector: info.selector,
        issue: `focus indicator contrast ${Math.round(bestContrast * 100) / 100}:1 < 3:1`,
      });
    }
  }
  return focusIssues;
};

const waitForAssets = async (page, ms) => {
  await page.evaluate(async (timeout) => {
    const pending = [...document.images].filter((img) => !img.complete);
    // Offscreen lazy images may never start while the viewport stays at the top.
    const lazy = pending.filter((img) => img.loading === "lazy");
    for (const img of lazy) {
      img.loading = "eager";
    }
    let timer;
    try {
      const loaded = pending.map(
        (img) =>
          new Promise((resolve) => {
            if (img.complete) {
              resolve();
              return;
            }
            img.addEventListener("load", resolve, { once: true });
            img.addEventListener("error", resolve, { once: true });
          }),
      );
      await Promise.race([
        Promise.all([document.fonts?.ready, ...loaded]),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Timed out waiting for page fonts and images")), timeout);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      for (const img of lazy) {
        img.loading = "lazy";
      }
    }
  }, timeoutMs);
  if (ms > 0) {
    await page.waitForTimeout(ms);
  }
};

// Steps down the page half a viewport at a time, up to its starting height, so scroll-triggered reveals
// and lazy sections run, then returns to the top and lets finite animations and transitions end. A
// full-page screenshot never scrolls, so without this pass revealed content stays blank in the image and
// hidden from the audit. Only the window scrolls: a page that scrolls an inner element is not revealed.
const MAX_SCROLL_STEPS = 120;
const SCROLL_STEP_PAUSE_MS = 60;
const MAX_SETTLE_MS = 3000;
const scrollThrough = async (page) => {
  await page.evaluate(
    async ({ maxSteps, pauseMs, maxSettleMs }) => {
      const pause = () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, pauseMs)));
        });
      const root = document.scrollingElement ?? document.documentElement;
      // "instant" overrides a page's scroll-behavior: smooth, which would leave each jump mid-animation.
      const jump = (top) => window.scrollTo({ top, behavior: "instant" });
      // Half-viewport steps keep an element inside an observer whose rootMargin shrinks the viewport,
      // and stopping at the starting height keeps an endless feed from growing the capture without bound.
      const end = root.scrollHeight;
      const stride = Math.max(1, Math.floor(window.innerHeight / 2));
      for (let step = 0, y = 0; step < maxSteps && y < end; step += 1, y += stride) {
        jump(y);
        // oxlint-disable-next-line no-await-in-loop -- each position must render before the next.
        await pause();
      }
      jump(end);
      await pause();
      jump(0);
      await pause();
      // Infinite and scroll-driven animations have no finite end, so only time-based ones are awaited.
      const finite = document.getAnimations().filter((animation) => {
        const end = animation.effect?.getComputedTiming().endTime;
        return typeof end === "number" && Number.isFinite(end);
      });
      let timer;
      await Promise.race([
        Promise.all(finite.map((animation) => animation.finished.catch(() => {}))),
        new Promise((resolve) => {
          timer = setTimeout(resolve, maxSettleMs);
        }),
      ]);
      clearTimeout(timer);
    },
    { maxSteps: MAX_SCROLL_STEPS, pauseMs: SCROLL_STEP_PAUSE_MS, maxSettleMs: MAX_SETTLE_MS },
  );
};

const renderContactSheet = async (browser, captures, outPath) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const cards = [];
  for (const capture of captures) {
    // oxlint-disable-next-line no-await-in-loop -- read PNG files sequentially to avoid fd bursts.
    const raw = await readFile(capture.screenshotPath);
    const b64 = raw.toString("base64");
    cards.push({
      label: capture.id,
      dims: `${capture.viewport.width}x${capture.viewport.height}`,
      errors: capture.errors.length,
      warnings: capture.warnings.length,
      src: `data:image/png;base64,${b64}`,
    });
  }
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #101114; color: #f1f2f4; font-family: system-ui, sans-serif; }
  h1 { font-size: 16px; font-weight: 600; margin: 0 0 16px; color: #e2e4e9; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(400px, 1fr)); gap: 20px; }
  .card { background: #16181d; border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; overflow: hidden; }
  .meta { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; font-size: 12px; border-bottom: 1px solid rgba(255,255,255,0.08); }
  .badge { padding: 2px 7px; border-radius: 999px; font-size: 11px; background: rgba(255,255,255,0.08); }
  .badge.err { background: rgba(239,68,68,0.2); color: #fca5a5; }
  .badge.ok { background: rgba(34,197,94,0.18); color: #86efac; }
  img { display: block; width: 100%; height: auto; background: #0a0b0d; }
</style>
</head>
<body>
  <h1>UI Inspection Contact Sheet</h1>
  <div class="grid">
    ${cards
      .map(
        (c) => `<div class="card">
      <div class="meta"><span><strong>${c.label}</strong> (${c.dims})</span><span class="badge ${c.errors > 0 ? "err" : "ok"}">${c.errors} err · ${c.warnings} warn</span></div>
      <img src="${c.src}" alt="${c.label}" />
    </div>`,
      )
      .join("")}
  </div>
</body>
</html>`;
  await page.setContent(html, { waitUntil: "load" });
  await page.screenshot({ path: outPath, fullPage: true });
};

const createdTempDir = !values.out;
const outDir = values.out ? path.resolve(values.out) : await mkdtemp(path.join(os.tmpdir(), "ui-inspect-"));
if (values.out) {
  await mkdir(outDir, { recursive: true });
}

const playwright = await loadPlaywright(values["browser-module"]);
const chromium = playwright.chromium ?? playwright.default?.chromium;
if (!chromium) {
  throw new Error("Loaded browser module does not export chromium");
}

const plan = [];
for (const theme of themes) {
  for (const viewport of viewports) {
    plan.push({
      id: `${theme}-${viewport.label}`,
      theme,
      contrast: "no-preference",
      viewport,
      probeFocus: viewport === viewports[viewports.length - 1],
    });
  }
  if (!values["no-contrast"]) {
    const desktop = viewports[viewports.length - 1];
    plan.push({
      id: `${theme}-high-contrast-${desktop.label}`,
      theme,
      contrast: "more",
      viewport: desktop,
      probeFocus: false,
    });
  }
}
if (!viewports.some((v) => v.width <= 320)) {
  plan.push({
    id: `${themes[0]}-reflow-320x640`,
    theme: themes[0],
    contrast: "no-preference",
    viewport: { width: 320, height: 640, label: "320x640" },
    probeFocus: false,
  });
}

let browser;
try {
  const launchOpts = { headless: true };
  if (values.channel) {
    launchOpts.channel = values.channel;
  }
  browser = await chromium.launch(launchOpts);
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);

  const captures = [];
  for (const step of plan) {
    const runtimeErrors = [];
    const onPageError = (err) => runtimeErrors.push(`pageerror: ${err.message}`);
    const onConsole = (msg) => {
      if (msg.type() === "error") {
        runtimeErrors.push(`console.error: ${msg.text()}`);
      }
    };
    page.on("pageerror", onPageError);
    page.on("console", onConsole);

    // oxlint-disable-next-line no-await-in-loop -- sequential captures reuse one page cleanly.
    await page.setViewportSize({ width: step.viewport.width, height: step.viewport.height });
    // oxlint-disable-next-line no-await-in-loop
    await page.emulateMedia({ colorScheme: step.theme, contrast: step.contrast });
    // oxlint-disable-next-line no-await-in-loop
    await page.goto(targetUrl, { waitUntil: "load", timeout: timeoutMs });
    if (values["full-page"]) {
      // Wait first, so sections a page renders after load exist before the scroll pass visits them; the
      // asset wait after it covers images that scrolling introduces.
      // oxlint-disable-next-line no-await-in-loop
      await page.waitForTimeout(waitMs);
      // oxlint-disable-next-line no-await-in-loop
      await scrollThrough(page);
      // oxlint-disable-next-line no-await-in-loop
      await waitForAssets(page, 0);
    } else {
      // oxlint-disable-next-line no-await-in-loop
      await waitForAssets(page, waitMs);
    }

    // oxlint-disable-next-line no-await-in-loop
    const audit = await page.evaluate(inPageAudit, {
      theme: step.theme,
      contrast: step.contrast,
      viewportWidth: step.viewport.width,
      themeAttrName: themeAttr,
    });
    const focusIssues = step.probeFocus ? await probeFocus(page, step.theme) : []; // oxlint-disable-line no-await-in-loop

    const screenshotName = `${step.id}.png`;
    const screenshotPath = path.join(outDir, screenshotName);
    // oxlint-disable-next-line no-await-in-loop
    await page.screenshot({ path: screenshotPath, fullPage: Boolean(values["full-page"]) });

    page.off("pageerror", onPageError);
    page.off("console", onConsole);

    const errors = [];
    const warnings = [];
    for (const msg of runtimeErrors) {
      errors.push({ type: "runtime", detail: msg });
    }
    if (audit.overflowPx > 1) {
      errors.push({
        type: "overflow",
        detail: `horizontal overflow of ${audit.overflowPx}px`,
        elements: audit.overflowingElements,
      });
    }
    for (const item of audit.smallText) {
      errors.push({ type: "small-text", detail: `${item.selector} (${item.fontSize}px): "${item.sample}"` });
    }
    for (const item of audit.contrastFailures) {
      errors.push({
        type: "contrast",
        detail: `${item.selector} ratio ${item.ratio}:1 < ${item.minimum}:1 (${item.fontSize}px): "${item.sample}"`,
      });
    }
    for (const item of audit.missingNames) {
      errors.push({ type: "missing-name", detail: `${item.selector} (${item.tag}) has no accessible name` });
    }
    for (const item of audit.borderContrastFailures ?? []) {
      errors.push({
        type: "border-contrast",
        detail: `${item.selector} boundary contrast ${item.ratio}:1 < 3:1`,
      });
    }
    for (const item of audit.brokenImages ?? []) {
      errors.push({ type: "broken-image", detail: `${item.selector} failed to load (${item.src || "empty src"})` });
    }
    for (const item of focusIssues) {
      errors.push({ type: "focus", detail: `${item.selector}: ${item.issue}` });
    }
    for (const item of audit.smallTargets) {
      const target = item.severity === "error" ? errors : warnings;
      target.push({
        type: "target-size",
        detail: `${item.selector} is ${item.width}x${item.height}px`,
      });
    }
    for (const item of audit.unmeasuredContrast) {
      warnings.push({
        type: "contrast-unmeasured",
        detail: `${item.selector} sits over a background image; check its contrast in the screenshot: "${item.sample}"`,
      });
    }
    for (const font of audit.unloadedDeclaredFonts) {
      warnings.push({
        type: "font-not-loaded",
        detail: `"${font}" is absent from loaded web fonts. Check the rendered face for a system font or fallback.`,
      });
    }
    for (const item of audit.clippedText ?? []) {
      warnings.push({
        type: "clipped-text",
        detail: `${item.selector} clips overflowing text: "${item.sample}"`,
      });
    }

    captures.push({
      id: step.id,
      theme: step.theme,
      contrast: step.contrast,
      viewport: step.viewport,
      screenshot: screenshotName,
      screenshotPath,
      loadedFonts: audit.loadedFonts,
      rootBgLuminance: audit.rootBgLuminance,
      rootTextLuminance: audit.rootTextLuminance,
      errors,
      warnings,
    });
  }

  const desktopViewport = viewports[viewports.length - 1];
  const lightDesktop = captures.find(
    (c) => c.theme === "light" && c.contrast === "no-preference" && c.viewport.label === desktopViewport.label,
  );
  const darkDesktop = captures.find(
    (c) => c.theme === "dark" && c.contrast === "no-preference" && c.viewport.label === desktopViewport.label,
  );
  if (
    lightDesktop &&
    darkDesktop &&
    typeof lightDesktop.rootBgLuminance === "number" &&
    typeof darkDesktop.rootBgLuminance === "number" &&
    typeof lightDesktop.rootTextLuminance === "number" &&
    typeof darkDesktop.rootTextLuminance === "number" &&
    Math.abs(lightDesktop.rootBgLuminance - darkDesktop.rootBgLuminance) < 0.05 &&
    Math.abs(lightDesktop.rootTextLuminance - darkDesktop.rootTextLuminance) < 0.05
  ) {
    darkDesktop.warnings.push({
      type: "theme-unchanged",
      detail: "dark capture rendered the same root background and text luminance as light; confirm dark-mode styling",
    });
  }

  let contactSheetFile = null;
  if (!values["no-sheet"] && captures.length > 0) {
    contactSheetFile = "contact-sheet.png";
    await renderContactSheet(browser, captures, path.join(outDir, contactSheetFile));
  }

  const totalErrors = captures.reduce((sum, c) => sum + c.errors.length, 0);
  const totalWarnings = captures.reduce((sum, c) => sum + c.warnings.length, 0);
  const report = {
    target: targetUrl,
    outDir,
    contactSheet: contactSheetFile,
    summary: {
      captures: captures.length,
      errors: totalErrors,
      warnings: totalWarnings,
    },
    captures: captures.map(
      ({ screenshotPath: _omit, rootBgLuminance: _bgLum, rootTextLuminance: _txLum, ...rest }) => rest,
    ),
  };

  await writeFile(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(`Inspected ${targetUrl} -> ${outDir}`);
  console.log(`Report: ${path.join(outDir, "report.json")}`);
  if (contactSheetFile) {
    console.log(`Contact sheet: ${path.join(outDir, contactSheetFile)}`);
  }
  console.log(`Summary: ${captures.length} captures, ${totalErrors} errors, ${totalWarnings} warnings`);
  for (const capture of captures) {
    for (const err of capture.errors.slice(0, 3)) {
      console.log(`  [error:${capture.id}] ${err.type}: ${err.detail}`);
    }
  }

  if (values["fail-on-issues"] && totalErrors > 0) {
    process.exitCode = 1;
  }
} catch (error) {
  if (createdTempDir) {
    await rm(outDir, { recursive: true, force: true });
  }
  throw error;
} finally {
  if (browser) {
    await browser.close();
  }
}
