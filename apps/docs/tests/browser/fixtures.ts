import { test as base, type BrowserContext } from "@playwright/test";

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
  // A freshly launched Firefox on Windows can take over 30 seconds to load and close its
  // first pages (#1125), so each worker loads one page before its tests, under its own limit.
  warmBrowser: [
    async ({ browser }, use, workerInfo) => {
      const context = await browser.newContext({ baseURL: workerInfo.project.use.baseURL });
      const page = await context.newPage();
      await page.goto("/oidc/reference/provider/");
      await context.close();
      await use();
    },
    { scope: "worker", auto: true, timeout: 120_000 },
  ],
});

export { expect } from "@playwright/test";
