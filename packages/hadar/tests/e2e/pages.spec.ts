// The playground's page shapes: a modal over the page it opened from, a group's layout, a named outlet, and a
// route's pending component.
import { expect, test, type Page } from "@playwright/test";

import { HELD, holdData, isSameDocument, markDocument, releaseData, routerCalls, servers } from "./helpers";

// Observe the DOM in the page. Polling from the test can miss a flash or part of the time a skeleton was visible.
const watchSkeleton = async (page: Page) => {
  // Home is visible before the provider starts intercepting clicks.
  await page.waitForFunction(() => window.playgroundRouter !== undefined);
  return page.evaluateHandle(() => {
    const times: number[] = [];
    const observer = new MutationObserver((changes) => {
      for (const { addedNodes, removedNodes } of changes) {
        for (const node of [...addedNodes, ...removedNodes]) {
          if (node instanceof Element && node.id === "data-pending") {
            times.push(performance.now());
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return times;
  });
};

for (const { port, label } of servers) {
  const app = `http://localhost:${port}/app`;

  test.describe(`pages, ${label}`, () => {
    test("opens a modal over the gallery, keeps the gallery's data, and closes it on Back", async ({ page }) => {
      await page.goto(`${app}/photos`);
      await expect(page.locator("#title")).toHaveText("Photos");
      await markDocument(page);
      // StrictMode starts the router twice in development, which runs the first page's load twice in some runs:
      // wait until the page shows the last of them.
      await page.waitForFunction(() => window.playgroundRouter !== undefined);
      const galleryLoads = async (): Promise<string> =>
        String((await routerCalls(page)).filter((call) => call === "load /photos").length);
      await expect
        .poll(async () => (await page.locator("#gallery-loads").textContent()) === (await galleryLoads()))
        .toBe(true);
      const loads = await galleryLoads();

      await page.locator("#photo-harbor").click();
      await expect(page.getByRole("dialog")).toContainText("Photo harbor");
      await expect(page).toHaveURL(`${app}/photos/harbor`);
      await expect(page.locator("#title")).toHaveText("Photos");
      await expect(page.locator("#gallery-loads")).toHaveText(loads);

      await page.locator("#close-photo").click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(`${app}/photos`);
      await expect(page.locator("#gallery-loads")).toHaveText(loads);
      expect(await isSameDocument(page)).toBe(true);
    });

    test("returns keyboard focus to the link that opened the modal on Back", async ({ page }) => {
      await page.goto(`${app}/photos`);
      const opener = page.locator("#photo-harbor");
      await page.waitForFunction(() => window.playgroundRouter !== undefined);
      // Wait out StrictMode's second router start, as the test above does, so Enter reaches the running router.
      await expect
        .poll(async () => {
          const loads = (await routerCalls(page)).filter((call) => call === "load /photos").length;
          return (await page.locator("#gallery-loads").textContent()) === String(loads);
        })
        .toBe(true);
      // Focused directly rather than by Tab, whose order in WebKit skips plain links and is what this test is not about.
      await opener.focus();
      await expect(opener).toBeFocused();
      await page.keyboard.press("Enter");
      await page.locator("#close-photo").focus();
      await page.goBack();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(opener).toBeFocused();
    });

    test("opens a modal's address on its own as a page", async ({ page }) => {
      await page.goto(`${app}/photos/dunes`);
      await expect(page.locator("#title")).toHaveText("Photo dunes");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });

    test("renders a group's layout without a path segment of its own", async ({ page }) => {
      await page.goto(`${app}/settings`);
      await expect(page.locator("#title")).toHaveText("Settings");
      await expect(page.locator("#account")).toHaveText("Account since 2020");
    });

    test("fills a named outlet from the deepest route that provides it", async ({ page }) => {
      await page.goto(`${app}/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await expect(page.locator("#sidebar")).toBeEmpty();
      await page.locator("#link-users").click();
      await expect(page.locator("#sidebar-users")).toHaveText("3 users");
      await page.locator("#users a", { hasText: "ada" }).click();
      await expect(page.locator("#user")).toHaveText("ada");
      await expect(page.locator("#sidebar-users")).toHaveText("3 users");
    });

    test("skips the skeleton for a fast load", async ({ page }) => {
      await page.goto(`${app}/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await holdData(page);
      const times = await watchSkeleton(page);
      await page.evaluate(() => {
        document.querySelector<HTMLElement>("#link-data")?.click();
        setTimeout(() => window.releaseData?.(), 80);
      });
      await expect(page.locator("#data-value")).toHaveText("The data of 1");
      expect(await times.jsonValue()).toEqual([]);
    });

    test("keeps a slow route's skeleton visible for the minimum even when its load finishes", async ({ page }) => {
      await page.goto(`${app}/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await holdData(page);
      const times = await watchSkeleton(page);
      await page.locator("#link-data").click(HELD);
      await expect(page.locator("#data-pending")).toHaveText("Loading the data…");
      await releaseData(page);
      await expect(page.locator("#data-value")).toHaveText("The data of 1");
      await expect(page.locator("#data-pending")).toHaveCount(0);
      const changes = await times.jsonValue();
      expect(changes).toHaveLength(2);
      // The minimum counts from the commit. The observer records the skeleton's insertion only after the rest of
      // that commit has run, up to 10 ms later on a loaded runner, so the insertion is timed from the skeleton itself.
      const shownAt = await page.evaluate(() => window.dataPendingShownAt);
      expect(Number(changes[1]) - Number(shownAt)).toBeGreaterThanOrEqual(400);
    });
  });
}
