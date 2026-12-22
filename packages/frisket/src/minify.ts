/** The line a build reports when the project has not installed `lightningcss`. */
export const NOT_MINIFIED =
  "the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.";

import { MINIFIED_NAME, type Minify } from "./core/build.ts";
import type { RawMap } from "./core/sourcemap.ts";

type Transform = (options: {
  filename: string;
  code: Uint8Array;
  minify: boolean;
  sourceMap?: boolean;
  inputSourceMap?: string;
}) => { code: Uint8Array; map?: Uint8Array | null | void };

/**
 * Minifies `css` with the project's `lightningcss`, an optional peer. Without it, returns `css` as
 * given, with the notice a build reports. Fails on CSS that Lightning CSS cannot parse, rather than
 * writing a stylesheet it recovered from by dropping rules. Given the map of `css`, it returns the
 * map of what it wrote, chained through it, which names `css` itself as `frisket.css`.
 */
export async function minify(
  css: string,
  map?: RawMap,
  load: () => Promise<{ transform: Transform }> = () => import("lightningcss"),
): ReturnType<Minify> {
  let transform: Transform;

  try {
    ({ transform } = await load());
  } catch (error) {
    if (isMissing(error)) {
      return { css, notice: NOT_MINIFIED };
    }
    throw new Error(`cannot load lightningcss: ${messageOf(error)}`, { cause: error });
  }

  try {
    const result = transform({
      filename: MINIFIED_NAME,
      code: new TextEncoder().encode(css),
      minify: true,
      ...(map !== undefined && {
        sourceMap: true,
        inputSourceMap: JSON.stringify({ version: 3, names: [], ...map }),
      }),
    });
    const decoder = new TextDecoder();
    const written =
      map === undefined || result.map === undefined || result.map === null
        ? undefined
        : (JSON.parse(decoder.decode(result.map)) as {
            sources: string[];
            sourcesContent?: (string | null)[];
            mappings: string;
          });

    return {
      css: decoder.decode(result.code),
      notice: undefined,
      map:
        written === undefined
          ? undefined
          : {
              sources: written.sources.map((name) => givenName(name, map!.sources)),
              sourcesContent: written.sources.map((_, index) => written.sourcesContent?.[index] ?? ""),
              mappings: written.mappings,
            },
    };
  } catch (error) {
    throw new Error(`lightningcss cannot minify the stylesheet: ${messageOf(error)}`, { cause: error });
  }
}

/* The name the input map gave a source Lightning CSS wrote back: it drops an absolute path's
   leading `/`, so `/home/me/app.css` comes back as `home/me/app.css`, which a map then resolves
   from the folder it sits in. A Windows path, which starts with its drive, comes back as given. */
function givenName(name: string, given: readonly string[]): string {
  return given.includes(name) ? name : (given.find((source) => source === `/${name}`) ?? name);
}

// Only `lightningcss` itself missing: a module it fails to load, such as its native binary, is an error.
function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND" &&
    /['"]lightningcss['"]/.test(error.message)
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
