import { defineConfig } from "tsdown";

// The `workerd` entry imports `./argon2.wasm`, which stays an import for the Worker's bundler to load as a
// module, so the file is copied beside the built entries rather than bundled. A hidden map adds no
// `sourceMappingURL` comment to the published code; it lets the release size measurement attribute bytes
// to source files (docs/specs/packages-lifecycle.md, "Bundle size").
export default defineConfig({
  entry: ["src/index.ts", "src/node.ts", "src/workerd.ts"],
  format: "esm",
  dts: true,
  clean: true,
  unbundle: true,
  fixedExtension: false,
  sourcemap: "hidden",
  tsconfig: "tsconfig.src.json",
  external: [/\.wasm$/],
  copy: [{ from: "src/argon2.wasm", to: "dist" }],
});
