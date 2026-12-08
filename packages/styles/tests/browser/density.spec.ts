import { expect, type Page, test } from "./fixtures";
import { ORIGIN } from "./test-utils";

/* Density: the three tokens every component size derives from, and `.compact`,
   which sets them. See docs/internal/density.md. `/components` carries no
   reset, so the page states the 16px/1.5 text Preflight gives a page. */
const COMPONENT_STYLES_URL = `${ORIGIN}/shared/entry-components.css`;

const MARKUP = `
  <button class="btn" data-k="btn">Save</button>
  <button class="btn sm" data-k="btn-sm">Save</button>
  <button class="btn lg" data-k="btn-lg">Save</button>
  <input class="ipt" data-k="ipt">
  <input class="ipt sm" data-k="ipt-sm">
  <input class="ipt lg" data-k="ipt-lg">
  <textarea class="textarea" data-k="textarea"></textarea>
  <textarea class="textarea sm" data-k="textarea-sm"></textarea>
  <select class="select" data-k="select"><option>One</option></select>
  <select class="select sm" data-k="select-sm"><option>One</option></select>
  <select class="select lg" data-k="select-lg"><option>One</option></select>
  <div class="input-group" data-k="group"><input data-k="group-ipt"></div>
  <div class="input-group sm" data-k="group-sm"><input class="ipt" data-k="group-sm-ipt"><button class="btn" data-k="group-sm-btn">Go</button></div>
  <div class="input-group lg" data-k="group-lg"><input data-k="group-lg-ipt"></div>
  <div class="card" data-k="card"></div>
  <div class="card p-xs" data-k="card-xs"></div>
  <div class="card p-sm" data-k="card-sm"></div>
  <div class="card p-lg" data-k="card-lg"></div>
  <div class="panel" data-k="panel"></div>
  <div class="panel p-xs" data-k="panel-xs"></div>
  <div class="panel p-sm" data-k="panel-sm"></div>
  <div class="panel p-lg" data-k="panel-lg"></div>
  <label class="label" data-k="label">Name</label>
  <p class="hint" data-k="hint">Help</p>
  <span class="badge" data-k="badge">New</span>
`;

interface Measure {
  height: number;
  minHeight: number;
  paddingInline: number;
  paddingInlineEnd: number;
  paddingBlock: number;
  padding: number;
  fontSize: number;
}

const measure = async (page: Page, region: string, fontSize = 16) => {
  await page.setContent(
    `<!doctype html><html><body style="font-size:${fontSize}px;line-height:1.5"><div ${region}>${MARKUP}</div><button class="btn" data-k="outside">Save</button></body></html>`,
  );
  await page.addStyleTag({ url: COMPONENT_STYLES_URL });

  return page.evaluate(() => {
    const read = (element: Element): Measure => {
      const styles = getComputedStyle(element);

      return {
        height: element.getBoundingClientRect().height,
        minHeight: Number.parseFloat(styles.minHeight),
        paddingInline: Number.parseFloat(styles.paddingInlineStart),
        paddingInlineEnd: Number.parseFloat(styles.paddingInlineEnd),
        paddingBlock: Number.parseFloat(styles.paddingBlockStart),
        padding: Number.parseFloat(styles.paddingTop),
        fontSize: Number.parseFloat(styles.fontSize),
      };
    };

    return Object.fromEntries(
      [...document.querySelectorAll("[data-k]")].map((element) => [element.getAttribute("data-k"), read(element)]),
    ) as Record<string, Measure>;
  });
};

const expectClose = (actual: number, expected: number, label: string) => {
  expect(Math.abs(actual - expected), `${label}: ${actual} against ${expected}`).toBeLessThanOrEqual(0.05);
};

