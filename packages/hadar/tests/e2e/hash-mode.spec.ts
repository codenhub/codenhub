// Hash mode: `/app/hash.html` keeps the app's path in the fragment, as `#/users/ada?tab=posts`.
import { expect, test } from "@playwright/test";

import { commits, countCommits, isSameDocument, markDocument, servers } from "./helpers";

for (const { port, label } of servers) {
  const page0 = `http://localhost:${port}/app/hash.html`;

  test.describe(`hash mode, ${label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(page0);
      await expect(page.locator("#title")).toHaveText("Home");
      await markDocument(page);
    });

    test("writes the app's path into the fragment, in links and in the address", async ({ page }) => {
      await expect(page.locator("#link-users")).toHaveAttribute("href", "#/users");
      await expect(page.locator("#link-ada-posts")).toHaveAttribute("href", "#/users/ada?tab=posts");
      await page.locator("#link-ada-posts").click();
      await expect(page.locator("#user")).toHaveText("ada");
      await expect(page.locator("#tab")).toHaveText("posts");
      await expect(page).toHaveURL(`${page0}#/users/ada?tab=posts`);
      await expect(page.locator("#link-ada-posts")).toHaveAttribute("aria-current", "page");
      expect(await isSameDocument(page)).toBe(true);
    });

    test("follows back and forward", async ({ page }) => {
      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      await page.locator("#link-settings").click();
      await expect(page.locator("#title")).toHaveText("Settings");
      await countCommits(page);
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Users");
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
      await page.goForward();
      await expect(page.locator("#title")).toHaveText("Users");
      expect(await commits(page)).toEqual(["back /users", "back /", "forward /users"]);
      expect(await isSameDocument(page)).toBe(true);
    });

    test("opens the route in the fragment on a reload", async ({ page }) => {
      await page.locator("#link-file").click();
      await expect(page.locator("#file")).toHaveText("docs/a%20b.txt");
      await page.reload();
      await expect(page.locator("#file")).toHaveText("docs/a%20b.txt");
      await expect(page).toHaveURL(`${page0}#/files/docs/a%20b.txt`);
    });

    // A bare `#section` keeps the app's path: it becomes `#/#section`, and the page scrolls to the section.
    test("keeps the route for an in-page section link, and scrolls to it", async ({ page }) => {
      await page.locator("#link-section").click();
      await expect(page).toHaveURL(`${page0}#/#section`);
      await expect(page.locator("#location")).toHaveText("/#section");
      await expect(page.locator("#title")).toHaveText("Home");
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
      expect(await isSameDocument(page)).toBe(true);
    });

    // The browser fires popstate and hashchange for one typed fragment; the router commits it once.
    test("navigates once when the user types a new fragment", async ({ page }) => {
      await countCommits(page);
      await page.evaluate(() => {
        location.hash = "#/users";
      });
      await expect(page.locator("#title")).toHaveText("Users");
      expect(await commits(page)).toEqual(["push /users"]);
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
      expect(await commits(page)).toEqual(["push /users", "back /"]);
      expect(await isSameDocument(page)).toBe(true);
    });
  });
}
