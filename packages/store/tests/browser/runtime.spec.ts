import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";

import { scenarios } from "../scenarios";

interface ScenarioWindow {
  driverNames: string[];
  scenarioNames: string[];
  runScenario(driverName: string, name: string): Promise<string>;
  fillLocalStorage(): Promise<string>;
  openUpgraded(version: number, withEntries: boolean): Promise<unknown>;
  openHeld(): Promise<string>;
  yieldToOthers(): Promise<string>;
}

const DRIVERS = ["memory", "localStorage", "sessionStorage", "indexedDb"];

// One context per worker keeps browser start-up cost down; each scenario empties the storage it uses.
const test = base.extend<Record<string, unknown>, { sharedContext: BrowserContext }>({
  sharedContext: [
    async ({ browser }, use) => {
      const context = await browser.newContext();
      await use(context);
      await context.close();
    },
    { scope: "worker" },
  ],
  page: async ({ sharedContext }, use) => {
    const page = await sharedContext.newPage();
    await use(page);
    await page.close();
  },
});

async function load(page: Page): Promise<void> {
  await page.goto("/tests/browser/");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
}

test("the page offers every driver and scenario", async ({ page }) => {
  await load(page);
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).driverNames)).toEqual(DRIVERS);
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).scenarioNames)).toEqual(
    Object.keys(scenarios),
  );
});

test("a write larger than localStorage's quota rejects with store.quota_exceeded", async ({ page }) => {
  await load(page);
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).fillLocalStorage())).toBe(
    "store.quota_exceeded",
  );
});

for (const [label, withEntries, earlier] of [
  ["with the object store 0.1.0 created", true, 7],
  ["without its object stores", false, null],
] as const) {
  test(`indexedDb opens a database another context upgraded to version 3 ${label}`, async ({ page }) => {
    await load(page);
    expect(
      await page.evaluate(([entries]) => (globalThis as unknown as ScenarioWindow).openUpgraded(3, entries), [
        withEntries,
      ] as const),
    ).toEqual([1, earlier]);
  });
}

test("indexedDb rejects calls while other code holds the database open, and works once it closes", async ({ page }) => {
  await load(page);
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).openHeld())).toBe(
    "store.write_failed,store.read_failed,1",
  );
});

test("indexedDb closes its connection when other code deletes or upgrades the database, then reopens it", async ({
  page,
}) => {
  await load(page);
  expect(await page.evaluate(() => (globalThis as unknown as ScenarioWindow).yieldToOthers())).toBe(
    "deleted,undefined,upgraded,2",
  );
});

for (const driver of DRIVERS) {
  for (const name of Object.keys(scenarios)) {
    test(`${driver}: ${name}`, async ({ page }) => {
      await load(page);
      expect(
        await page.evaluate(
          ([driverName, scenario]) => (globalThis as unknown as ScenarioWindow).runScenario(driverName, scenario),
          [driver, name] as const,
        ),
      ).toBe("ok");
    });
  }
}
