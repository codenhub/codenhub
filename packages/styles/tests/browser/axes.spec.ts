import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "./fixtures";
import { flattenColor, getColorDistance, ORIGIN, readSrgb } from "./test-utils";

/* The registry says which axes each component reads. This asserts it, in both
   directions, and that pairing is the point: an axis listed as live must change
   what the component computes, and an axis left off must not.

   Written because the one-directional version of this test does not exist and
   its absence cost a release. `text-control` rewrote `--_edge` after `@apply
   box`, which dropped `--ui-border` out of the composition entirely, so `.edged`
   and `.edgeless` were inert on all six text controls and `--_d-border` was
   declared and never read on each of them. Every existing assertion passed:
   the classes resolved, the tokens were declared, the components rendered. The
   only observable symptom was that two documented classes did nothing, and
   nothing was looking for that. */

const packageRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

interface ComponentEntry {
  class: string;
  axes: ("fill" | "edge")[];
  axesTarget?: string;
  bounds?: { token: string; kind: "cap" | "floor"; value: string; escape: string | null; reason: string }[];
  composition?: "frame" | "none";
  default: { fill?: string; edge?: string; elevation: number };
  unsupported?: { axis: "fill" | "edge"; class: string; reason: string }[];
  modifiers?: string[];
  intents?: string[];
}

interface CompositionHelperEntry {
  class: string;
  modifiers?: string[];
  intents?: string[];
  extends?: string;
}

const registry = JSON.parse(await readFile(path.join(packageRoot, "registry.json"), "utf8")) as {
  components: ComponentEntry[];
  compositionHelpers?: CompositionHelperEntry[];
  boxStates?: string[];
  intents: Record<string, unknown>;
  modifiers: Record<string, string[] | Record<string, unknown>>;
};

const SURFACES_URL = `${ORIGIN}/surfaces/?env=vanilla`;

/* Every axis, and the class that moves a component off its published default in
   each. A component resting at one end is probed from the other, so the probe is
   always asking for a change rather than restating what is already there.

   A class the registry marks unsupported is dropped from the probe rather than
   asserted about: the package does not maintain what it renders, so requiring it
   to move would be testing an outcome nobody promised. */
const FILL_CLASSES = ["solid", "soft", "ghost"] as const;
const EDGE_CLASSES = ["edged", "edgeless"] as const;

const supported = (component: ComponentEntry, axis: "fill" | "edge", classes: readonly string[]) =>
  classes.filter((name) => !component.unsupported?.some((entry) => entry.axis === axis && entry.class === name));

/* The markup each component needs to paint at all. Anything not listed is a
   plain `<div>`, which is enough for a box. */
const TAGS: Record<string, string> = {
  ipt: "input",
  textarea: "textarea",
  select: "select",
  checkbox: "input",
  radio: "input",
  switch: "input",
  "data-table": "table",
  pre: "pre",
  code: "code",
  kbd: "kbd",
  quote: "blockquote",
  btn: "button",
  badge: "span",
};

const TYPES: Record<string, string> = { checkbox: "checkbox", radio: "radio", switch: "checkbox" };

type Painted = { background: string; borderColor: string; borderWidth: string };

/* Most components paint their own box. `axesTarget` exists for one that paints
   somewhere other than its own root -- none currently do, since `tooltip`'s
   bubble stopped being a `::after` pseudo-element and became a directly
   probeable `.tooltip-bubble` -- but the field stays generic rather than
   removed, so a future exception is data here rather than a branch. */
const readPainted = async (
  page: Page,
  className: string,
  tag: string,
  type: string | undefined,
  target: string | undefined,
) =>
  page.evaluate(
    ({ className: probeClass, tag: probeTag, target: probeTarget, type: probeType }) => {
      const host = document.querySelector('[data-testid="preview-root"]') ?? document.body;
      const element = document.createElement(probeTag);

      element.className = probeClass;

      if (probeType) {
        element.setAttribute("type", probeType);
      }

      element.textContent = "Probe";
      host.append(element);

      const styles = getComputedStyle(element, probeTarget ?? null);
      const painted = {
        background: styles.backgroundColor,
        borderColor: styles.borderTopColor,
        borderWidth: styles.borderTopWidth,
      };

      element.remove();

      return painted;
    },
    { className, tag, target, type },
  );

const differs = (left: Painted, right: Painted) =>
  getColorDistance(left.background, right.background) > 2 ||
  getColorDistance(left.borderColor, right.borderColor) > 2 ||
  left.borderWidth !== right.borderWidth;

