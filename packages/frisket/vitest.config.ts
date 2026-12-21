import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Some tests spawn the command or start a Vite server. Alone they finish
    // well inside Vitest's five-second default, but a whole-workspace run shares
    // the machine with every other package's tests, which pushes one past it,
    // most often on Windows. A hang still fails, only later.
    testTimeout: 15_000,
    /* The report covers the code the package ships: not the build in `dist/`
       or the `demo/` site, which only run what `src/` holds, nor the tests'
       helpers or the breakage benchmark, which no consumer runs. */
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/test-utils.ts", "src/breakage/**"],
    },
  },
});
