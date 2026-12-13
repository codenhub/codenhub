import { defineConfig, devices } from "@playwright/test";

// `hub test:browser` sets PLAYWRIGHT_WORKERS to this package's share of the machine's browsers; see
// the worker comment in `packages/jwt/playwright.config.ts`.
const DEFAULT_WORKERS = 2;

/**
 * Reads the worker count from `PLAYWRIGHT_WORKERS`, refusing anything but a positive integer, since
 * Playwright runs no worker for the NaN that `Number` makes of other text.
 */
function readWorkers(): number {
  const given = process.env.PLAYWRIGHT_WORKERS;
  if (given === undefined || given === "") {
    return DEFAULT_WORKERS;
  }
  const count = Number(given);
  if (!Number.isInteger(count) || count < 1) {
    throw new TypeError(`PLAYWRIGHT_WORKERS must be a positive integer, received "${given}"`);
  }
  return count;
}

// The suite runs bundled skill scripts, which launch Chromium themselves. CI selects projects by
// engine name, so Firefox and WebKit projects exist and their tests skip rather than go missing.
export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  workers: readWorkers(),
  reporter: "list",
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