test.describe("axes", () => {
  const painted = registry.components.filter((component) => component.composition !== "none");

  for (const component of painted) {
    const tag = TAGS[component.class] ?? "div";
    const type = TYPES[component.class];

    test(`${component.class} reads exactly the axes the registry publishes`, async ({ page }) => {
      await page.goto(SURFACES_URL);

      const target = component.axesTarget;
      const base = await readPainted(page, component.class, tag, type, target);

      const fillResults = await Promise.all(
        supported(component, "fill", FILL_CLASSES).map(async (fill) => ({
          fill,
          painted: await readPainted(page, `${component.class} ${fill}`, tag, type, target),
        })),
      );
      /* A full fill collapses the edge question by design (P3): the line fades
         out as the fill fills in, so `.solid.edged` and `.solid.edgeless` paint
         one box. A component that rests `.solid` is probed for its edge at the
         first quieter fill it supports, where a line has somewhere to show. It
         used to read as live at `.solid` only because the neutral probe drew a
         ring of its own translucent plate there, which was the defect. */
      const edgeFill =
        component.default?.fill === "solid"
          ? supported(component, "fill", FILL_CLASSES).find((fill) => fill !== "solid")
          : undefined;
      const edgeBase = edgeFill ? `${component.class} ${edgeFill}` : component.class;
      const edgeBasePainted = edgeFill ? await readPainted(page, edgeBase, tag, type, target) : base;
      const edgeResults = await Promise.all(
        supported(component, "edge", EDGE_CLASSES).map(async (edge) => ({
          edge,
          painted: await readPainted(page, `${edgeBase} ${edge}`, tag, type, target),
        })),
      );

      const fillMoves = fillResults.some((result) => differs(result.painted, base));
      const edgeMoves = edgeResults.some((result) => differs(result.painted, edgeBasePainted));

      expect(
        fillMoves,
        `${component.class}: registry says fill ${component.axes.includes("fill") ? "live" : "inert"}`,
      ).toBe(component.axes.includes("fill"));
      expect(
        edgeMoves,
        `${component.class}: registry says edge ${component.axes.includes("edge") ? "live" : "inert"}`,
      ).toBe(component.axes.includes("edge"));
    });
  }

  /* The bound behind a toggle's resting plate, generalized across all three:
     `checkbox`/`radio` raise their own cap to the same `40%` `.switch` was
     already measured against, for the same reason -- at `text-control`'s `6%`
     the resting fills collapsed toward one look. This is the measurement the
     cap is chosen against: three resting fills (`.ghost`, `.soft`, `.solid`)
     that separate from each other, both clearly below a checked plate.

     Measured on the composited pixel rather than the computed string, because a
     `color-mix()` carrying alpha says nothing about what the eye gets. */
  for (const control of ["checkbox", "radio", "switch"] as const) {
    test(`${control} resting fill separates by presentation, below a checked plate`, async ({ page }) => {
      await page.goto(SURFACES_URL);

      const read = await page.evaluate(
        ({ className, type }) => {
          const host = document.querySelector('[data-testid="preview-root"]') ?? document.body;
          const ground = getComputedStyle(document.body).backgroundColor;
          const probe = (extra: string, checked: boolean) => {
            const element = document.createElement("input");

            element.type = type;
            element.className = `${className} primary ${extra}`.trim();
            element.checked = checked;
            host.append(element);

            const background = getComputedStyle(element).backgroundColor;

            element.remove();

            return background;
          };

          return {
            checked: probe("", true),
            ghost: probe("ghost", false),
            ground,
            soft: probe("soft", false),
            solid: probe("solid", false),
          };
        },
        { className: control, type: control === "radio" ? "radio" : "checkbox" },
      );

      const ghost = flattenColor(read.ghost, read.ground);
      const soft = flattenColor(read.soft, read.ground);
      const solid = flattenColor(read.solid, read.ground);
      const checked = flattenColor(read.checked, read.ground);

      /* `.ghost` asks for zero fill, same as the page underneath it. */
      expect(getColorDistance(read.ground, ghost), `${control} ghost vs page ${read.ground}`).toBeLessThanOrEqual(2);

      /* Roughly 20 sRGB steps is a clearly visible difference, which is the
         threshold the hover step was measured against. Each neighbouring pair
         clears it, and the gap from a resting `.solid` to a checked plate is
         what keeps the two states from reading alike. */
      expect(getColorDistance(ghost, soft), `${control} ghost ${ghost} vs soft ${soft}`).toBeGreaterThan(10);
      expect(getColorDistance(soft, solid), `${control} soft ${soft} vs solid ${solid}`).toBeGreaterThan(20);
      expect(getColorDistance(solid, checked), `${control} solid ${solid} vs checked ${checked}`).toBeGreaterThan(40);
    });
  }

  /* `:checked` used to lift the fill bounds and let presentation keep deciding
     through them -- a checked `.soft` stayed a pale tint, the classic
     ring-and-dot radio. The stress-test pass found that cost more on a real,
     dense screen than it bought: three checked identities to learn instead of
     one. `:checked` now pins the fill, so every presentation composes the same
     checked plate, and that is what this asserts -- together with the mark
     staying readable on it, and the resting fill still separating by
     presentation (the test above), which is where the axis moved to instead. */
  for (const control of ["checkbox", "radio", "switch"] as const) {
    test(`${control} composes one checked fill regardless of presentation`, async ({ page }) => {
      await page.goto(SURFACES_URL);

      const read = await page.evaluate(
        ({ className, type }) => {
          const host = document.querySelector('[data-testid="preview-root"]') ?? document.body;
          const probe = (extra: string, checked: boolean) => {
            const element = document.createElement("input");

            element.type = type;
            element.className = `${className} ${extra}`.trim();
            element.checked = checked;
            host.append(element);

            const styles = getComputedStyle(element);
            const painted = { fill: styles.backgroundColor, mark: styles.color };

            element.remove();

            return painted;
          };

          return {
            ghostChecked: probe("ghost", true),
            softChecked: probe("soft", true),
            softResting: probe("soft", false),
            solidChecked: probe("solid", true),
            solidResting: probe("solid", false),
          };
        },
        { className: control, type: control === "radio" ? "radio" : "checkbox" },
      );

      const alpha = (color: string) => readSrgb(color).alpha;

      /* Every checked plate reaches the same, near-full fill, whatever
         presentation asked for -- the pin working. */
      expect(alpha(read.solidChecked.fill), `${control} checked .solid fills`).toBeGreaterThan(0.9);
      expect(
        getColorDistance(read.solidChecked.fill, read.softChecked.fill),
        `${control} checked .solid and .soft are the same plate`,
      ).toBeLessThanOrEqual(2);
      expect(
        getColorDistance(read.solidChecked.fill, read.ghostChecked.fill),
        `${control} checked .solid and .ghost are the same plate`,
      ).toBeLessThanOrEqual(2);

      /* The pin only applies once checked, so `.solid` still separates from its
         own resting plate. */
      expect(alpha(read.solidChecked.fill), `${control} .solid checked outfills its resting plate`).toBeGreaterThan(
        alpha(read.solidResting.fill),
      );

      /* The mark reads on every one of those plates, which is `--_on-fill`
         following the fill rather than a pinned contrast tone. */
      for (const [label, painted] of Object.entries(read)) {
        const ground = getColorDistance(painted.fill, painted.mark);

        expect(ground, `${control} ${label} mark is not its own ground`).toBeGreaterThan(20);
      }

      /* `.ghost` used to be unsupported here because a checked one was a mark
         on nothing; the pin gives it the same ground every other checked
         plate gets. */
      expect(alpha(read.ghostChecked.fill), `${control} checked .ghost still fills`).toBeGreaterThan(0.9);
      expect(alpha(read.softResting.fill), `${control} resting .soft still tints`).toBeGreaterThan(0);
    });
  }

  /* The two bounds with no escape. `.checkbox` and `.radio` keep their line
     whatever the edge class says, on the element or on a container, because an
     unchecked box is a transparent square and an unchecked radio a transparent
     circle: removing the line removes the control (WCAG 1.4.11). Published as
     unsupported rather than clamped quietly. */
  for (const control of ["checkbox", "radio"] as const) {
    test(`${control} keeps its line under .edgeless on the element and on a container`, async ({ page }) => {
      await page.goto(SURFACES_URL);

      const widths = await page.evaluate((className) => {
        const host = document.querySelector('[data-testid="preview-root"]') ?? document.body;
        const container = document.createElement("div");

        container.className = "edgeless";
        host.append(container);

        const build = (elementClass: string, parent: Element) => {
          const element = document.createElement("input");

          element.type = className === "radio" ? "radio" : "checkbox";
          element.className = elementClass;
          parent.append(element);

          const styles = getComputedStyle(element);

          return { color: styles.borderTopColor, width: styles.borderTopWidth };
        };

        const result = {
          cascaded: build(className, container),
          own: build(`${className} edgeless`, host),
        };

        container.remove();

        return result;
      }, control);

      for (const [source, measured] of Object.entries(widths)) {
        expect(Number.parseFloat(measured.width), `${control} ${source} border width`).toBeGreaterThan(0);
        expect(readSrgb(measured.color).alpha, `${control} ${source} border alpha`).toBeGreaterThan(0.5);
      }
    });
  }

  /* The escape the three text inputs and the switch do have. A container's
     `.edgeless` is our own cascade reaching a field nobody classed, so the floor
     answers it; the element's own `.edgeless` is a consumer naming what they
     want, so it wins. Both halves are asserted, because a floor that never
     yields and a floor that always yields are the two ways to get this wrong. */
  for (const control of ["ipt", "textarea", "select", "switch"] as const) {
    test(`${control} floors a cascaded .edgeless and honours its own`, async ({ page }) => {
      await page.goto(SURFACES_URL);

      const measured = await page.evaluate(
        ({ className, tag, type }) => {
          const host = document.querySelector('[data-testid="preview-root"]') ?? document.body;
          const container = document.createElement("div");

          container.className = "edgeless";
          host.append(container);

          const build = (elementClass: string, parent: Element) => {
            const element = document.createElement(tag);

            element.className = elementClass;

            if (type) {
              element.setAttribute("type", type);
            }

            parent.append(element);

            return getComputedStyle(element).borderTopColor;
          };

          const result = { cascaded: build(className, container), own: build(`${className} edgeless`, host) };

          container.remove();

          return result;
        },
        {
          className: control,
          tag: control === "switch" ? "input" : control === "ipt" ? "input" : control,
          type: control === "switch" ? "checkbox" : control === "ipt" ? "text" : undefined,
        },
      );

      expect(readSrgb(measured.cascaded).alpha, `${control} cascaded .edgeless keeps its line`).toBeGreaterThan(0.5);
      expect(readSrgb(measured.own).alpha, `${control} own .edgeless removes its line`).toBeLessThan(0.1);
    });
  }
});

