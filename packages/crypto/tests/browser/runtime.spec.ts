import { test as base, expect, type BrowserContext } from "@playwright/test";

import { scenarios } from "../scenarios";

/*
 * Each scenario runs in the page against the built default entry, which compiles the WebAssembly core
 * from the bytes it carries, on the engine's own WebAssembly and `String.prototype.normalize`.
 *
 * No test reads anything an earlier one left in the context, so the context is shared per worker and
 * each test takes a fresh page, as docs/specs/tests.md recommends.
 */
const test = base.extend<Record<string, unknown>, { sharedContext: BrowserContext }>({
  page: async ({ sharedContext }, use) => {
    const page = await sharedContext.newPage();
    await use(page);
    await page.close();
  },
  sharedContext: [
    async ({ browser }, use) => {
      const context = await browser.newContext();
      await use(context);
      await context.close();
    },
    { scope: "worker" },
  ],
});

interface ScenarioWindow {
  scenarioNames: string[];
  runScenario: (name: string) => Promise<string>;
}

test("the page offers every scenario", async ({ page }) => {
  await page.goto("/tests/browser/");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).scenarioNames)).toEqual(
    Object.keys(scenarios),
  );
});

for (const name of Object.keys(scenarios)) {
  test(name, async ({ page }) => {
    await page.goto("/tests/browser/");
    await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
    expect(
      await page.evaluate((scenario) => (globalThis as unknown as ScenarioWindow).runScenario(scenario), name),
    ).toBe("ok");
  });
}
