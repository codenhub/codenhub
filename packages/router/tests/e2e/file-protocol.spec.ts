// Hash mode on a page opened from disk: `dev/file-page.ts` builds the hash-mode playground into one classic script,
// since browsers refuse module scripts from `file://`, and this spec opens it through a `file:` URL.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { FILE_PAGE_DIR } from "../../dev/file-page";
import { commits, countCommits, isSameDocument, markDocument } from "./helpers";

const page0 = pathToFileURL(join(FILE_PAGE_DIR, "index.html")).href;

// What the router reports as the page's URL; `file:` has no origin of its own.
const routerUrl = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.playgroundRouter?.getState().location?.url.href);

test.describe("hash mode from a file: URL", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(page0);
    await expect(page.locator("#title")).toHaveText("Home");
    await page.waitForFunction(() => window.playgroundRouter !== undefined);
    await markDocument(page);
  });

  test("renders the first page, with links into the fragment", async ({ page }) => {
    expect(page.url()).toMatch(/^file:\/\//);
    await expect(page.locator("#link-users")).toHaveAttribute("href", "#/users");
  });

  test("reports http://router.invalid as the origin of the router's URLs", async ({ page }) => {
    // Firefox gives a file: page the origin "null", Chromium and WebKit "file://"; both get the placeholder.
    expect(await routerUrl(page)).toBe("http://router.invalid/");
    await page.locator("#link-ada-posts").click();
    await expect(page.locator("#user")).toHaveText("ada");
    expect(await routerUrl(page)).toBe("http://router.invalid/users/ada?tab=posts");
  });

  test("follows a link into the fragment, and Back and Forward", async ({ page }) => {
    await countCommits(page);
    await page.locator("#link-ada-posts").click();
    await expect(page.locator("#user")).toHaveText("ada");
    await expect(page).toHaveURL(`${page0}#/users/ada?tab=posts`);
    await page.goBack();
    await expect(page.locator("#title")).toHaveText("Home");
    await expect(page).toHaveURL(new RegExp(`^${page0.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}(#/?)?$`));
    await page.goForward();
    await expect(page.locator("#user")).toHaveText("ada");
    expect(await commits(page)).toEqual(["push /users/ada", "back /", "forward /users/ada"]);
    expect(await isSameDocument(page)).toBe(true);
  });

  test("opens the route in the fragment on a reload", async ({ page }) => {
    await page.locator("#link-file").click();
    await expect(page.locator("#file")).toHaveText("docs/a%20b.txt");
    await page.reload();
    await expect(page.locator("#file")).toHaveText("docs/a%20b.txt");
    await expect(page).toHaveURL(`${page0}#/files/docs/a%20b.txt`);
  });
});
