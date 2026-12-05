import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "./fixtures";
import {
  drawsCornerShape,
  expectSameColor,
  pixelStep,
  readSrgb,
  settleAnimations,
  stopTransitions,
} from "./test-utils";

/* A solo class exists for an element this package does not style, on a page
   that may never have loaded the base stylesheet. So unlike the aesthetic
   suite, which reads the shared playground fixtures, these build a blank page
   and load only the built files a consumer in that position would: an aesthetic
   entrypoint, and sometimes the theme. See docs/internal/model-adding-an-aesthetic.md#solo-classes. */
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const built = (file: string) => readFile(path.join(packageRoot, "dist", file), "utf8");

/* The sheets arrive after the first render, so every transitioned property
   animates in from its initial value, and a class toggled later animates too. A
   consumer's page has the sheet before it renders; waiting the transitions out
   reads what that page shows. */
const settle = (page: Page) => settleAnimations(page);

const load = async (page: Page, files: readonly string[], markup: string, extraCss = "") => {
  await page.setContent(`<!doctype html><html><body>${markup}</body></html>`);

  for (const file of files) {
    // oxlint-disable-next-line no-await-in-loop -- source order is the contract, so the sheets load in turn.
    await page.addStyleTag({ content: await built(file) });
  }
  if (extraCss) {
    await page.addStyleTag({ content: extraCss });
  }

  await settle(page);
};

const read = (page: Page, selector: string, properties: readonly string[]) =>
  page
    .locator(selector)
    .evaluate(
      (element, names: readonly string[]) =>
        Object.fromEntries(names.map((name) => [name, getComputedStyle(element).getPropertyValue(name)])),
      properties,
    );

/* See the glass suite in aesthetics.spec.ts: only Chromium reports reduced
   transparency here, so only Chromium needs it emulated away. */
const allowTransparency = async (page: Page, browserName: string) => {
  if (browserName !== "chromium") {
    return;
  }

  const session = await page.context().newCDPSession(page);

  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "no-preference" }],
  });
};

const ALL_SOLO = `
  <div id="glass" class="glass-solo">glass</div>
  <div id="neobrutalism" class="neobrutalism-solo">neobrutalism</div>
  <div id="pixel" class="pixel-solo">pixel</div>
  <div id="chunky-tile" class="chunky-tile-solo">chunky tile</div>
  <div id="cyber" class="cyber-solo">cyber</div>
  <div id="sketch" class="sketch-solo">sketch</div>
`;

