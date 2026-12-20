import { build, type Config, css, type Report } from "frisket/browser";

import { compactCss } from "./compact.ts";

// The name the stylesheet pane's text goes by, in the report and in frisket's messages.
export const STYLESHEET_PATH = "app.css";

export interface PlaygroundFile {
  readonly path: string;
  readonly text: string;
}

export interface PlaygroundState {
  readonly css: string;
  readonly files: readonly PlaygroundFile[];
  // One `keep` entry per line; `/pattern/flags` is a regular expression.
  readonly keep: string;
  readonly dropUnreferenced: boolean;
  readonly minify: boolean;
}

export interface TrimResult {
  readonly css: string;
  readonly report: Report;
  readonly notices: readonly string[];
  readonly bytesBefore: number;
  readonly bytesAfter: number;
}

const PATTERN = /^\/(.+)\/([a-z]*)$/;

export function parseKeep(text: string): (string | RegExp)[] {
  return text.split(/\r?\n/).flatMap<string | RegExp>((line, index) => {
    const entry = line.trim();

    if (entry === "") {
      return [];
    }

    const pattern = PATTERN.exec(entry);

    if (pattern === null) {
      return [entry];
    }
    try {
      return [new RegExp(pattern[1]!, pattern[2])];
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new SyntaxError(`keep, line ${index + 1}: ${entry} is not a regular expression: ${reason}`, {
        cause: error,
      });
    }
  });
}

// API: frisket 0.8 renames `sources` to `stylesheets` for the stylesheets to trim, and makes
// `dropUnreferenced` default to true. Rename the key here; `dropUnreferenced` is always passed.
export function buildConfig(state: PlaygroundState): Config {
  return {
    sources: [css(STYLESHEET_PATH, { text: state.css })],
    keep: parseKeep(state.keep),
    dropUnreferenced: state.dropUnreferenced,
  };
}

export async function trim(state: PlaygroundState): Promise<TrimResult> {
  const {
    css: trimmed,
    report,
    notices,
  } = await build(buildConfig(state), {
    files: state.files.map(({ path, text }) => ({ path: path.trim(), text })),
  });
  // Compacting both sides measures the rules frisket removed, not the layout `build()` writes.
  const before = state.minify ? compactCss(state.css) : state.css;
  const after = state.minify ? compactCss(trimmed) : trimmed;

  return { css: after, report, notices, bytesBefore: byteLength(before), bytesAfter: byteLength(after) };
}

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}
