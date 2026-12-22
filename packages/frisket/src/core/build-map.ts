/* The source map of the build `buildCss` runs, apart from it, so only a route
   that writes one, the command and `build()`, carries the code: `frisket/browser`
   refuses `sourceMap` and leaves it out of its bundle. */

import type { Mapping } from "../syntax/index.ts";
import { MINIFIED_NAME } from "./build.ts";
import type { Host } from "./engine.ts";
import { slashed } from "./paths.ts";
import type { Bundled } from "./place.ts";
import {
  followNodes,
  lineOrigins,
  mapOf,
  nodeOrigins,
  type Origin,
  placedOrigins,
  type RawMap,
  shifted,
  type SourceMap,
  type Span,
  withoutSource,
} from "./sourcemap.ts";
import { type CheckedConfig, stylesheetOf } from "./stylesheet.ts";

// A node of the CSS, where it starts, with where it came from.
type MappedNode = { start: number; origin: Origin | undefined };

/** What `buildCss` maps its CSS with, step by step, as the design's "Source maps" lays out. */
export const buildMaps = {
  /** Each node of `copied`, the placed `body` with its assets' paths rewritten, with where it came from. */
  nodesOf(
    copied: string,
    body: string,
    spans: readonly Span[],
    config: CheckedConfig,
    outputs: readonly { readonly mapping: Mapping | undefined }[],
    bundled: readonly Bundled[],
  ): MappedNode[] {
    return followNodes(copied, body, nodeOrigins(body, placedOrigins(spans, originsOf(config, outputs, bundled))));
  },
  /** The map of `css`, whose nodes are `nodes`, which a minifier chains its own through. */
  mapOf,
  /** The map of `formatted`, `css` laid out one declaration to a line, whose nodes are `nodes`. */
  followed(formatted: string, css: string, nodes: readonly MappedNode[]): RawMap {
    return mapOf(
      formatted,
      followNodes(
        formatted,
        css,
        nodes.map(({ origin }) => origin),
      ),
    );
  },
  /** The map a minifier wrote, without the name it gave the CSS it was handed. */
  minified(map: RawMap): RawMap {
    return withoutSource(map, MINIFIED_NAME);
  },
  /**
   * The map as written beside `output`, a line down for the head comment: its sources named from
   * `base`'s folder, or from `base` itself when there is no output, as a browser resolves them from the map.
   */
  finished(map: RawMap, base: string, output: string | undefined, { paths }: Host): SourceMap {
    const folder = output === undefined ? base : paths.dirname(output);
    const below = shifted(map, 1);

    return {
      version: 3,
      ...(output !== undefined && { file: paths.basename(output) }),
      sources: below.sources.map((file) => slashed(paths.relative(folder, file), paths.sep)),
      sourcesContent: below.sourcesContent,
      names: [],
      mappings: below.mappings,
      x_frisket: true,
    };
  },
};

export type BuildMaps = typeof buildMaps;

/* Where each offset of each stylesheet `place` copies from comes from: a plain
   stylesheet's, through the map its trim printed; a file the bundle writes
   whole, on the same line; a preset's, from no file. */
function originsOf(
  config: CheckedConfig,
  outputs: readonly { readonly mapping: Mapping | undefined }[],
  bundled: readonly Bundled[],
): (unit: number) => ((offset: number) => Origin | undefined) | undefined {
  const sources = config.sources.length;
  const each = new Map<number, ((offset: number) => Origin | undefined) | undefined>();

  return (unit) => {
    if (unit < 0) {
      return undefined;
    }
    if (!each.has(unit)) {
      if (unit < sources) {
        const sheet = stylesheetOf(config.sources[unit]!);
        const { mapping } = outputs[unit]!;

        each.set(
          unit,
          sheet === undefined || mapping === undefined
            ? undefined
            : (offset) => ({ file: sheet.file, text: mapping.text, ...mapping.original(offset) }),
        );
      } else {
        const { file, css, written } = bundled[unit - sources]!;

        each.set(unit, lineOrigins(file, css, written));
      }
    }

    return each.get(unit);
  };
}
