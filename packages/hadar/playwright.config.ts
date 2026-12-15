import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  // Builds the hash-mode page that `file-protocol.spec.ts` opens from disk.
  globalSetup: "./dev/file-page.ts",
  fullyParallel: true,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["./tests/exit-reporter.ts"]],
  webServer: [
    {
      command: "pnpm --filter=hadar-dev dev",
      url: "http://localhost:5187/app/",
      reuseExistingServer: !process.env.CI,
      env: { ROUTER_E2E: "1" },
    },
    {
      command: "pnpm --filter=hadar-debug dev",
      url: "http://localhost:5188/app/",
      reuseExistingServer: !process.env.CI,
      env: { ROUTER_E2E: "1" },
    },
    {
      // The playground rendered on the server; only `ssr.spec.ts` uses it.
      command: "pnpm --filter=hadar-dev ssr",
      url: "http://127.0.0.1:5203/app/ssr",
      reuseExistingServer: !process.env.CI,
      env: { ROUTER_E2E: "1" },
    },
  ],
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        // WebKit's page crashes now and then on Back during a view transition (see AGENTS.md), so the main
        // playground page starts without them. The view transition test turns them back on.
        storageState: {
          cookies: [],
          origins: [5187, 5188].map((port) => ({
            origin: `http://localhost:${port}`,
            localStorage: [{ name: "hadar-playground-still", value: "1" }],
          })),
        },
      },
    },
  ],
});
