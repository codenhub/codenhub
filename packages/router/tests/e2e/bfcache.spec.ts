// Leaving the app for another document and coming back with Back. A browser may restore the page from its
// back/forward cache, with its scripts' state, or load it again; either way the router must go on working.
import { expect, test, type Page } from "@playwright/test";

import { documentLoads, isSameDocument, markDocument, servers } from "./helpers";

const modes = [
  { path: "/app", label: "Navigation API" },
  { path: "/app/shim", label: "History API fallback" },
] as const;

// The History API fallback sets manual scroll restoration while it listens, and again after the cache restores it.
const listening = (page: Page): Promise<void> =>
  expect
    .poll(() => page.evaluate(() => window.navigation !== undefined || history.scrollRestoration === "manual"))
    .toBe(true);

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;

  for (const mode of modes) {
    test.describe(`back/forward cache, ${mode.label}, ${label}`, () => {
      test("keeps routing after Back from another document", async ({ page }) => {
        await page.goto(`${origin}${mode.path}/users`);
        await expect(page.locator("#title")).toHaveText("Users");
        await listening(page);
        await page.evaluate(() => {
          Object.assign(window, { restoredFromCache: false });
          addEventListener("pageshow", (event) => {
            Object.assign(window, { restoredFromCache: event.persisted });
          });
        });
        await markDocument(page);

        await page.locator("#link-outside").click();
        await expect(page.locator("#outside")).toBeVisible();
        await page.goBack();
        await expect(page.locator("#title")).toHaveText("Users");
        await expect(page).toHaveURL(`${origin}${mode.path}/users`);
        await listening(page);
        // Whether the cache was used depends on the browser; when it was, the old document is back.
        const restored = await page.evaluate(
          () => (window as unknown as { restoredFromCache?: boolean }).restoredFromCache,
        );
        test.info().annotations.push({ type: "restored from the cache", description: String(restored) });
        expect(await isSameDocument(page)).toBe(restored === true);

        await markDocument(page);
        const loads = await documentLoads(page);
        await page.locator("#users a", { hasText: "grace" }).click();
        await expect(page.locator("#user")).toHaveText("grace");
        expect(await isSameDocument(page)).toBe(true);
        expect(await documentLoads(page)).toBe(loads);
        await page.goBack();
        await expect(page.locator("#pick")).toBeVisible();
        expect(await isSameDocument(page)).toBe(true);
      });
    });
  }
}
