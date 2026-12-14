// The framework-free devtools panel, mounted by the playground's toggle.
import { expect, test } from "@playwright/test";

import { servers } from "./helpers";

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;

  test.describe(`devtools, ${label}`, () => {
    test("opens and lists a navigation", async ({ page }) => {
      await page.goto(`${origin}/app/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await page.locator("#devtools-toggle").click();
      const panel = page.getByRole("region", { name: "Router devtools" });
      await expect(panel).toBeVisible();

      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      const log = panel.locator("[data-part=log]");
      await expect(log.locator("[data-type]").first()).toBeAttached();
      await expect(log).toContainText("/app/users");

      await page.locator("#devtools-toggle").click();
      await expect(page.locator("[data-codenhub-router-devtools]")).toHaveCount(0);
    });
  });
}
