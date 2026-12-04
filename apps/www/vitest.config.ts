import { configDefaults, defineConfig } from "vitest/config";

// The site build deletes and rewrites `.codenhub-published`, which
// `src/lib/catalog.ts` imports `releases.json` from. A unit test that loads the
// catalog while that file is missing or half written fails to import (#710),
// so the build runs in a later group, after every other test has finished.
const buildTests = ["src/icons-build.test.ts"];

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: { name: "unit", exclude: [...configDefaults.exclude, ...buildTests] },
      },
      {
        extends: true,
        test: { name: "build", include: buildTests, sequence: { groupOrder: 1 } },
      },
    ],
  },
});
