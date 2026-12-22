import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { frisketBuild } from "../frisket-build";
import { expect, test, type Page } from "./fixtures";
import { settleAnimations } from "./test-utils";

/* A utility on an `@codenhub/icons` glyph beats the glyph's own rules. Since
   icons 0.5.0 those rules sit in `utilities.icons`, a sublayer of
   `utilities`, and the utilities this package generates sit in `utilities`
   itself, so `md:hidden` hides an icon and `size-6` sizes it, although the
   icon's `i[class^="ic-"]` outranks `.size-6` on specificity. Both stylesheets
   open with the same layer order, so the result does not depend on which one
   loads first. See docs/specs/css-packages.md.

   Both are built the way a project without Tailwind builds them, `frisket
   build` from one page, once with this package's source and once with icons'
   source, so each stays a stylesheet of its own and the load order can vary.
   Icons is not a dependency of this package; the debug app this suite serves
   depends on it, so its build is already in place when the suite runs. */
const executeFile = promisify(execFile);
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const iconsDist = path.join(packageRoot, "debug", "node_modules", "@codenhub", "icons", "dist");
// The command `frisket` installs, beside the module its root export names.
const FRISKET = path.join(path.dirname(createRequire(import.meta.url).resolve("frisket")), "cli.js");
const ICONS_CONFIG = [
  `import { icons } from ${JSON.stringify(pathToFileURL(path.join(iconsDist, "frisket.js")).href)};`,
  `import lucide from ${JSON.stringify(pathToFileURL(path.join(iconsDist, "data", "lucide.js")).href)};`,
  `export default { presets: [icons({ families: [lucide], defaultPrefix: "lucide" })] };`,
  "",
].join("\n");

const MARKUP = `
<i class="ic-x" data-testid="plain"></i>
<i class="ic-x md:hidden" data-testid="md-hidden"></i>
<i class="ic-x size-6" data-testid="size-6"></i>
`;

let styles = "";
let icons = "";

test.beforeAll(async () => {
  const project = await mkdtemp(path.join(tmpdir(), "styles-icons-"));
  try {
    await writeFile(path.join(project, "page.html"), MARKUP);
    await writeFile(path.join(project, "frisket.config.mjs"), ICONS_CONFIG);
    await executeFile(process.execPath, [FRISKET, "build", "--content", "page.html", "-o", "icons.css"], {
      cwd: project,
    });
    styles = frisketBuild({ "page.html": MARKUP });
    icons = await readFile(path.join(project, "icons.css"), "utf8");
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

const ORDERS = {
  "styles first": () => [styles, icons],
  "icons first": () => [icons, styles],
};

const load = async (page: Page, sheets: readonly string[]) => {
  await page.setContent(`<!doctype html><html><body style="font-size: 16px">${MARKUP}</body></html>`);
  for (const content of sheets) {
    // oxlint-disable-next-line no-await-in-loop -- source order is what the test varies, so the sheets load in turn.
    await page.addStyleTag({ content });
  }
  await settleAnimations(page);
};

const box = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluate((element) => {
    const styles = getComputedStyle(element);

    return { display: styles.display, width: styles.width };
  });

for (const [order, sheets] of Object.entries(ORDERS)) {
  test.describe(`icons, ${order}`, () => {
    test("a utility on an icon beats the icon's own rules", async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 640 });
      await load(page, sheets());

      expect(await box(page, "plain"), "the icon on its own").toEqual({ display: "inline-block", width: "16px" });
      expect((await box(page, "md-hidden")).display, "md:hidden on a wide screen").toBe("none");
      expect((await box(page, "size-6")).width, "size-6").toBe("24px");
    });

    test("a variant that does not apply leaves the icon as it is", async ({ page }) => {
      await page.setViewportSize({ width: 640, height: 640 });
      await load(page, sheets());

      expect(await box(page, "md-hidden"), "md:hidden on a narrow screen").toEqual({
        display: "inline-block",
        width: "16px",
      });
    });
  });
}
