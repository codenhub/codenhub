// The playground's page shapes: a modal over the page it opened from, a group's layout, a named outlet, and a
// route's pending component.
import { expect, test } from "@playwright/test";

import { holdData, isSameDocument, markDocument, releaseData, routerCalls, servers } from "./helpers";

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

    test("shows a route's pending component while its load runs", async ({ page }) => {
      await page.goto(`${app}/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await holdData(page);
      await page.locator("#link-data").click();
      await expect(page.locator("#data-pending")).toHaveText("Loading the data…");
      await releaseData(page);
      await expect(page.locator("#data-value")).toHaveText("The data of 1");
      await expect(page.locator("#data-pending")).toHaveCount(0);
    });
  });
}