test.describe("density", () => {
  /* The values each size step had when they were written as fixed lengths, so
     moving them onto the tokens changed nothing on a page that sets none. */
  test("renders every size step as before with no density token set", async ({ page }) => {
    const sizes = await measure(page, "");

    const expected: Record<string, Partial<Measure>> = {
      btn: {
        height: 40,
        minHeight: 40,
        paddingInline: 16,
        paddingBlock: 7,
        fontSize: 16,
      },
      "btn-sm": {
        height: 32,
        minHeight: 32,
        paddingInline: 12,
        paddingBlock: 4,
        fontSize: 14,
      },
      "btn-lg": {
        height: 48,
        minHeight: 48,
        paddingInline: 20,
        paddingBlock: 9,
        fontSize: 17,
      },
      ipt: { height: 40, paddingInline: 12, paddingBlock: 8, fontSize: 16 },
      "ipt-sm": {
        height: 32,
        paddingInline: 10,
        paddingBlock: 4,
        fontSize: 14,
      },
      "ipt-lg": {
        height: 48,
        paddingInline: 16,
        paddingBlock: 10,
        fontSize: 17,
      },
      textarea: {
        minHeight: 112,
        paddingInline: 12,
        paddingBlock: 8,
        fontSize: 16,
      },
      "textarea-sm": {
        minHeight: 112,
        paddingInline: 10,
        paddingBlock: 4,
        fontSize: 14,
      },
      select: {
        height: 40,
        paddingInline: 12,
        paddingInlineEnd: 40,
        paddingBlock: 8,
        fontSize: 16,
      },
      "select-sm": {
        height: 32,
        paddingInline: 10,
        paddingInlineEnd: 40,
        paddingBlock: 4,
        fontSize: 14,
      },
      "select-lg": {
        height: 48,
        paddingInline: 16,
        paddingInlineEnd: 40,
        paddingBlock: 10,
        fontSize: 17,
      },
      group: { minHeight: 40, paddingInline: 12, fontSize: 16 },
      "group-sm": { minHeight: 32, paddingInline: 10, fontSize: 14 },
      "group-sm-ipt": { fontSize: 14 },
      "group-sm-btn": { fontSize: 14 },
      "group-lg": { minHeight: 48, paddingInline: 16, fontSize: 17 },
      card: { padding: 20 },
      "card-xs": { padding: 8 },
      "card-sm": { padding: 12 },
      "card-lg": { padding: 32 },
      panel: { padding: 16 },
      "panel-xs": { padding: 4 },
      "panel-sm": { padding: 8 },
      "panel-lg": { padding: 24 },
      label: { fontSize: 16 },
      hint: { fontSize: 14 },
      badge: { fontSize: 12 },
    };

    for (const [key, values] of Object.entries(expected)) {
      for (const [property, value] of Object.entries(values)) {
        expectClose(sizes[key][property as keyof Measure], value, `${key} ${property}`);
      }
    }
  });

  /* With no `--control-text`, a control's text follows the page's at the
     default step and keeps its fixed size at the others, as before. */
  test("lets a control inherit larger page text with no density token set", async ({ page }) => {
    const sizes = await measure(page, "", 18);

    expectClose(sizes.btn.fontSize, 18, "btn");
    expectClose(sizes.btn.height, 43, "btn height: 27px of line and 14px of padding over the floor");
    expectClose(sizes["btn-sm"].fontSize, 14, "btn-sm");
    expectClose(sizes.ipt.fontSize, 18, "ipt");
    expectClose(sizes.label.fontSize, 16, "label");
  });

  test("sizes every component inside a compact region from its tokens", async ({ page }) => {
    const sizes = await measure(page, 'class="compact"');

    // --spacing 0.2rem, --control-height 2rem, --control-text 0.875rem.
    const expected: Record<string, Partial<Measure>> = {
      btn: { height: 32, paddingInline: 12.8, fontSize: 14 },
      "btn-sm": { height: 25.6, paddingInline: 9.6, fontSize: 12.25 },
      "btn-lg": { height: 38.4, paddingInline: 16, fontSize: 14.875 },
      ipt: { height: 32, paddingInline: 9.6, paddingBlock: 6.4, fontSize: 14 },
      "ipt-sm": { height: 25.6, paddingInline: 8, fontSize: 12.25 },
      "ipt-lg": { height: 38.4, paddingInline: 12.8, fontSize: 14.875 },
      textarea: { minHeight: 112, fontSize: 14 },
      select: { height: 32, paddingInlineEnd: 32, fontSize: 14 },
      group: { minHeight: 32, fontSize: 14 },
      "group-sm": { minHeight: 25.6, fontSize: 12.25 },
      "group-sm-ipt": { fontSize: 12.25 },
      "group-sm-btn": { fontSize: 12.25 },
      card: { padding: 16 },
      "card-sm": { padding: 9.6 },
      panel: { padding: 12.8 },
      label: { fontSize: 14 },
      hint: { fontSize: 12.25 },
      badge: { fontSize: 10.5 },
      outside: { height: 40, fontSize: 16 },
    };

    for (const [key, values] of Object.entries(expected)) {
      for (const [property, value] of Object.entries(values)) {
        expectClose(sizes[key][property as keyof Measure], value, `${key} ${property}`);
      }
    }
  });

  /* At a 1.5 line height the spacing padding a button falls back to lands
     under its height, so the heights above pass either way. A taller line
     tells them apart: without the padding the line leaves, a compact `.btn`
     would be 40.8px and a `.btn.lg` 45.75px. */
  test("fills a compact button's height under a taller line", async ({ page }) => {
    const sizes = await measure(page, 'class="compact" style="line-height:2"');

    expectClose(sizes.btn.height, 32, "btn");
    expectClose(sizes["btn-sm"].height, 25.6, "btn-sm");
    expectClose(sizes["btn-lg"].height, 38.4, "btn-lg");
  });

  /* A project's own density is the three tokens, with no class. */
  test("follows the tokens a project sets itself", async ({ page }) => {
    const sizes = await measure(page, 'style="--spacing:0.3rem;--control-height:3rem;--control-text:1.125rem"');

    expectClose(sizes.btn.height, 48, "btn");
    expectClose(sizes.btn.paddingInline, 19.2, "btn padding");
    expectClose(sizes.btn.fontSize, 18, "btn text");
    expectClose(sizes["btn-sm"].height, 38.4, "btn-sm");
    expectClose(sizes.ipt.height, 48, "ipt");
    expectClose(sizes.card.padding, 24, "card");
  });
});
