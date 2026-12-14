// The route announcer: a polite live region that reads the new page's title to screen readers after each page
// change, and stays silent for the first page, which the screen reader announces itself.
import { expect, test } from "@playwright/test";

import { servers } from "./helpers";

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;

  test.describe(`announcer, ${label}`, () => {
    test("is empty after the first page and reads the title after a navigation", async ({ page }) => {
      const announcer = page.locator("[aria-live=polite]");
      await page.goto(`${origin}/app/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await expect(announcer).toHaveCount(1);
      await expect(announcer).toHaveText("");

      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      await expect(announcer).toHaveText("Users · Router playground");
      expect(await page.title()).toBe("Users · Router playground");

      await page.locator("#link-settings").click();
      await expect(page.locator("#title")).toHaveText("Settings");
      await expect(announcer).toHaveText("Settings · Router playground");
    });
  });
}