test.describe("solo utilities", () => {
  test("paint each aesthetic onto a bare element with no other stylesheet", async ({ page, browserName }) => {
    await allowTransparency(page, browserName);
    await load(page, ["aesthetics/index.css"], ALL_SOLO);

    const properties = [
      "backdrop-filter",
      "-webkit-backdrop-filter",
      "background-color",
      "border-top-width",
      "border-top-left-radius",
      "border-top-right-radius",
      "box-shadow",
      "clip-path",
      "corner-shape",
      "font-family",
      "text-shadow",
    ];
    const glass = await read(page, "#glass", properties);
    const neobrutalism = await read(page, "#neobrutalism", properties);
    const pixel = await read(page, "#pixel", properties);
    const tile = await read(page, "#chunky-tile", properties);
    const cyber = await read(page, "#cyber", properties);
    const sketch = await read(page, "#sketch", properties);

    const backdrop =
      glass["backdrop-filter"] && glass["backdrop-filter"] !== "none"
        ? glass["backdrop-filter"]
        : glass["-webkit-backdrop-filter"];

    expect(backdrop, "glass blurs").toContain("blur(14px)");
    expect(readSrgb(glass["background-color"]!).alpha, "glass is translucent").toBeLessThan(1);
    expect(glass["border-top-left-radius"], "glass corner").toBe("16px");
    expect(glass["border-top-width"], "glass hairline").toBe("1px");

    expect(neobrutalism["border-top-width"], "neobrutalism line").toBe("2px");
    expect(neobrutalism["border-top-left-radius"], "neobrutalism corner").toBe("0px");
    expect(neobrutalism["box-shadow"], "neobrutalism slab").toMatch(/\b4px 4px 0px 0px\b/);

    /* The ring replaces the border; the stepped clip is an action's, below. */
    expect(pixel["clip-path"], "a pixel container is not clipped").toBe("none");
    expect(pixel["border-top-width"], "pixel border").toBe("0px");
    expect(pixel["box-shadow"], "pixel ring").toMatch(/inset|0px 0px 0px 4px/);
    expect(pixel["font-family"], "pixel font falls back to monospace").toContain("monospace");

    expect(tile["border-top-left-radius"], "tile corner").toBe("12px");
    expect(tile["border-top-width"], "tile line").toBe("2px");
    expect(tile["box-shadow"], "tile bar").toMatch(/\b0px 4px 0px 0px\b/);

    expect(cyber["border-top-width"], "cyber line").toBe("1px");
    expect(cyber["box-shadow"], "cyber glow").toMatch(/\b0px 0px 8px 1px\b/);
    /* A pane takes the surface diagonal: top-right and bottom-left. */
    expect(cyber["border-top-left-radius"], "cyber top-left").toBe("0px");
    if (await drawsCornerShape(page)) {
      expect(cyber["corner-shape"], "cyber bevel").toBe("superellipse(0)");
      expect(cyber["border-top-right-radius"], "cyber cut").toBe("min(10px, 25%)");
    } else {
      expect(cyber["border-top-right-radius"], "cyber squares where no bevel is drawn").toBe("0px");
    }

    expect(sketch["border-top-width"], "sketch line").toBe("1px");
    expect(sketch["border-top-left-radius"], "sketch uneven corner").toBe("80px 3px");
    expect(sketch["box-shadow"], "sketch offset").toMatch(/\b2px 2px 0px 0px\b/);
    /* The neutral depth colour, as the aesthetic class casts it, not the opaque
       ink: in full ink the pane read as a neobrutalist slab. */
    expect(
      readSrgb(sketch["box-shadow"]!.match(/^[a-z]+\([^)]*\)/)![0]).alpha,
      "sketch shadow is the depth colour",
    ).toBeLessThan(1);
    expect(sketch["font-family"], "sketch font falls back to cursive").toContain("cursive");
  });

  /* The colours are the theme's foundation tokens with the shipped literal as
     the fallback: the theme is followed where it is loaded, and the look still
     renders where it is not. */
  test("follow the theme where it is loaded, and fall back to the shipped look where it is not", async ({ page }) => {
    await load(page, ["aesthetics/neobrutalism.css"], `<div id="solo" class="neobrutalism-solo">x</div>`);

    const bare = await read(page, "#solo", ["border-top-color"]);

    /* No `color-scheme` in scope resolves the light half of `light-dark()`. */
    expectSameColor(bare["border-top-color"]!, "oklch(0.145 0 0)", "light ink with no theme");

    await load(page, ["theme.css", "aesthetics/neobrutalism.css"], `<div id="solo" class="neobrutalism-solo">x</div>`);
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await settle(page);

    const dark = await read(page, "#solo", ["border-top-color"]);

    expectSameColor(dark["border-top-color"]!, "oklch(0.985 0 0)", "dark ink from the theme");

    await page.evaluate(() => {
      document.documentElement.classList.remove("dark");
      document.documentElement.style.setProperty("--color-neutral-950", "rgb(255 0 0)");
    });
    await settle(page);

    const themed = await read(page, "#solo", ["border-top-color"]);

    expectSameColor(themed["border-top-color"]!, "rgb(255, 0, 0)", "a themed foundation token is followed");
  });

  test("uses a solid border in forced colors without the theme stylesheet", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await load(page, ["aesthetics/sketch.css"], `<div id="solo" class="sketch-solo">x</div>`);

    expect((await read(page, "#solo", ["border-top-style"]))["border-top-style"]).toBe("solid");
  });

  test("take each knob from an ancestor", async ({ page }) => {
    await load(
      page,
      ["aesthetics/index.css"],
      `<div style="--glass-radius-surface: 2rem; --neo-offset: 6px; --pixel-unit: 6px; --tile-lift: 6px; --tile-radius: 1rem; --cyber-glow: 20px">${ALL_SOLO}</div>`,
    );

    const radius = ["border-top-left-radius"];
    const shadow = ["box-shadow"];

    expect((await read(page, "#glass", radius))["border-top-left-radius"], "glass corner").toBe("32px");
    expect((await read(page, "#neobrutalism", shadow))["box-shadow"], "neobrutalism offset").toMatch(
      /\b6px 6px 0px 0px\b/,
    );
    expect((await read(page, "#pixel", shadow))["box-shadow"], "pixel unit").toMatch(/\b6px\b/);
    expect((await read(page, "#chunky-tile", shadow))["box-shadow"], "tile lift").toMatch(/\b0px 6px 0px 0px\b/);
    expect((await read(page, "#chunky-tile", radius))["border-top-left-radius"], "tile corner").toBe("16px");
    expect((await read(page, "#cyber", shadow))["box-shadow"], "cyber glow").toMatch(/\b0px 0px 20px 1px\b/);
  });

  /* The whole reason a solo class reads no `--ui-*` or `--elevation-color`: an
     ancestor aesthetic declares both, and a solo element has to look the same
     inside any of them. */
  test("ignore the shared tokens an ancestor aesthetic declares", async ({ page }) => {
    await load(
      page,
      ["aesthetics/index.css"],
      `<div class="pixel"><div id="in-pixel" class="glass-solo">x</div></div>
       <div class="chunky-tile"><div id="in-tile" class="glass-solo">x</div></div>
       <div id="alone" class="glass-solo">x</div>`,
    );

    const inPixel = await read(page, "#in-pixel", ["border-top-left-radius"]);
    const inTile = await read(page, "#in-tile", ["box-shadow"]);
    const alone = await read(page, "#alone", ["box-shadow"]);

    expect(inPixel["border-top-left-radius"], "pixel's zero radius does not reach it").toBe("16px");
    expect(inTile["box-shadow"], "chunky tile's black depth colour does not reach it").toBe(alone["box-shadow"]);
  });

  /* The foreign component this exists for writes its own unlayered rules. A
     single unlayered class beats a zero-specificity rule wherever the two load,
     which is why the solo classes are not in a cascade layer. */
  test("win against a foreign component's zero-specificity rules loaded after them", async ({ page }) => {
    await load(
      page,
      ["aesthetics/glass.css"],
      `<div id="toast" class="foreign-toast glass-solo">x</div>`,
      ":where(.foreign-toast) { border-radius: 3px; border: 5px solid red; background-color: red; }",
    );

    const toast = await read(page, "#toast", ["border-top-left-radius", "border-top-width"]);

    expect(toast["border-top-left-radius"], "corner").toBe("16px");
    expect(toast["border-top-width"], "edge").toBe("1px");
  });

  /* An action presses; a container clicked to dismiss does not, and neither
     does a disabled action. A held pointer is what drives `:active`. The press
     is the independent `translate`, so an element's own `transform` is left
     alone. */
  test("press an action, and neither a container nor a disabled action", async ({ page }) => {
    await load(
      page,
      ["aesthetics/neobrutalism.css"],
      `<button id="action" class="neobrutalism-solo" style="margin: 40px">Go</button>
       <div id="container" class="neobrutalism-solo" style="margin: 40px">Toast</div>
       <button id="disabled" class="neobrutalism-solo" style="margin: 40px" disabled>Off</button>`,
    );

    /* The pressed state itself, not a frame of the travel into it: with no
       transition the value is final once the element matches `:active`, so a
       press that never comes fails rather than timing out, and one that does
       is not missed by a slow engine. */
    await stopTransitions(page);

    const pressed = async (selector: string) => {
      const target = page.locator(selector);

      await target.hover();
      await page.mouse.down();

      try {
        return await target.evaluate((node) => ({
          active: node.matches(":active"),
          translate: getComputedStyle(node).translate,
        }));
      } finally {
        await page.mouse.up();
      }
    };

    const action = await pressed("#action");
    const container = await pressed("#container");

    expect(action, "action").toEqual({ active: true, translate: "4px 4px" });
    expect(container.active, "the container is held").toBe(true);
    expect(container.translate, "container").not.toBe("4px 4px");
    expect((await pressed("#disabled")).translate, "disabled action").not.toBe("4px 4px");
  });

  /* `.disabled` and `[data-disabled]` are the documented ways to disable what
     has no `disabled` attribute, such as a link or a `role="button"` element,
     and `box` honours both. The solo presses checked only the attribute and
     `aria-disabled`, so an action marked disabled either way still sank when
     clicked. Transitions are off, so the press reads at once; inline-block,
     since WebKit reports no `translate` or `scale` for an inline box. */
  for (const aesthetic of ["neobrutalism", "chunky-tile", "cyber"]) {
    test(`${aesthetic}: press no action disabled by class or data attribute`, async ({ page }) => {
      const solo = `${aesthetic}-solo`;

      await load(
        page,
        [`aesthetics/${aesthetic}.css`],
        `<span role="button" tabindex="0" id="action" class="${solo}" style="display: inline-block; margin: 40px; transition: none">Go</span>
         <span role="button" tabindex="0" id="class" class="${solo} disabled" style="display: inline-block; margin: 40px; transition: none">Off</span>
         <span role="button" tabindex="0" id="data" class="${solo}" data-disabled style="display: inline-block; margin: 40px; transition: none">Off</span>`,
      );

      // Neobrutalism and chunky tile press by `translate`, cyber by `scale`.
      const motionWhileHeld = async (selector: string) => {
        const target = page.locator(selector);

        await target.hover();
        await page.mouse.down();

        try {
          return await target.evaluate(
            (node) => `${getComputedStyle(node).translate} | ${getComputedStyle(node).scale}`,
          );
        } finally {
          await page.mouse.up();
        }
      };

      expect(await motionWhileHeld("#action"), "an enabled action presses").not.toBe("none | none");
      expect(await motionWhileHeld("#class"), ".disabled").toBe("none | none");
      expect(await motionWhileHeld("#data"), "[data-disabled]").toBe("none | none");
    });
  }

  /* A toast library animates its own element -- a fade, a slide, a height --
     and a solo class on it wrote `transition` whole, which replaced that list
     with the press's, so the toast stopped animating. Only an action, which
     presses, takes the press's transition, and the press moves `translate`
     and `scale`, so an element's own `transform` stays its own. */
  test("leave a container's own transition and transform alone", async ({ page }) => {
    const solos = ["glass", "neobrutalism", "pixel", "chunky-tile", "cyber", "sketch"];

    await load(
      page,
      ["aesthetics/index.css"],
      solos.map((name) => `<div data-toast class="${name}-solo" id="${name}">toast</div>`).join(""),
      ":where([data-toast]) { transition: opacity 0.4s, transform 0.4s, height 0.4s; transform: translateY(2px); }",
    );

    for (const name of solos) {
      // oxlint-disable-next-line no-await-in-loop -- one read per solo class.
      const styles = await read(page, `#${name}`, ["transition-property", "transition-duration", "transform"]);

      expect(styles["transition-property"], `${name}-solo keeps the toast's transitions`).toBe(
        "opacity, transform, height",
      );
      expect(styles["transition-duration"], `${name}-solo keeps their durations`).toBe("0.4s, 0.4s, 0.4s");
      expect(styles.transform, `${name}-solo keeps the toast's transform`).toBe("matrix(1, 0, 0, 1, 0, 2)");
    }
  });

  /* Reduced motion removes a press's motion, never the press: the slab still
     collapses, the element still lands where it was, and cyber's still gives
     under the pointer, at once. */
  /* A browser leaves backgrounds off paper and moves text towards the paper's
     colour unless told the colours are the design. `box` says so for every
     component; a solo class composes its own plate, so it has to say it too, or
     a solid solo element prints its contrast label greyed, on no plate. */
  test("print each solid element as drawn", async ({ page }) => {
    await load(page, ["aesthetics/index.css"], ALL_SOLO.replaceAll('-solo"', '-solo solid primary"'));
    await page.emulateMedia({ media: "print" });

    for (const id of ["glass", "neobrutalism", "pixel", "chunky-tile", "cyber", "sketch"]) {
      // oxlint-disable-next-line no-await-in-loop -- one read per element, named in the failure.
      const style = await read(page, `#${id}`, ["print-color-adjust", "-webkit-print-color-adjust"]);

      expect(style["print-color-adjust"] || style["-webkit-print-color-adjust"], id).toBe("exact");
    }
  });

  test("press at once under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await load(
      page,
      ["aesthetics/index.css"],
      `<button id="neobrutalism" class="neobrutalism-solo" style="margin: 40px">Go</button>
       <button id="chunky-tile" class="chunky-tile-solo" style="margin: 40px">Go</button>
       <button id="cyber" class="cyber-solo" style="margin: 40px">Go</button>`,
    );

    for (const [name, travel, scale] of [
      ["neobrutalism", "4px 4px", "none"],
      ["chunky-tile", "0px 4px", "none"],
      ["cyber", "none", "0.97"],
    ] as const) {
      const target = page.locator(`#${name}`);

      // oxlint-disable-next-line no-await-in-loop -- one press at a time.
      await target.hover();
      // oxlint-disable-next-line no-await-in-loop -- one press at a time.
      await page.mouse.down();

      try {
        // oxlint-disable-next-line no-await-in-loop -- one press at a time.
        const pressed = await target.evaluate(async (node) => {
          await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          const styles = getComputedStyle(node);

          return {
            durations: styles.transitionDuration,
            translate: styles.translate,
            scale: styles.scale,
            shadow: styles.boxShadow,
          };
        });

        /* Read once, two frames in, without polling: a press still animating
           over the normal duration would read part of the way there. */
        expect(pressed.translate, `${name} travels`).toBe(travel);
        expect(pressed.scale, `${name} gives`).toBe(scale);
        if (travel !== "none") {
          expect(pressed.shadow, `${name} slab collapses`).toMatch(/\b0px 0px 0px 0px\b/);
        }
        for (const duration of pressed.durations.split(",")) {
          expect(Number.parseFloat(duration), `${name} transition ${pressed.durations}`).toBeLessThan(0.001);
        }
      } finally {
        // oxlint-disable-next-line no-await-in-loop -- one press at a time.
        await page.mouse.up();
      }
    }
  });

  /* The same split the aesthetic class draws between controls and surfaces:
     an action cuts the opposite diagonal to a pane. */
  test("cut a cyber action on the control diagonal", async ({ page }) => {
    await load(page, ["aesthetics/cyber.css"], `<button id="action" class="cyber-solo">Go</button>`);

    const action = await read(page, "#action", ["border-top-left-radius", "border-top-right-radius"]);

    const cuts = await drawsCornerShape(page);

    expect(action["border-top-left-radius"], "top-left").toBe(cuts ? "min(10px, 25%)" : "0px");
    expect(action["border-top-right-radius"], "top-right").toBe("0px");
  });

  /* The same split between controls and surfaces: an action takes the expressive
     control outline while a container takes the subtle surface outline. */
  test("give a sketch action the control outline and a container the surface outline", async ({ page }) => {
    await load(
      page,
      ["aesthetics/sketch.css"],
      `<button id="action" class="sketch-solo">Go</button><div id="container" class="sketch-solo">Pane</div>`,
    );

    const action = await read(page, "#action", ["border-top-left-radius"]);
    const container = await read(page, "#container", ["border-top-left-radius"]);

    expect(action["border-top-left-radius"], "action control radius").toBe("255px 15px");
    expect(container["border-top-left-radius"], "container surface radius").toBe("80px 3px");
  });

  test("draws rounded contours on sketch-solo when paired with sketch-rounded", async ({ page }) => {
    await load(
      page,
      ["aesthetics/sketch.css"],
      '<button id="action" class="sketch-solo sketch-rounded">Go</button><div id="container" class="sketch-solo sketch-rounded">Pane</div><button id="custom" class="sketch-solo sketch-rounded" style="--sketch-radius-rounded: 10px">Custom</button>',
    );

    const action = await read(page, "#action", ["border-top-left-radius"]);
    const container = await read(page, "#container", ["border-top-left-radius"]);
    const custom = await read(page, "#custom", ["border-top-left-radius"]);

    expect(action["border-top-left-radius"], "action rounded radius").toBe("26px 12px");
    expect(container["border-top-left-radius"], "container rounded surface radius").toBe("38px 16px");
    expect(custom["border-top-left-radius"], "custom knob overrides").toBe("10px");
  });

  test("weight chunky tile's label on an action only", async ({ page }) => {
    await load(
      page,
      ["aesthetics/chunky-tile.css"],
      `<button id="action" class="chunky-tile-solo">Go</button><div id="container" class="chunky-tile-solo">Toast</div>`,
    );

    expect((await read(page, "#action", ["font-weight"]))["font-weight"], "action").toBe("800");
    expect((await read(page, "#container", ["font-weight"]))["font-weight"], "container").toBe("400");
  });

  /* `clip-path` cuts everything outside the shape, so on a container it cut
     off what the element holds: a menu, a pinned badge, a child's focus ring.
     As under `.pixel`, only an action takes the stepped corner. */
  test("clip only a pixel action, so a pixel container keeps what it holds", async ({ page }) => {
    await load(
      page,
      ["aesthetics/pixel.css"],
      `<div id="pane" class="pixel-solo" style="position: relative; width: 120px; height: 60px">
         <span id="pinned" style="position: absolute; top: -8px; right: -8px; width: 16px; height: 16px; background: red"></span>
       </div>
       <button id="action" class="pixel-solo">Go</button>
       <a id="link" class="pixel-solo" href="#">Go</a>`,
    );

    const pane = await read(page, "#pane", ["clip-path", "border-top-width", "box-shadow"]);

    expect(pane["clip-path"], "a container takes no clip").toBe("none");
    expect(pane["border-top-width"], "and the ring for its edge").toBe("0px");
    expect(pane["box-shadow"]).toMatch(/inset/);
    for (const [selector, label] of [
      ["#action", "a button"],
      ["#link", "a link"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one page, read in turn.
      const styles = await read(page, selector!, ["clip-path", "border-top-left-radius", "corner-shape"]);

      expect(
        pixelStep({
          clipPath: styles["clip-path"]!,
          borderTopLeftRadius: styles["border-top-left-radius"]!,
          cornerShape: styles["corner-shape"]!,
        }),
        label,
      ).toBe("4px");
    }

    /* The pinned corner past the edge paints: the topmost element there is it. */
    const hit = await page.evaluate(() => {
      const box = document.querySelector("#pane")!.getBoundingClientRect();

      return document.elementFromPoint(box.right + 4, box.top - 4)?.id;
    });

    expect(hit).toBe("pinned");
  });

  /* Where the engine draws `corner-shape: notch`, an action's step is its
     shape and clips nothing, so a badge pinned past its corner paints. */
  test("paint a badge pinned past a pixel action's corner where the notch is drawn", async ({ page }) => {
    await load(
      page,
      ["aesthetics/pixel.css"],
      `<button id="action" class="pixel-solo" style="position: relative; margin: 2rem">Go
         <span id="badge" style="position: absolute; top: -8px; right: -10px; width: 16px; height: 16px; background: red"></span>
       </button>`,
    );
    test.skip(!(await page.evaluate(() => CSS.supports("corner-shape", "notch"))), "no corner-shape: notch");

    const hit = await page.evaluate(() => {
      const box = document.querySelector("#action")!.getBoundingClientRect();

      return document.elementFromPoint(box.right + 4, box.top - 4)?.id;
    });

    expect(hit).toBe("badge");
  });

  /* The clip takes the focus outline with it, so a focused pixel element draws
     focus as a second inset layer under its ring. */
  test("give a focused pixel element a focus ring the clip cannot remove", async ({ page }) => {
    await load(page, ["aesthetics/pixel.css"], `<button id="pixel" class="pixel-solo">Go</button>`);

    const resting = (await read(page, "#pixel", ["box-shadow"]))["box-shadow"]!;

    await page.keyboard.press("Tab");
    await expect(page.locator("#pixel")).toBeFocused();

    const focused = (await read(page, "#pixel", ["box-shadow"]))["box-shadow"]!;

    /* The fill is an inset layer too, under everything else. */
    expect(resting.match(/inset/g), "the ring and the fill at rest").toHaveLength(2);
    expect(focused.match(/inset/g), "ring, focus layer, its inner line, and the fill").toHaveLength(4);
    expect(focused, "focus layer is wider than the ring").toMatch(/\b7px\b/);
    expect(focused, "the inner line is wider again").toMatch(/\b9px\b/);
  });

  /* The ring is a box shadow, and forced colours remove every one. An outline
     stands in for it and the clip goes, so the element keeps an edge. */
  test("keep a pixel element's edge in forced colors", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await load(page, ["aesthetics/pixel.css"], `<div id="pixel" class="pixel-solo">pixel</div>`);

    const styles = await read(page, "#pixel", ["outline-style", "outline-width", "outline-offset", "clip-path"]);

    expect(styles["outline-style"]).toBe("solid");
    expect(styles["outline-width"]).toBe("4px");
    expect(styles["outline-offset"], "drawn inward, so nothing moves").toBe("-4px");
    expect(styles["clip-path"]).toBe("none");
  });

  /* Forced colours keep a background's alpha, in Chromium at least, so the
     translucent ground stayed translucent over whatever was behind it. They
     take the reduced-transparency branch instead. */
  test("ground a glass element opaquely in forced colors", async ({ page, browserName }) => {
    if (browserName === "chromium") {
      const session = await page.context().newCDPSession(page);

      await session.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "forced-colors", value: "active" },
          { name: "prefers-reduced-transparency", value: "no-preference" },
        ],
      });
    } else {
      await page.emulateMedia({ forcedColors: "active" });
    }
    await load(
      page,
      ["aesthetics/glass.css"],
      `<div id="glass" class="glass-solo">glass</div><div id="liquid" class="glass-solo glass-liquid">liquid</div>`,
    );
    test.skip(
      !(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)),
      "engine cannot emulate forced colors",
    );

    for (const selector of ["#glass", "#liquid"]) {
      // oxlint-disable-next-line no-await-in-loop -- two reads, in turn.
      const styles = await read(page, selector, ["background-color", "backdrop-filter", "-webkit-backdrop-filter"]);

      expect(readSrgb(styles["background-color"]!).alpha, `${selector} ground is opaque`).toBe(1);
      expect(styles["backdrop-filter"], `${selector} blurs nothing`).toMatch(/^(none)?$/);
      expect(styles["-webkit-backdrop-filter"] ?? "", `${selector} blurs nothing, prefixed`).toMatch(/^(none)?$/);
    }

    /* The liquid pane blurs and bends through its two layers, not the host. */
    const layers = await page.locator("#liquid").evaluate((element) =>
      ["::before", "::after"].map((pseudo) => {
        const style = getComputedStyle(element, pseudo);

        return {
          pseudo,
          filter: style.getPropertyValue("backdrop-filter"),
          prefixed: style.getPropertyValue("-webkit-backdrop-filter"),
        };
      }),
    );

    for (const { pseudo, filter, prefixed } of layers) {
      expect(filter, `#liquid${pseudo} blurs nothing`).toMatch(/^(none)?$/);
      expect(prefixed, `#liquid${pseudo} blurs nothing, prefixed`).toMatch(/^(none)?$/);
    }
  });

  /* A solo class composes with what the element is asked to be, the way a
     component does: presentation from the element or a container, the intent
     on the element, the element's own elevation. See
     docs/internal/model-adding-an-aesthetic.md#solo-classes. */
  test.describe("composition", () => {
    const SHEETS = ["index.css", "aesthetics/index.css"] as const;
    const HOST = ".host { background-color: rgb(1, 2, 3); color: rgb(4, 5, 6); }";
    /* The colour of each layer of a box shadow, in order. */
    const shadowColors = (shadow: string) => shadow.match(/[a-z]+\([^)]*\)/g) ?? [];
    const resolve = (page: Page, color: string) =>
      page.evaluate((value) => {
        const probe = document.createElement("span");

        probe.style.color = value;
        document.body.append(probe);

        const resolved = getComputedStyle(probe).color;

        probe.remove();

        return resolved;
      }, color);

    test("leaves an unclassed element's own background and text alone", async ({ page }) => {
      await load(
        page,
        SHEETS,
        ["neobrutalism", "pixel", "chunky-tile", "cyber", "sketch"]
          .map((name) => `<div id="${name}" class="host ${name}-solo">x</div>`)
          .join(""),
        HOST,
      );

      /* oxlint-disable no-await-in-loop -- five reads of one page. */
      for (const name of ["neobrutalism", "pixel", "chunky-tile", "cyber", "sketch"]) {
        const styles = await read(page, `#${name}`, ["background-color", "color", "box-shadow"]);

        expect(styles["background-color"], `${name} background`).toBe("rgb(1, 2, 3)");
        expect(styles.color, `${name} text`).toBe("rgb(4, 5, 6)");
        expect(readSrgb(shadowColors(styles["box-shadow"]!).at(-1)!).alpha, `${name} paints no fill`).toBe(0);
      }
      /* oxlint-enable no-await-in-loop */
    });

    test("answers the edge axis on the element", async ({ page }) => {
      await load(
        page,
        SHEETS,
        `<div id="border" class="neobrutalism-solo edgeless">x</div>
         <div id="ring" class="pixel-solo edgeless">x</div>
         <div id="glass" class="glass-solo edgeless">x</div>`,
      );

      const border = await read(page, "#border", ["border-top-color", "box-shadow"]);
      const ring = (await read(page, "#ring", ["box-shadow"]))["box-shadow"]!;
      const glass = (await read(page, "#glass", ["border-top-color"]))["border-top-color"]!;

      expect(readSrgb(border["border-top-color"]!).alpha, "no line").toBe(0);
      expect(border["box-shadow"], "the slab is depth, and stays").toMatch(/\b4px 4px 0px 0px\b/);
      expect(readSrgb(shadowColors(ring)[0]!).alpha, "no ring").toBe(0);
      expect(readSrgb(glass).alpha, "no hairline").toBe(0);
    });

    test("fills and colours from the element's own fill and intent", async ({ page, browserName }) => {
      await allowTransparency(page, browserName);
      await load(
        page,
        SHEETS,
        `<div id="solid" class="host neobrutalism-solo solid success">x</div>
         <div id="soft" class="host chunky-tile-solo soft success">x</div>
         <div id="glass" class="glass-solo solid success">x</div>`,
        HOST,
      );

      const success = await resolve(page, "var(--color-success)");
      const contrast = await resolve(page, "var(--color-success-contrast)");
      const solid = await read(page, "#solid", ["box-shadow", "color", "border-top-color", "background-color"]);
      const soft = (await read(page, "#soft", ["box-shadow"]))["box-shadow"]!;
      const glass = await read(page, "#glass", ["background-color", "color"]);

      expectSameColor(shadowColors(solid["box-shadow"]!).at(-1)!, success, "the fill layer");
      expectSameColor(shadowColors(solid["box-shadow"]!)[0]!, success, "the slab takes the intent");
      expectSameColor(solid["border-top-color"]!, success, "the line takes the intent");
      expectSameColor(solid.color!, contrast, "the text is the contrast tone");
      expect(solid["background-color"], "the element's own background is under the fill").toBe("rgb(1, 2, 3)");
      expect(readSrgb(shadowColors(soft).at(-1)!).alpha, "a soft fill is a tint").toBeCloseTo(0.12, 2);
      expectSameColor(glass["background-color"]!, success, "a solid glass pane is opaque");
      expectSameColor(glass.color!, contrast, "with contrast text");
    });

    test("follows a container's presentation, and not a container's intent", async ({ page }) => {
      await load(
        page,
        SHEETS,
        `<div class="soft edgeless"><div id="cascaded" class="sketch-solo info">x</div></div>
         <div class="success solid"><div id="uncoloured" class="host cyber-solo">x</div></div>
         <div id="alone" class="cyber-solo solid">x</div>`,
        HOST,
      );

      const cascaded = await read(page, "#cascaded", ["box-shadow", "border-top-color"]);
      const uncoloured = await read(page, "#uncoloured", ["border-top-color", "box-shadow"]);
      const alone = await read(page, "#alone", ["border-top-color", "box-shadow"]);

      expect(readSrgb(shadowColors(cascaded["box-shadow"]!).at(-1)!).alpha, "the container's soft fill").toBeCloseTo(
        0.12,
        2,
      );
      expectSameColor(
        cascaded["border-top-color"]!,
        shadowColors(cascaded["box-shadow"]!).at(-1)!,
        "and its edgeless line is the fill's one coat",
      );
      /* A `.success` container leaves a component inside it neutral, so it
         leaves a solo element neutral too: same line and same fill as one that
         is solid on its own. */
      expectSameColor(uncoloured["border-top-color"]!, alone["border-top-color"]!, "the container's intent");
      expectSameColor(
        shadowColors(uncoloured["box-shadow"]!).at(-1)!,
        shadowColors(alone["box-shadow"]!).at(-1)!,
        "the neutral fill",
      );
    });

    test("scales its depth by the element's own elevation class", async ({ page }) => {
      await load(
        page,
        SHEETS,
        `<div id="flat" class="neobrutalism-solo flat">x</div>
         <div id="floating" class="chunky-tile-solo floating">x</div>
         <div class="flat"><div id="inside" class="sketch-solo">x</div></div>
         <div id="glow" class="cyber-solo flat">x</div>`,
      );

      expect((await read(page, "#flat", ["box-shadow"]))["box-shadow"], "no slab").toMatch(/\b0px 0px 0px 0px\b/);
      expect((await read(page, "#floating", ["box-shadow"]))["box-shadow"], "twice the bar").toMatch(
        /\b0px 8px 0px 0px\b/,
      );
      expect((await read(page, "#inside", ["box-shadow"]))["box-shadow"], "a container's does not reach it").toMatch(
        /\b2px 2px 0px 0px\b/,
      );
      expect((await read(page, "#glow", ["box-shadow"]))["box-shadow"], "the glow is not depth").toMatch(
        /\b0px 0px 8px 1px\b/,
      );
    });

    /* The classes it composes with are the theme's. With the aesthetic alone
       on the page they set nothing, so the edge, the fill, and the depth are
       the shipped look's. The text colour is still written, in the neutral
       ink, because the class is on the element. */
    test("paints the shipped look where the theme is not loaded", async ({ page }) => {
      await load(
        page,
        ["aesthetics/neobrutalism.css"],
        `<div id="plain" class="neobrutalism-solo">x</div><div id="classed" class="neobrutalism-solo solid success edgeless flat">x</div>`,
      );

      const properties = ["box-shadow", "border-top-color"];

      expect(await read(page, "#classed", properties)).toEqual(await read(page, "#plain", properties));
    });
  });

  /* A modifier beside a solo class is a token class too, and a token declared
     on the element inherits into what it holds. A component inside a solo
     element is not in that aesthetic's region and keeps the page's own look. */
  test("keep a modifier's tokens off the components inside a solo element", async ({ page }) => {
    await load(
      page,
      ["index.css", "aesthetics/index.css"],
      `<button id="plain" class="btn">Plain</button>
       <div class="sketch-solo sketch-rounded"><button id="sketch-first" class="btn">One</button><button id="sketch-second" class="btn">Two</button></div>
       <div class="glass-solo glass-liquid"><button id="liquid" class="btn">Liquid</button><div id="card" class="card">Card</div></div>`,
    );

    const radius = async (selector: string) => (await read(page, selector, ["border-radius"]))["border-radius"];
    const plain = await radius("#plain");

    expect(await radius("#sketch-first"), "first child of a rounded solo element").toBe(plain);
    expect(await radius("#sketch-second"), "the rotation does not reach it either").toBe(plain);
    expect(await radius("#liquid"), "inside a liquid solo element").toBe(plain);
    expect(
      await page.locator("#card").evaluate((element) => getComputedStyle(element, "::before").content),
      "and a card inside takes no layers",
    ).toBe("none");
  });
});