/* Which modifiers and intents each component accepts, asserted the way the axes
   are: a class the registry lists must change what the component computes, and
   a class it leaves off must not. "Computes" is every property of the element,
   its descendants, and their `::before` and `::after`, except custom properties,
   which carry wiring rather than paint, the transition list, and `cursor`.

   `cursor` is left out because `interactive` and `pressable` set the pointer on
   any element, and the four classes in `boxStates` work on every element `box`
   paints; listed on every component, they would say nothing about any one of
   them. `disabled` is asserted once, below, instead.

   Some classes only show in a context: `glass-liquid` under glass, and the
   aesthetics' corners under their region. A class counts when it changes the
   component in any probed region. Elevation is one axis with a resting member,
   so a component that rests flat is asked about `.flat` from `.raised` as well,
   the way the axes are probed from their other end.

   Intents are probed in a theme where every family has a hue of its own. In the
   default theme primary is the text color, so `.primary` on a neutral badge
   changed nothing a computed style can see, and the probe recorded the badge
   as taking no primary. Every component resets to neutral, so `.neutral`
   changes only what does not reset, inside a region of another intent.

   The lists are measured in Chromium alone, because they record what the
   stylesheet does and Chromium is the engine that renders all of it. A class
   whose only effect is a property an engine lacks reads as inert there:
   `glass-liquid` gives a radio a `corner-shape`, which Firefox does not parse,
   so Firefox would have it that a radio takes no liquid glass. */
