import { fileURLToPath } from "node:url";

import { defineConfig } from "tsdown";

import { shortPrivateNames } from "./scripts/short-private-names.mjs";

// The build script's flags set everything else. A hidden map adds no
// `sourceMappingURL` comment to the published code, and `files` keeps the map
// out of the tarball; it exists so the release size measurement can attribute
// bytes to source files (docs/specs/packages-bundle-size.md).
export default defineConfig({
  sourcemap: "hidden",
  plugins: [shortPrivateNames(fileURLToPath(new URL("./src", import.meta.url)))],
});
