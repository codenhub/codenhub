import type { ErrorFeedback } from "../types";
import { MODULE_LOAD_FAILED } from "./browser-feedback";

const browserErrorPatternDefinitions: readonly (readonly [RegExp, ErrorFeedback])[] = [
  [
    // Anchored to the whole message each engine produces for a failed fetch, so unrelated text
    // such as "Config load failed" is not classified as a network failure. A CORS block and a
    // dropped response produce it too, after the server ran the request, so the message does not
    // claim the server was never reached.
    /^(?:failed to fetch|load failed|networkerror when attempting to fetch resource)\.?$/i,
    {
      // Distinct from error.browser.network so one translation key never has to cover both the
      // DOMException name match and this heuristic message match.
      message:
        "We couldn't complete the request to the server. Check your internet connection, then check whether it went through before trying again.",
      messageKey: "error.browser.requestFailed",
      source: "browser.network",
    },
  ] as const,
  [
    // What Chromium and Firefox report for a failed `import()`, followed by the module URL. The
    // browser suite asserts each engine's wording.
    /^(?:failed to fetch|error loading) dynamically imported module\b/i,
    MODULE_LOAD_FAILED,
  ] as const,
  [
    // What WebKit reports for a failed `import()`; it names no URL, so the whole message is matched.
    /^importing a module script failed\.?$/i,
    MODULE_LOAD_FAILED,
  ] as const,
];

/**
 * Read-only heuristic pattern mappings for common browser and Web API errors.
 *
 * Identifies a failed fetch by the whole message each browser engine produces for one, and a
 * failed dynamic import by the message Chromium, Firefox, or WebKit produces.
 */
export const browserErrorPatterns: readonly (readonly [RegExp, Readonly<ErrorFeedback>])[] = Object.freeze(
  browserErrorPatternDefinitions.map(([pattern, feedback]) =>
    Object.freeze([Object.freeze(pattern) as RegExp, Object.freeze({ ...feedback })] as const),
  ),
);