const MODIFIER_REGIONS = ["", "neobrutalism", "glass", "sketch"];
const INTENT_REGIONS = ["", "destructive"];
const HUES: Record<string, number> = {
  primary: 250,
  accent: 320,
  success: 145,
  warning: 70,
  destructive: 25,
  info: 200,
  text: 285,
};
const DISTINCT_THEME = `:root, [data-theme] { ${Object.entries(HUES)
  .map(
    ([family, hue]) =>
      `--color-${family}: oklch(0.55 0.2 ${hue}); --color-${family}-contrast: oklch(0.98 0.03 ${hue}); ` +
      `--color-${family}-hover: oklch(0.5 0.2 ${hue}); --color-${family}-strong: oklch(0.4 0.2 ${hue}); ` +
      `--color-${family}-subtle: oklch(0.94 0.05 ${hue});`,
  )
  .join(" ")} }`;

const boxStates = registry.boxStates ?? [];
const elevation = Object.keys(registry.modifiers.elevation as Record<string, unknown>);
/* `.compact` and `.density-default` resize every component through the density tokens, so no
   component lists it; `density.spec.ts` holds what it does. */
const density = registry.modifiers.density as string[];
const modifierCandidates = Object.values(registry.modifiers)
  .flatMap((group) => (Array.isArray(group) ? group : Object.keys(group)))
  .filter((name) => !boxStates.includes(name) && !density.includes(name));
