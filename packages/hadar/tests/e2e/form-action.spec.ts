// A POST form whose route has an `action`: the router submits it in the document, with the Navigation API and with
// the History API fallback.
import { expect, test, type Page } from "@playwright/test";

import { dialogText, HELD, isSameDocument, markDocument, press, routerCalls, servers } from "./helpers";

const modes = [
  { path: "/app", label: "Navigation API" },
  { path: "/app/shim", label: "History API fallback" },
] as const;

// The playground puts its router on `window` once its provider has started it, StrictMode's second start included.
// The fallback loads after the first page renders; it sets manual scroll restoration once it listens.
const ready = async (page: Page): Promise<void> => {
  await expect(page.locator("#title")).toHaveText("Guestbook");
  await page.waitForFunction(() => window.playgroundRouter !== undefined);
  await expect
    .poll(() => page.evaluate(() => window.navigation !== undefined || history.scrollRestoration === "manual"))
    .toBe(true);
};

// How many times the guestbook's `load` ran in this document. StrictMode starts the router twice in development,
// which runs the first page's load twice in some runs, so the tests count from the first page's settled number.
const guestbookLoads = async (page: Page): Promise<number> =>
  (await routerCalls(page)).filter((call) => call === "load /guestbook").length;

const shownLoads = (page: Page): Promise<string | null> => page.locator("#guestbook-loads").textContent();

for (const { port, label } of servers) {
  for (const mode of modes) {
    const app = `http://localhost:${port}${mode.path}`;

    test.describe(`form action, ${mode.label}, ${label}`, () => {
      test.beforeEach(async ({ page }) => {
        await page.goto(`${app}/guestbook`);
        await ready(page);
        await expect.poll(async () => (await shownLoads(page)) === String(await guestbookLoads(page))).toBe(true);
        await markDocument(page);
      });

      test("shows the action's result without loading a document, and loads the page again", async ({ page }) => {
        const before = await guestbookLoads(page);
        await page.locator("#guestbook-name").fill("Ada");
        await page.locator("#sign").click();
        await expect(page.locator("#guestbook-result")).toHaveText("Thanks, Ada!");
        await expect(page.locator("#guestbook-loads")).toHaveText(String(before + 1));
        expect(await guestbookLoads(page)).toBe(before + 1);
        await expect(page).toHaveURL(`${app}/guestbook`);
        expect(await isSameDocument(page)).toBe(true);
      });

      // The two submit buttons share the form; the clicked one's name and value reach the action.
      test("follows the redirect the action throws, with the clicked button's value", async ({ page }) => {
        await page.locator("#guestbook-name").fill("Grace");
        await page.locator("#sign-redirect").click();
        await expect(page.locator("#guestbook-signed")).toHaveText("Signed by Grace.");
        await expect(page).toHaveURL(`${app}/guestbook?signed=Grace`);
        expect(await page.locator("#guestbook-result").count()).toBe(0);
        expect(await isSameDocument(page)).toBe(true);
      });

      test("sends a submission to the page on screen while blocked, since the page stays mounted", async ({ page }) => {
        await page.locator("#hold").check();
        await page.locator("#guestbook-name").fill("Ada");
        await page.locator("#sign").click();
        await expect(page.locator("#guestbook-result")).toHaveText("Thanks, Ada!");
        expect(await dialogText(page)).toBeNull();
        expect(await isSameDocument(page)).toBe(true);
      });

      test("holds a submission to another page while blocked, and sends the same data on proceed", async ({ page }) => {
        // The form posts to `/guestbook`, another page than `/guestbook?signed=Ada`.
        await page.evaluate(() => window.playgroundRouter?.navigate("/guestbook", { search: { signed: "Ada" } }));
        await expect(page.locator("#guestbook-signed")).toHaveText("Signed by Ada.");
        await page.locator("#hold").check();
        await page.locator("#guestbook-name").fill("Linus");
        await page.locator("#sign").click(HELD);
        await expect.poll(() => dialogText(page)).toBe(`Leave for ${mode.path}/guestbook? Your changes will be lost.`);
        // The name changes while the submission waits; the held one keeps what was sent.
        await page.evaluate(() => {
          const input = document.querySelector<HTMLInputElement>("#guestbook-name");
          if (input !== null) {
            input.value = "Someone else";
          }
        });
        await press(page, "#leave");
        await expect
          .poll(() => page.evaluate(() => document.querySelector("#guestbook-result")?.textContent))
          .toBe("Thanks, Linus!");
        expect(await isSameDocument(page)).toBe(true);
      });
    });
  }
}
