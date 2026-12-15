// The History API fallback in a real browser: `/app/shim/` is the playground with `navigation` removed before it
// loads, so the router loads `createHistoryNavigation` by itself.
import { expect, test, type Page } from "@playwright/test";

import {
  countCommits,
  commits,
  dialogText,
  HELD,
  isSameDocument,
  markDocument,
  press,
  servers,
  titleText,
} from "./helpers";

// The module the router imports when `navigation` is missing: `src/history-navigation.ts` from source, or the
// chunk of the same name in `dist`.
const isShimModule = (url: string): boolean => /history-navigation\.(ts|js)(\?|$)/.test(url);

// The router renders the first page before the fallback has loaded, and until then a click loads its page from the
// server, as documented. The fallback sets the history's scroll restoration to manual once it listens.
const shimListening = (page: Page): Promise<void> =>
  expect.poll(() => page.evaluate(() => history.scrollRestoration)).toBe("manual");

const watchShimRequests = (page: Page): string[] => {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (isShimModule(request.url())) {
      seen.push(request.url());
    }
  });
  return seen;
};

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;
  const app = `${origin}/app/shim`;

  test.describe(`history fallback, ${label}`, () => {
    test("is loaded only when the browser has no Navigation API", async ({ page }) => {
      const requests = watchShimRequests(page);
      await page.goto(`${origin}/app/`);
      await expect(page.locator("#title")).toHaveText("Home");
      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      expect(requests).toEqual([]);

      await page.goto(`${app}.html`);
      await expect(page.locator("#title")).toHaveText("Home");
      expect(await page.evaluate(() => window.navigation)).toBeUndefined();
      await shimListening(page);
      expect(requests).toHaveLength(1);
    });

    test.describe("in the playground without the Navigation API", () => {
      test.beforeEach(async ({ page }) => {
        await page.goto(`${app}/`);
        await expect(page.locator("#title")).toHaveText("Home");
        await shimListening(page);
        await markDocument(page);
      });

      test("follows a link without loading a document", async ({ page }) => {
        await page.locator("#link-ada-posts").click();
        await expect(page.locator("#user")).toHaveText("ada");
        await expect(page).toHaveURL(`${app}/users/ada?tab=posts`);
        await expect(page.locator("#link-ada-posts")).toHaveAttribute("aria-current", "page");
        expect(await isSameDocument(page)).toBe(true);
      });

      test("restores the page and the window's scroll on back and forward", async ({ page }) => {
        await page.evaluate(() => scrollTo(0, 800));
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(800);
        await press(page, "#link-users");
        await expect(page.locator("#title")).toHaveText("Users");
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
        await page.goBack();
        await expect(page.locator("#title")).toHaveText("Home");
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(800);
        await page.goForward();
        await expect(page.locator("#title")).toHaveText("Users");
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
        expect(await isSameDocument(page)).toBe(true);
      });

      test("keeps its history entries across a reload", async ({ page }) => {
        await page.locator("#link-users").click();
        await expect(page.locator("#title")).toHaveText("Users");
        await page.locator("#users a", { hasText: "grace" }).click();
        await expect(page.locator("#user")).toHaveText("grace");
        // The entry keeps its scroll restoration across a reload, so reset it: only the reloaded fallback may set
        // it again. A Back before that is the browser's own, which the router then renders as a fresh start.
        await page.evaluate(() => {
          history.scrollRestoration = "auto";
        });
        await page.reload();
        await expect(page.locator("#user")).toHaveText("grace");
        await shimListening(page);
        await markDocument(page);
        await countCommits(page);
        await page.goBack();
        await expect(page.locator("#pick")).toBeVisible();
        await page.goBack();
        await expect(page.locator("#title")).toHaveText("Home");
        expect(await isSameDocument(page)).toBe(true);
        expect(await commits(page)).toEqual(["back /users", "back /"]);
      });

      // The browser fires popstate and then hashchange for one new fragment; the fallback commits it once.
      test("commits a fragment the page sets once", async ({ page }) => {
        await countCommits(page);
        await page.evaluate(() => {
          location.hash = "#section";
        });
        await expect(page.locator("#location")).toHaveText("/#section");
        await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
        expect(await commits(page)).toEqual(["push /#section"]);
        await page.goBack();
        await expect(page.locator("#location")).toHaveText("/");
        expect(await commits(page)).toEqual(["push /#section", "back /"]);
        expect(await isSameDocument(page)).toBe(true);
      });

      test("resets focus to the document after a navigation", async ({ page }) => {
        const link = page.locator("#link-users");
        await link.focus();
        await link.click();
        await expect(page.locator("#title")).toHaveText("Users");
        await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
      });

      test("returns focus to the gallery link when Back closes the photo", async ({ page }) => {
        await page.locator("#link-photos").click();
        const opener = page.locator("#photo-harbor");
        await opener.press("Enter");
        await page.locator("#close-photo").focus();
        await page.goBack();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(opener).toBeFocused();
      });

      test("leaves a link out of the app to the browser", async ({ page }) => {
        await page.locator("#link-outside").click();
        await expect(page).toHaveURL(`${origin}/elsewhere`);
        await expect(page.locator("#outside")).toBeVisible();
        expect(await isSameDocument(page)).toBe(false);
      });

      test.describe("blocking", () => {
        test.beforeEach(async ({ page }) => {
          await page.locator("#link-form").click();
          await expect(page.locator("#title")).toHaveText("Form");
          await page.locator("#dirty").check();
        });

        test("holds a link click, stays on cancel, and goes on proceed", async ({ page }) => {
          await page.locator("#link-users").click(HELD);
          await expect.poll(() => dialogText(page)).toBe("Leave for /app/shim/users? Your changes will be lost.");
          expect(page.url()).toBe(`${app}/form`);
          await press(page, "#stay");
          await expect.poll(() => dialogText(page)).toBeNull();
          expect(await titleText(page)).toBe("Form");

          await page.locator("#link-users").click(HELD);
          await expect.poll(() => dialogText(page)).not.toBeNull();
          await press(page, "#leave");
          await expect(page.locator("#title")).toHaveText("Users");
          expect(await isSameDocument(page)).toBe(true);
        });

        // popstate cannot be cancelled: the fallback goes forward again to undo the back, then replays it on proceed.
        test("undoes the browser's back button on stay, and replays it on proceed", async ({ page }) => {
          await countCommits(page);
          await page.evaluate(() => history.back());
          await expect.poll(() => dialogText(page)).toBe("Leave for /app/shim/? Your changes will be lost.");
          await expect.poll(() => page.url()).toBe(`${app}/form`);
          await press(page, "#stay");
          await expect.poll(() => dialogText(page)).toBeNull();
          expect(await titleText(page)).toBe("Form");
          expect(page.url()).toBe(`${app}/form`);

          await page.evaluate(() => history.back());
          await expect.poll(() => dialogText(page)).not.toBeNull();
          await press(page, "#leave");
          await expect(page.locator("#title")).toHaveText("Home");
          expect(page.url()).toBe(`${app}/`);
          expect(await isSameDocument(page)).toBe(true);
          expect(await commits(page)).toEqual(["back /"]);
          // The history is intact: forward leads back to the form.
          await page.goForward();
          await expect(page.locator("#title")).toHaveText("Form");
        });

        test("asks the browser to confirm closing the page", async ({ page }) => {
          const dialog = page.waitForEvent("dialog");
          await page.close({ runBeforeUnload: true });
          const shown = await dialog;
          expect(shown.type()).toBe("beforeunload");
          await shown.accept();
        });

        // The fallback sees the click before the browser starts to leave, so WebKit asks once too, unlike with
        // its Navigation API.
        test("asks once before a link out of the app", async ({ page }) => {
          const prompts: string[] = [];
          page.on("dialog", (dialog) => {
            prompts.push(dialog.type());
            void dialog.accept();
          });
          await page.locator("#link-outside").click(HELD);
          await expect.poll(() => dialogText(page)).toBe("Leave for /elsewhere? Your changes will be lost.");
          await press(page, "#leave");
          await expect(page).toHaveURL(`${origin}/elsewhere`);
          expect(prompts).toEqual([]);
        });
      });
    });
  });
}
