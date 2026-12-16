import { expect, test } from "@playwright/test";

import {
  dialogText,
  HELD,
  holdSlow,
  isSameDocument,
  markDocument,
  press,
  releaseSlow,
  servers,
  titleText,
  WEBKIT_TRAVERSAL_BUG,
} from "./helpers";

const WEBKIT_LINUX_NO_CONTENT_CRASH = "WebKit on Linux crashes when a navigation is answered with no document.";

for (const { port, label } of servers) {
  const origin = `http://localhost:${port}`;

  test.describe(`router, ${label}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(`${origin}/app/`);
      await expect(page.locator("#title")).toHaveText("Home");
      // Home shows before the router listens, and a navigation before then loads the page in full.
      await page.waitForFunction(() => window.playgroundRouter !== undefined);
      await markDocument(page);
    });

    test("renders the route for the URL it was opened at", async ({ page }) => {
      await page.goto(`${origin}/app/users/grace?tab=posts`);
      await expect(page.locator("#user")).toHaveText("grace");
      await expect(page.locator("#tab")).toHaveText("posts");
      await expect(page.locator("#viewing")).toHaveText(" (viewing grace)");
    });

    test("opens the app's root without its trailing slash, as its Home link spells it", async ({ page }) => {
      await page.goto(`${origin}/app?x=1`);
      await expect(page).toHaveURL(`${origin}/app/?x=1`);
      await expect(page.locator("#title")).toHaveText("Home");
    });

    test("handles a link click in the same document, with typed params and search", async ({ page }) => {
      await page.locator("#link-ada-posts").click();
      await expect(page.locator("#user")).toHaveText("ada");
      await expect(page.locator("#tab")).toHaveText("posts");
      await expect(page).toHaveURL(`${origin}/app/users/ada?tab=posts`);
      await expect(page.locator("#link-ada-posts")).toHaveAttribute("aria-current", "page");
      expect(await isSameDocument(page)).toBe(true);
    });

    test("renders nested layouts, each through its Outlet", async ({ page }) => {
      await page.locator("#link-users").click();
      await expect(page.locator("#pick")).toBeVisible();
      await page.locator("#users a", { hasText: "linus" }).click();
      await expect(page.locator("#user")).toHaveText("linus");
      await expect(page.locator("#users li")).toHaveCount(3);
    });

    test("replaces the history entry for a Link with replace", async ({ page }) => {
      await page.locator("#link-ada-posts").click();
      await expect(page.locator("#tab")).toHaveText("posts");
      await page.locator("#link-tab").click();
      await expect(page.locator("#tab")).toHaveText("profile");
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
    });

    test("navigates with search values from code", async ({ page }) => {
      await page.locator("#link-users").click();
      await page.locator("#filter").fill("li");
      await expect(page).toHaveURL(`${origin}/app/users?q=li`);
      await expect(page.locator("#users li")).toHaveText(["linus"]);
    });

    test("keeps the caret where the user types in an input bound to the URL", async ({ page }) => {
      await page.locator("#link-users").click();
      const filter = page.locator("#filter");
      await filter.fill("ada");
      await expect(page).toHaveURL(`${origin}/app/users?q=ada`);
      await filter.press("Home");
      await filter.press("ArrowRight");
      await filter.pressSequentially("xyz");
      await expect(page).toHaveURL(`${origin}/app/users?q=axyzda`);
      await expect(filter).toHaveValue("axyzda");
    });

    test("follows back and forward", async ({ page }) => {
      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
      await page.goForward();
      await expect(page.locator("#title")).toHaveText("Users");
      expect(await isSameDocument(page)).toBe(true);
    });

    test("sends an old address on with the target its guard throws, replacing its entry", async ({ page }) => {
      await page.evaluate(() => void navigation.navigate("/app/people/grace"));
      await expect(page).toHaveURL(`${origin}/app/users/grace`);
      await expect(page.locator("#user")).toHaveText("grace");
      expect(await isSameDocument(page)).toBe(true);
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
    });

    test("keeps a splat value percent-encoded", async ({ page }) => {
      await page.locator("#link-file").click();
      await expect(page.locator("#file")).toHaveText("docs/a%20b.txt");
      await expect(page).toHaveURL(`${origin}/app/files/docs/a%20b.txt`);
    });

    test("leaves a URL no route matches to the browser, as a full page load", async ({ page }) => {
      await page.locator("#link-missing").click();
      await expect(page).toHaveURL(`${origin}/app/missing`);
      await expect.poll(() => isSameDocument(page)).toBe(false);
      await expect(page.locator("#title")).toHaveCount(0);
    });

    // The browser stays on the page when the server answers with no document. Firefox 155 never settles the
    // Navigation API's promises for that navigation, even after a newer one; Chromium and WebKit abort them then.
    test("resolves a navigation the server answered with no document to false once another starts", async ({
      page,
      browserName,
    }) => {
      // The WebKit build Playwright runs on Linux aborts on a failed assertion about the navigation's identifier when a
      // Navigation API navigation gets a 204 (Playwright 1.63.0, WebKit 26.6, CI, December 2026); WebKit on Windows passes.
      test.fixme(browserName === "webkit" && process.platform === "linux", WEBKIT_LINUX_NO_CONTENT_CRASH);
      await page.route(`${origin}/app/no-content`, (route) => route.fulfill({ status: 204, body: "" }));
      await page.waitForFunction(() => window.playgroundRouter !== undefined);
      await page.evaluate(() => {
        const navigating = window.playgroundRouter?.navigate(new URL("/app/no-content", location.origin));
        Object.assign(window, { deadEnd: navigating?.then(String, (error: Error) => error.name) });
      });
      await expect.poll(() => page.evaluate(() => window.playgroundRouter?.getState().pending)).toBeNull();
      await press(page, "#link-users");
      await expect(page.locator("#title")).toHaveText("Users");
      expect(await page.evaluate(() => (window as unknown as { deadEnd: Promise<string> }).deadEnd)).toBe("false");
      expect(await isSameDocument(page)).toBe(true);
    });

    test("leaves a URL outside the basePath to the browser", async ({ page }) => {
      await page.locator("#link-outside").click();
      await expect(page).toHaveURL(`${origin}/elsewhere`);
      await expect.poll(() => isSameDocument(page)).toBe(false);
    });

    test("follows a fragment change without leaving the route", async ({ page }) => {
      await page.evaluate(() => navigation.navigate("#section"));
      await expect(page.locator("#location")).toHaveText("/#section");
      await expect(page.locator("#title")).toHaveText("Home");
    });

    test("keeps the current page while a lazy route loads, then scrolls to the top and resets focus", async ({
      page,
    }) => {
      const link = page.locator("#link-slow-bottom");
      await link.scrollIntoViewIfNeeded();
      const scrolled = await page.evaluate(() => scrollY);
      expect(scrolled).toBeGreaterThan(0);
      await holdSlow(page);
      await link.focus();
      await link.click(HELD);
      await expect.poll(() => page.evaluate(() => location.pathname)).toBe("/app/slow");
      expect(await titleText(page)).toBe("Home");
      await releaseSlow(page);
      await expect(page.locator("#title")).toHaveText("Slow page");
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    });

    test("tells the page and the link where a navigation is going while its route loads", async ({ page }) => {
      const isLinkPending = () =>
        page.evaluate(() => document.querySelector("#link-slow")?.hasAttribute("data-pending"));
      await holdSlow(page);
      expect(await page.locator("#pending").count()).toBe(0);
      expect(await isLinkPending()).toBe(false);
      await page.locator("#link-slow").click(HELD);
      await expect
        .poll(() => page.evaluate(() => document.querySelector("#pending")?.textContent))
        .toBe(" Loading /slow…");
      expect(await isLinkPending()).toBe(true);
      await releaseSlow(page);
      await expect(page.locator("#title")).toHaveText("Slow page");
      expect(await page.locator("#pending").count()).toBe(0);
      expect(await isLinkPending()).toBe(false);
    });

    test("animates a navigation through React's <ViewTransition>, named by how it moved through the history", async ({
      page,
      browserName,
    }) => {
      if (browserName === "webkit") {
        // The WebKit project starts the page without view transitions; this test is about them.
        await page.evaluate(() => localStorage.removeItem("hadar-playground-still"));
        await page.reload();
        await expect(page.locator("#title")).toHaveText("Home");
        await markDocument(page);
      }
      // Records the view transition class React gives the page for each navigation, which the playground
      // maps from the navigation's transition type.
      await page.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { viewTransitionClasses: seen });
        new MutationObserver(() => {
          const name = document.querySelector<HTMLElement>("main > *")?.style.getPropertyValue("view-transition-class");
          if (name !== undefined && name !== "" && seen.at(-1) !== name) {
            seen.push(name);
          }
        }).observe(document.querySelector("main") ?? document, { attributes: true, subtree: true, childList: true });
      });
      const classes = (): Promise<string[]> =>
        page.evaluate(() => (window as unknown as { viewTransitionClasses: string[] }).viewTransitionClasses);
      await page.locator("#link-users").click();
      await expect(page.locator("#title")).toHaveText("Users");
      await expect.poll(classes).toEqual(["page-push"]);
      if (browserName === "webkit") {
        // WebKit's page crashes now and then on a traversal during this test. See AGENTS.md.
        return;
      }
      await page.goBack();
      await expect(page.locator("#title")).toHaveText("Home");
      await expect.poll(classes).toEqual(["page-push", "page-back"]);
      await page.goForward();
      await expect(page.locator("#title")).toHaveText("Users");
      await expect.poll(classes).toEqual(["page-push", "page-back", "page-forward"]);
    });

    test.describe("blocking", () => {
      test.beforeEach(async ({ page }) => {
        await page.locator("#link-form").click();
        await expect(page.locator("#title")).toHaveText("Form");
        await page.locator("#dirty").check();
      });

      test("holds a link click while there are unsaved changes, and stays on cancel", async ({ page }) => {
        await page.locator("#link-users").click(HELD);
        await expect.poll(() => dialogText(page)).toBe("Leave for /app/users? Your changes will be lost.");
        expect(page.url()).toBe(`${origin}/app/form`);
        await press(page, "#stay");
        await expect.poll(() => dialogText(page)).toBeNull();
        expect(await titleText(page)).toBe("Form");
      });

      test("lets the held navigation go on proceed", async ({ page }) => {
        await page.locator("#link-users").click(HELD);
        await expect.poll(() => dialogText(page)).not.toBeNull();
        await press(page, "#leave");
        await expect(page.locator("#title")).toHaveText("Users");
        expect(await isSameDocument(page)).toBe(true);
      });

      test("asks once before a navigation that leaves the app", async ({ page, browserName }) => {
        const prompts: string[] = [];
        page.on("dialog", (dialog) => {
          prompts.push(dialog.type());
          void dialog.accept();
        });
        await page.locator("#link-outside").click(HELD);
        if (browserName === "webkit") {
          // WebKit fires `beforeunload` before `navigate`, so the browser's prompt asks instead of the app.
          await expect(page).toHaveURL(`${origin}/elsewhere`);
          expect(prompts).toEqual(["beforeunload"]);
          return;
        }
        await expect.poll(() => dialogText(page)).toBe("Leave for /elsewhere? Your changes will be lost.");
        await press(page, "#leave");
        await expect(page).toHaveURL(`${origin}/elsewhere`);
        expect(prompts).toEqual([]);
      });

      test("does not hold anything once the changes are saved", async ({ page }) => {
        await page.locator("#dirty").uncheck();
        await page.locator("#link-users").click();
        await expect(page.locator("#title")).toHaveText("Users");
      });

      test("asks the browser to confirm closing the page while there are unsaved changes", async ({ page }) => {
        const dialog = page.waitForEvent("dialog");
        await page.close({ runBeforeUnload: true });
        const shown = await dialog;
        expect(shown.type()).toBe("beforeunload");
        await shown.accept();
      });

      test("holds the page's own back button, and goes back on proceed", async ({ page, browserName }) => {
        test.fail(browserName === "webkit", WEBKIT_TRAVERSAL_BUG);
        await page.locator("#back").click(HELD);
        await expect.poll(() => dialogText(page)).toBe("Leave for /app/? Your changes will be lost.");
        expect(page.url()).toBe(`${origin}/app/form`);
        await press(page, "#leave");
        await expect(page.locator("#title")).toHaveText("Home");
      });

      // Browsers let a page cancel back and forward only after the user has interacted with it, which the
      // check in beforeEach is. The fake Navigation API in the unit tests covers one that cannot be cancelled.
      test("holds the browser's back button after the user has interacted with the page, and keeps history intact on stay", async ({
        page,
        browserName,
      }) => {
        test.fail(browserName === "webkit", WEBKIT_TRAVERSAL_BUG);
        // `goBack` waits for a navigation the router cancels, so it times out by design.
        const back = (async () => {
          try {
            await page.goBack({ timeout: 2000 });
          } catch {
            // Expected: the navigation was held.
          }
        })();
        await expect.poll(() => dialogText(page)).toBe("Leave for /app/? Your changes will be lost.");
        await back;
        expect(page.url()).toBe(`${origin}/app/form`);
        await press(page, "#stay");
        await expect.poll(() => dialogText(page)).toBeNull();
        expect(await titleText(page)).toBe("Form");
        await page.locator("#dirty").uncheck();
        await page.goBack();
        await expect(page.locator("#title")).toHaveText("Home");
      });
    });
  });
}
