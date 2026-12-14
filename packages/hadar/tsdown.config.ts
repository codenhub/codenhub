import { defineConfig } from "tsdown";

// One output file per source module, so the core and the React entry share code without a chunk, and a
// bundler drops what an application does not import. A hidden map adds no `sourceMappingURL` comment to
// the published code; it lets the release size measurement attribute bytes to source files
// (docs/specs/packages-bundle-size.md).
export default defineConfig({
  entry: ["src/index.ts", "src/react.ts", "src/testing.ts", "src/history.ts", "src/server.ts", "src/devtools.ts"],
  format: "esm",
  dts: true,
  clean: true,
  unbundle: true,
  fixedExtension: false,
  sourcemap: "hidden",
  tsconfig: "tsconfig.src.json",
});
