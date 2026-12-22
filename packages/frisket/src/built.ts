import path from "node:path";

import { builtNotices as builtNoticesWith } from "./core/built.ts";
import type { Source } from "./core/stylesheet.ts";
import type { Inside } from "./trim.ts";

export { addBuilt, type Built, keepName } from "./core/built.ts";

/**
 * A notice for each start of a class name the project builds at runtime whose classes, in a `css()`
 * stylesheet, lost rules: `found` holds each source's classes found, `inside` the names `keep` keeps
 * everything inside of, and files are named relative to `cwd`.
 */
export function builtNotices(
  built: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>,
  sources: readonly Source[],
  found: ReadonlyMap<Source, ReadonlySet<string>>,
  inside: Inside | undefined,
  cwd: string,
): string[] {
  return builtNoticesWith(built, sources, found, inside, cwd, path);
}
