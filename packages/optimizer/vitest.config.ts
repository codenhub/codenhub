import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // These tests create temporary packages and run Rolldown several times.
    // They pass quickly alone but exceed Vitest's default when the workspace
    // test pool is busy, especially on Windows.
    testTimeout: 15_000,
  },
});
