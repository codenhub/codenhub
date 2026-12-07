import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Some tests spawn the command or start a Vite server. Alone they finish
    // well inside Vitest's five-second default, but a whole-workspace run shares
    // the machine with every other package's tests, which pushes one past it,
    // most often on Windows. A hang still fails, only later.
    testTimeout: 15_000,
  },
});