const intentCandidates = Object.keys(registry.intents);
const elevationBases = Object.fromEntries(elevation.map((name) => [name, elevation.filter((other) => other !== name)]));

const PROBE_TAGS: Record<string, string> = { ...TAGS, "text-control": "input", "tooltip-icon": "button" };

const openProbePage = async (page: Page) => {
  await page.setContent('<!doctype html><html data-theme="light"><body><div id="region"></div></body></html>');
  await page.addStyleTag({ url: `${ORIGIN}/shared/entry-vanilla.css` });
  await page.addStyleTag({ content: DISTINCT_THEME });
};

/* Which of `candidates` change the component in any of `regions`, each asked
   against the bare component and against each class `bases` names for it. */
const changingClasses = async (
  page: Page,
  className: string,
  candidates: string[],
  regions: string[],
  bases: Record<string, string[]>,
) =>
  page.evaluate(
    ({ bases: probeBases, candidates: probeCandidates, className: probeClass, regions: probeRegions, tag, type }) => {
      const region = document.getElementById("region")!;
      const snapshot = (classes: string) => {
        const element = document.createElement(tag);

        element.className = classes;
        if (type) {
          element.setAttribute("type", type);
        }
        if (tag === "table") {
          element.innerHTML =
            "<thead><tr><th>Head</th></tr></thead><tbody><tr><td>One</td></tr><tr><td>Two</td></tr></tbody>";
        } else if (tag !== "input") {
          element.append("Probe");
        }
        region.append(element);

        const read = [element, ...element.querySelectorAll("*")]
          .flatMap((node) =>
            [null, "::before", "::after"].map((pseudo) => {
              const styles = getComputedStyle(node, pseudo);

              return [...styles]
                .filter((name) => !name.startsWith("--") && !name.startsWith("transition") && name !== "cursor")
                .map((name) => `${name}:${styles.getPropertyValue(name)}`)
                .join(";");
            }),
          )
          .join("|");

        element.remove();

        return read;
      };

      return probeCandidates.filter((candidate) =>
        probeRegions.some((regionClass) => {
          region.className = regionClass;

          return ["", ...(probeBases[candidate] ?? [])].some((base) => {
            const from = `${probeClass} ${base}`.trim();

            return snapshot(from) !== snapshot(`${from} ${candidate}`);
          });
        }),
      );
    },
    { bases, candidates, className, regions, tag: PROBE_TAGS[className] ?? "div", type: TYPES[className] },
  );

test.describe("modifiers and intents", () => {
  const probed = [
    ...registry.components,
    ...(registry.compositionHelpers ?? []).filter((helper) => helper.extends === undefined),
  ];

  for (const component of probed) {
    test(`${component.class} takes exactly the modifiers and intents the registry lists`, async ({
      browserName,
      page,
    }) => {
      test.skip(browserName !== "chromium", "measured where every property the package sets renders");
      await openProbePage(page);

      const modifiers = await changingClasses(
        page,
        component.class,
        modifierCandidates,
        MODIFIER_REGIONS,
        elevationBases,
      );
      const intents = await changingClasses(page, component.class, intentCandidates, INTENT_REGIONS, {});

      expect({ modifiers, intents }, component.class).toEqual({
        modifiers: modifierCandidates.filter((name) => component.modifiers?.includes(name)),
        intents: intentCandidates.filter((name) => component.intents?.includes(name)),
      });
    });
  }

  /* `disabled` dims what `box` paints, and nothing else: an element that draws
     itself takes the attribute's semantics but no look from the class. The
     other three states answer the pointer, which a resting style cannot show;
     the button and surface specs hold them. */
  test("disabled reaches every component box paints and no other", async ({ page }) => {
    await openProbePage(page);

    const reached = await Promise.all(
      registry.components.map(async (component) => ({
        class: component.class,
        reached: (await changingClasses(page, component.class, ["disabled"], [""], {})).length > 0,
      })),
    );

    expect(boxStates).toContain("disabled");
    expect(reached).toEqual(
      registry.components.map((component) => ({ class: component.class, reached: component.composition !== "none" })),
    );
  });
});
