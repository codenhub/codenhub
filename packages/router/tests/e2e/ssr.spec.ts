// The playground rendered on the server by `dev/ssr-server.ts`, then hydrated in the browser.
import { expect, test, type Page } from "@playwright/test";

import { routerCalls, SSR_ORIGIN } from "./helpers";

const app = `${SSR_ORIGIN}/app`;

// The playground puts its router on `window` in an effect, which runs once the page has hydrated.
const hydrated = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => window.playgroundRouter !== undefined);
};

const hydrationErrors = (page: Page): Promise<string[] | undefined> => page.evaluate(() => window.hydrationErrors);

const watchConsoleErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

test.describe("server rendering", () => {
  test("sends the page's HTML, with the data its loads returned on the server", async ({ request }) => {
    const response = await request.get(`${app}/ssr`);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('<h2 id="title">Server rendering</h2>');
    expect(html).toMatch(/<p id="ssr-rendered">Data from the (<!-- -->)?server<\/p>/);
  });

  test("hydrates without running a guard or a load again, and without a recoverable error", async ({ page }) => {
    const errors = watchConsoleErrors(page);
    await page.goto(`${app}/ssr`);
    await hydrated(page);
    await expect(page.locator("#ssr-rendered")).toHaveText("Data from the server");
    expect(await routerCalls(page)).toEqual([]);
    expect(await hydrationErrors(page)).toEqual([]);
    expect(errors).toEqual([]);

    // Hydrated, the router handles the next link itself.
    await page.locator("#link-ssr-slow").click();
    await expect(page.locator("#ssr-slow")).toHaveText("The slow section, streamed after the page");
    expect(await routerCalls(page)).toEqual(["load /ssr/slow"]);
  });

  test("streams a slow section after the rest of the page", async () => {
    const response = await fetch(`${app}/ssr/slow`);
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new Error("The response has no body.");
    }
    const decoder = new TextDecoder();
    let html = "";
    let shell: string | null = null;
    // oxlint-disable-next-line no-await-in-loop -- one chunk after another, in the order the server sent them
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      html += decoder.decode(chunk.value, { stream: true });
      // The shell is what has arrived once the fallback has; the title may land in an earlier chunk, so wait for the
      // fallback itself. The slow text has not been sent with it.
      if (shell === null && html.includes("Waiting for the slow section…")) {
        shell = html;
      }
    }
    expect(shell).toContain("Waiting for the slow section…");
    expect(shell).not.toContain("The slow section, streamed after the page");
    expect(html).toContain("The slow section, streamed after the page");
  });

  test("hydrates a section that streams in later, without loading it in the browser", async ({ page }) => {
    const errors = watchConsoleErrors(page);
    await page.goto(`${app}/ssr/slow`, { waitUntil: "commit" });
    await expect(page.locator("#ssr-slow")).toHaveText("The slow section, streamed after the page");
    await hydrated(page);
    expect(await routerCalls(page)).toEqual([]);
    expect(await hydrationErrors(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("answers 404 for a page a route marks as not found", async ({ request }) => {
    const response = await request.get(`${app}/ssr/nowhere`);
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('<p id="ssr-not-found">Nothing here.</p>');
  });

  test("answers a guard's redirect with 302 and its target", async ({ request }) => {
    const response = await request.get(`${app}/people/ada`, { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe("/app/users/ada");
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("posts a form to the server, which runs the action and renders its result", async ({ page }) => {
      await page.goto(`${app}/guestbook`);
      await page.locator("#guestbook-name").fill("Ada");
      const response = page.waitForResponse((answer) => answer.request().method() === "POST");
      await page.locator("#sign").click();
      expect((await response).status()).toBe(200);
      await expect(page.locator("#guestbook-result")).toHaveText("Thanks, Ada!");
    });

    test("follows the action's redirect with 303, so a reload does not post again", async ({ page }) => {
      await page.goto(`${app}/guestbook`);
      await page.locator("#guestbook-name").fill("Grace");
      const response = page.waitForResponse((answer) => answer.request().method() === "POST");
      await page.locator("#sign-redirect").click();
      const posted = await response;
      expect(posted.status()).toBe(303);
      expect(posted.headers().location).toBe("/app/guestbook?signed=Grace");
      await expect(page.locator("#guestbook-signed")).toHaveText("Signed by Grace.");
      await expect(page).toHaveURL(`${app}/guestbook?signed=Grace`);
    });
  });
});
