// The sites import the release tools. Keep the benchmark runners out of their module graph.
export { attributeBytes, type SourceSize } from "./size-attribution.ts";
export { BUNDLER, bundleConsumer } from "./bundle.ts";

/** Bundle each ordered prefix and complete combination once, even when fixtures overlap. */
export function importSets(combinations: readonly (readonly string[])[]): string[][] {
  const unique = new Map<string, string[]>();
  for (const names of combinations) {
    if (names.length > 1) {
      const prefix = names.slice(0, -1);
      unique.set(JSON.stringify(prefix), prefix);
      unique.set(JSON.stringify(names), [...names]);
    }
  }
  return [...unique.values()];
}
