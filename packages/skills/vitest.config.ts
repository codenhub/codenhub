import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Browser suites run under Playwright through `test:browser`.
    // Eval fixtures are projects an agent works on; their tests use node:test and run inside each fixture.
    exclude: [...configDefaults.exclude, "evals/**", "tests/browser/**"],
  },
});
