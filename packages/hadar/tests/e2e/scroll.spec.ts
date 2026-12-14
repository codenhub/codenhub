// Scroll restoration: an element's through `useScrollRestoration`, and the window's, which the browser restores
// with the Navigation API and the History API fallback restores itself.
import { expect, test, type Page } from "@playwright/test";

import { isSameDocument, markDocument, press, servers, SSR_ORIGIN } from "./helpers";

const paneTop = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => document.querySelector("#pane")?.scrollTop);

const windowTop = (page: Page): Promise<number> => page.evaluate(() => scrollY);

// WebKit 26.6 at a device scale factor of 2, as Playwright's "Desktop Safari" sets, leaves the window at the top
// after Back when the page changed through a view transition. See AGENTS.md.
const WEBKIT_VIEW_TRANSITION_SCROLL_BUG = "WebKit does not restore the window's scroll after a view transition.";

const expectWindowRestored = async (page: Page, home: string): Promise<void> => {
  await page.goto(home);
  await expect(page.locator("#title")).toHaveText("Home");
  // Started, the router puts itself on `window`; on the server-rendered page, that is after hydration.
  await page.waitForFunction(() => window.playgroundRouter !== undefined);
  await markDocument(page);
  await page.evaluate(() => scrollTo(0, 800));
  await expect.poll(() => windowTop(page)).toBe(800);
  await press(page, "#link-users");
  await expect(page.locator("#title")).toHaveText("Users");
  await expect.poll(() => windowTop(page)).toBe(0);
  await page.goBack();
  await expect(page.locator("#title")).toHaveText("Home");
  await expect.poll(() => windowTop(page)).toBe(800);
  expect(await isSameDocument(page)).toBe(true);
};

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;

  test.describe(`scroll, ${label}`, () => {
    test("restores a pane on back and forward, and resets it on a new page", async ({ page }) => {
      await page.goto(`${origin}/app/pane/1`);
      await expect(page.locator("#title")).toHaveText("Pane 1");
      await markDocument(page);
      await page.locator("#pane").evaluate((pane) => pane.scrollTo(0, 300));
      await expect.poll(() => paneTop(page)).toBe(300);

      await page.locator("#link-next-pane").click();
      await expect(page.locator("#title")).toHaveText("Pane 2");
      await expect.poll(() => paneTop(page)).toBe(0);
      await page.locator("#pane").evaluate((pane) => pane.scrollTo(0, 120));
      await expect.poll(() => paneTop(page)).toBe(120);

      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Pane 1");
      await expect.poll(() => paneTop(page)).toBe(300);
      await page.goForward();
      await expect(page.locator("#title")).toHaveText("Pane 2");
      await expect.poll(() => paneTop(page)).toBe(120);
      expect(await isSameDocument(page)).toBe(true);
    });

    // The playground animates its pages with React's <ViewTransition>. See AGENTS.md for WebKit.
    test("restores the window on Back with the Navigation API, through a view transition", async ({
      page,
      browserName,
    }) => {
      test.fixme(browserName === "webkit", WEBKIT_VIEW_TRANSITION_SCROLL_BUG);
      await expectWindowRestored(page, `${origin}/app/`);
    });
  });
}

test.describe("scroll, server-rendered (live source)", () => {
  // The server-rendered playground has no view transitions.
  test("restores the window on Back with the Navigation API", async ({ page }) => {
    await expectWindowRestored(page, `${SSR_ORIGIN}/app/`);
  });
});
