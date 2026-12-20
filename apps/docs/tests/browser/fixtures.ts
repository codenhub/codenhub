import { test as base, type BrowserContext } from "@playwright/test";

/** How long a worker may take to load its first page, before its tests start. */
const WARM_TIMEOUT_MS = 120_000;

export const test = base.extend<Record<string, unknown>, { sharedContext: BrowserContext; warmBrowser: void }>({
  page: async ({ sharedContext }, use) => {
    const page = await sharedContext.newPage();
    await use(page);
    await page.close();
  },
  sharedContext: [
    async ({ browser, browserName }, use, workerInfo) => {
      const context = await browser.newContext({
        baseURL: workerInfo.project.use.baseURL,
        colorScheme: "light",
        reducedMotion: "reduce",
        permissions: browserName === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
      });
      // The shell persists appearance settings; no test inherits a previous choice.
      await context.addInitScript(() => localStorage.clear());
      await use(context);
      await context.close();
    },
    { scope: "worker" },
  ],
  // A freshly launched Firefox on Windows can take over 30 seconds to load and close the first
  // pages of a context (#1125), so each worker loads one page of the context its tests share
  // before they start, under its own limit. A separate context would leave this one cold.
  warmBrowser: [
    async ({ sharedContext }, use) => {
      const page = await sharedContext.newPage();
      // Navigation takes Playwright's own 30-second default here, not the fixture's limit.
      await page.goto("/oidc/reference/provider/", { timeout: WARM_TIMEOUT_MS });
      await page.close();
      await use();
    },
    { scope: "worker", auto: true, timeout: WARM_TIMEOUT_MS },
  ],
});

export { expect } from "@playwright/test";
