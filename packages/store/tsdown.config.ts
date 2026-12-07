import { defineConfig } from "tsdown";

// One output file per source module, so a bundler drops every driver an application does not import. A
// hidden map adds no `sourceMappingURL` comment to the published code; it lets the release size
// measurement attribute bytes to source files (docs/specs/packages-bundle-size.md).
export default defineConfig({
  entry: ["src/index.ts", "src/node.ts"],
  format: "esm",
  dts: true,
  clean: true,
  unbundle: true,
  fixedExtension: false,
  sourcemap: "hidden",
  tsconfig: "tsconfig.src.json",
});
