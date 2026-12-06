import { expect, test } from "@playwright/test";

import type { initializeBrowserI18n } from "../../src/browser";
import type { createI18n } from "../../src/index";
import { createLocaleRouting, createRedirectScript } from "../../src/routing";

declare global {
  interface Window {
    i18nTest: {
      createI18n: typeof createI18n;
      initializeBrowserI18n: typeof initializeBrowserI18n;
      disconnect(): void;
      setLocale(locale: "en" | "fr"): Promise<void>;
    };
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/");
  await expect(page.locator("html")).toHaveAttribute("data-ready", "true");
});

test("initializes the built browser package and synchronizes the document", async ({ page }) => {
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("heading")).toHaveText("Hello");
});

test("keeps markup-like translations inert during locale changes", async ({ page }) => {
  await page.evaluate(() => window.i18nTest.setLocale("fr"));

  await expect(page.locator("#hostile")).toHaveText('<img src=x onerror="document.body.dataset.xss = 1">');
  await expect(page.locator("#hostile img")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-xss");
});

test("does not activate translated CSS", async ({ page }) => {
  await expect(page.locator("#hostile-css")).toHaveText("");

  const customProperty = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--i18n-attack"));
  expect(customProperty).toBe("");
});

interface WorkerResult {
  direction: string;
  isReady: boolean;
  locale: string;
  translation: string;
  bound: { detected: string; languages: string[]; translation: string };
}

test.describe("in a Web Worker", () => {
  // A French browser, so a locale the binding detects can't be mistaken for the default. Chromium doesn't apply this
  // emulation inside a worker, held with Playwright 1.63 on 2026-11-17, so the check reads the worker's own languages.
  test.use({ locale: "fr-FR" });

  test("initializes the built core package, and the browser binding without a document", async ({ page }) => {
    const result = await page.evaluate<WorkerResult>(
      () =>
        new Promise<WorkerResult>((resolve, reject) => {
          const worker = new Worker("/tests/browser/worker.ts", { type: "module" });
          worker.addEventListener("message", (event) => resolve(event.data), { once: true });
          worker.addEventListener("error", (event) => reject(new Error(event.message)), { once: true });
        }),
    );

    const isFrench = result.bound.languages[0]?.startsWith("fr") === true;
    expect(result).toEqual({
      direction: "ltr",
      isReady: true,
      locale: "fr",
      translation: "Bonjour",
      bound: { detected: isFrench ? "fr" : "en", languages: result.bound.languages, translation: "Hello" },
    });
  });
});

test("translates observed additions with the active locale", async ({ page }) => {
  await page.evaluate(async () => {
    await window.i18nTest.setLocale("fr");
    const paragraph = document.createElement("p");
    paragraph.dataset.i18n = "greeting";
    paragraph.dataset.testid = "added";
    paragraph.textContent = "Added fallback";
    document.body.append(paragraph);
  });

  await expect(page.getByTestId("added")).toHaveText("Bonjour");
});

test("disconnects document and mutation effects without resetting translated content", async ({ page }) => {
  await page.evaluate(() => {
    window.i18nTest.disconnect();
    const paragraph = document.createElement("p");
    paragraph.dataset.i18n = "greeting";
    paragraph.dataset.testid = "after-disconnect";
    paragraph.textContent = "Untouched fallback";
    document.body.append(paragraph);
  });
  await page.evaluate(() => window.i18nTest.setLocale("fr"));

  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading")).toHaveText("Hello");
  await expect(page.getByTestId("after-disconnect")).toHaveText("Untouched fallback");
});

test.describe("the static-site redirect script", () => {
  // A Portuguese visitor in Portugal, so the redirect goes through matching by language and script, not an exact tag.
  test.use({ locale: "pt-PT" });

  const routing = createLocaleRouting({
    defaultLocale: "en",
    locales: ["en", "pt-BR", "es"],
    localePrefix: "except-default",
    pathnames: { "/about": { "pt-BR": "/sobre", es: "/acerca" } },
  });

  // Served on its own origin under `script-src 'self'`, which blocks inline scripts, as a site with a strict policy is.
  test.beforeEach(async ({ page }) => {
    const script = createRedirectScript(routing, { pages: ["/", "/about"] });
    await page.route("http://site.test/**", (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/redirect.js") {
        return route.fulfill({ contentType: "text/javascript", body: script });
      }
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": "script-src 'self'" },
        body: `<!doctype html><html><head><script src="/redirect.js"></script></head><body><a href="/about">About</a><h1>${pathname}</h1></body></html>`,
      });
    });
  });

  test("sends a visitor to their language's page from a file a strict policy allows", async ({ page }) => {
    await page.goto("http://site.test/about?ref=mail#team");
    await expect(page).toHaveURL("http://site.test/pt-BR/sobre?ref=mail#team");
  });

  test("leaves a visitor who followed a link on the site where they asked to go", async ({ page }) => {
    await page.goto("http://site.test/pt-BR");
    await page.getByRole("link").click();
    await expect(page.getByRole("heading")).toHaveText("/about");
  });

  test("with persistLocale, sends a visitor back to the language they last read", async ({ page }) => {
    // Registered last, so it answers the script's request in place of the one above.
    const script = createRedirectScript(routing, { pages: ["/", "/about"], persistLocale: true });
    await page.route("http://site.test/redirect.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body: script }),
    );
    await page.goto("http://site.test/es/acerca");
    await expect(page.getByRole("heading")).toHaveText("/es/acerca");
    await page.goto("http://site.test/");
    await expect(page).toHaveURL("http://site.test/es");
  });
});
