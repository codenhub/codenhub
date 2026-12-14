import type { Page } from "@playwright/test";

/** The two servers of the playground: one from source, one from the built package. */
export const servers = [
  { port: 5187, label: "dev (live source)" },
  { port: 5188, label: "debug (built output)" },
] as const;

/** The server that renders the playground on the server, from source. */
export const SSR_ORIGIN = "http://localhost:5189";

// In WebKit, Playwright's auto-waiting calls wait for a navigation the page cancelled until another one
// finishes, so while a navigation is held the tests read and click through `evaluate`. See AGENTS.md.
export const HELD = { noWaitAfter: true } as const;

// WebKit 26.6 breaks the session history once a page cancels a traversal: the next back from script reloads
// the page, and the next back from the browser skips an entry. See AGENTS.md.
export const WEBKIT_TRAVERSAL_BUG = "WebKit mishandles the history after a cancelled traversal.";

export const dialogText = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.querySelector("[role=alertdialog] p")?.textContent ?? null);

export const titleText = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.querySelector("#title")?.textContent ?? null);

/** Clicks through the page's own script, which never waits for a navigation. */
export const press = (page: Page, selector: string): Promise<void> =>
  page.evaluate((target) => document.querySelector<HTMLElement>(target)?.click(), selector);

// A value on `window` survives navigations the router intercepts and is gone after a full page load.
export const markDocument = (page: Page): Promise<void> =>
  page.evaluate(() => void Object.assign(window, { routerTestMark: true }));
export const isSameDocument = (page: Page): Promise<boolean> => page.evaluate(() => "routerTestMark" in window);

/** How many documents the tab has loaded since the page opened: 1 until a full page load. */
export const documentLoads = (page: Page): Promise<number> =>
  page.evaluate(() => performance.getEntriesByType("navigation").length);

/** Counts the commits of the page's router from now on; read them with {@link commits}. */
export const countCommits = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => window.playgroundRouter !== undefined);
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { routerCommits: seen });
    window.playgroundRouter?.subscribe((state, kind) => {
      if (kind !== undefined) {
        seen.push(`${kind} ${state.location?.pathname ?? ""}${state.location?.hash ?? ""}`);
      }
    });
  });
};

export const commits = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { routerCommits: string[] }).routerCommits);

/** The guards and loads the browser ran, as "guard /pattern" and "load /pattern". */
export const routerCalls = (page: Page): Promise<string[]> => page.evaluate(() => window.routerCalls ?? []);

/** Holds the lazy slow page until {@link releaseSlow}. */
export const holdSlow = (page: Page): Promise<void> =>
  page.evaluate(() => {
    window.slowGate = new Promise((resolve) => {
      window.releaseSlow = () => resolve(undefined);
    });
  });

export const releaseSlow = (page: Page): Promise<void> => page.evaluate(() => window.releaseSlow?.());

/** Holds the data page's load until {@link releaseData}. */
export const holdData = (page: Page): Promise<void> =>
  page.evaluate(() => {
    window.dataGate = new Promise((resolve) => {
      window.releaseData = () => resolve(undefined);
    });
  });

export const releaseData = (page: Page): Promise<void> => page.evaluate(() => window.releaseData?.());
