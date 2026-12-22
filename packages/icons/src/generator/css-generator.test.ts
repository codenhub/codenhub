import { describe, expect, it } from "vitest";

import { IconRegistry } from "../core/registry.js";
import type { IconFamilyData } from "../core/types.js";
import {
  escapeSelectorClass,
  generateBaseCss,
  generateFamilyCss,
  generateIconCss,
  generateIconSetCss,
  getIconCssProps,
  getIconMaskUrl,
} from "./css-generator.js";

function createQuillFamily(): IconFamilyData {
  return {
    aliases: { cancel: { parent: "x" } },
    icons: {
      heart: { body: '<g stroke-width="2"><path d="heart" /></g>' },
      x: { body: '<g stroke-width="2"><path d="x" /></g>' },
    },
    info: {
      attribution: "notice",
      author: { name: "Quill Authors", url: "https://quill.test" },
      license: { spdx: "ISC", title: "ISC License", url: "https://quill.test/license" },
      name: "Quill Family",
      strokeWidth: 2,
      tier: "core",
      total: 2,
      upstream: { package: "quill-icons", version: "1.0.0" },
    },
    prefix: "quill",
  };
}

function createFilledFamily(): IconFamilyData {
  return {
    icons: { star: { body: '<path fill="currentColor" d="star" />' } },
    info: {
      attribution: "none",
      author: { name: "Filled Authors", url: "https://filled.test" },
      license: { spdx: "CC0-1.0", title: "CC0 1.0", url: "https://filled.test/license" },
      name: "Filled Family",
      tier: "core",
      total: 1,
      upstream: { package: "filled-icons", version: "1.0.0" },
    },
    prefix: "filled",
  };
}

function createBrandFamily(): IconFamilyData {
  return {
    icons: {
      // Same artwork, different colors: one rule each, never grouped.
      mark: { body: '<path d="mark" />', color: "#181717" },
      twin: { body: '<path d="mark" />', color: "#cb3837" },
    },
    info: {
      attribution: "none",
      author: { name: "Brand Authors", url: "https://brand.test" },
      license: { spdx: "CC0-1.0", title: "CC0 1.0", url: "https://brand.test/license" },
      name: "Brand Family",
      tier: "brand",
      total: 2,
      upstream: { package: "brand-icons", version: "1.0.0" },
    },
    prefix: "brand",
  };
}

function createLogoFamily(): IconFamilyData {
  return {
    ...createBrandFamily(),
    icons: { google: { body: '<path fill="#ea4335" d="g" />' } },
    info: { ...createBrandFamily().info, multicolor: true, name: "Logo Family", total: 1 },
    prefix: "logo",
  };
}

function createRegistry(): IconRegistry {
  const registry = new IconRegistry({ defaultPrefix: "quill" });
  registry.registerFamily(createQuillFamily());
  registry.registerFamily(createFilledFamily());
  registry.registerFamily(createBrandFamily());
  registry.registerFamily(createLogoFamily());
  return registry;
}

const LAYER_STATEMENTS = "@layer theme,base,components,utilities;\n@layer utilities.families,utilities.icons;";

// The CSS inside the `utilities.icons` layer, and what comes before that layer.
function splitAtLayer(css: string): { before: string; layered: string } {
  const at = css.indexOf("@layer utilities.icons {");

  return { before: css.slice(0, at), layered: css.slice(at) };
}

describe("cascade layers", () => {
  it("opens the base rules with the layer order, keeps the keyframes unlayered, and layers every rule", () => {
    const { before, layered } = splitAtLayer(generateBaseCss());

    expect(before.startsWith(LAYER_STATEMENTS)).toBe(true);
    expect(before).toContain("@keyframes ic-anim-spin");
    expect(before).not.toContain("{\n  display");
    expect(layered).toContain('i[class^="ic-"]');
    expect(layered).toContain(".ic-lg {");
    expect(layered).not.toContain("@keyframes");
    expect(layered.trimEnd().endsWith("}")).toBe(true);
  });

  it("layers an icon set, with the keyframes only when it holds the base rules", () => {
    const withBase = generateIconSetCss(["ic-heart"], createRegistry()).css;
    const without = generateIconSetCss(["ic-heart"], createRegistry(), { injectBase: false }).css;

    expect(splitAtLayer(withBase).layered).toContain(".ic-heart {");
    expect(withBase).toContain("@keyframes");
    expect(without.startsWith(`${LAYER_STATEMENTS}\n\n@layer utilities.icons {`)).toBe(true);
    expect(without).not.toContain("@keyframes");
  });

  it("writes nothing for an icon set with nothing to write", () => {
    expect(generateIconSetCss(["ic-nope"], createRegistry(), { injectBase: false }).css).toBe("");
  });

  it("layers a family stylesheet after its notice", () => {
    const css = generateFamilyCss(createQuillFamily());

    expect(css.startsWith("/*!")).toBe(true);
    expect(css).toContain(`*/\n${LAYER_STATEMENTS}`);
    expect(splitAtLayer(css).layered).toContain(".ic-quill-heart");
  });
});

describe("variants", () => {
  const set = (classes: string[], options?: { injectBase?: boolean }) =>
    generateIconSetCss(classes, createRegistry(), { injectBase: false, ...options }).css;

  it("writes a size under a breakpoint", () => {
    expect(set(["md:ic-lg"])).toContain("@media (min-width:48rem) {\n  .md\\:ic-lg {\n    --ic-size: 1.25rem;\n  }\n}");
  });

  it("writes a motion class under a state, with its own reduced-motion rule", () => {
    const css = set(["hover:ic-anim-spin"]);

    expect(css).toContain(".hover\\:ic-anim-spin:hover {\n    animation: ic-anim-spin");
    expect(css).toContain(
      "@media (prefers-reduced-motion: reduce) {\n  @media (hover:hover) {\n    .hover\\:ic-anim-spin:hover {\n      animation: none !important;",
    );
  });

  it("writes an icon's artwork under a variant, with its paint", () => {
    const css = set(["dark:ic-brand-mark"]);

    expect(css).toContain(".dark\\:ic-brand-mark:where(");
    expect(css).toContain(".dark\\:ic-brand-mark:not(");
    expect(css.match(/--ic-brand-color: #181717;/g)).toHaveLength(2);
  });

  it("writes an icon with a stroke modifier under a variant", () => {
    expect(set(["focus:ic-heart/1.5"])).toContain(".focus\\:ic-heart\\/1\\.5:focus {");
  });

  it("writes every rule of ic-on-hover under the variant", () => {
    const css = set(["md:ic-on-hover"]);

    expect(css.match(/\.md\\:ic-on-hover/g)?.length).toBe(4);
    expect(css).not.toMatch(/[^:]ic-on-hover/);
  });

  it("writes the rules under variants after every plain rule, in the order of the variants", () => {
    const css = set(["dark:ic-x", "md:ic-lg", "hover:ic-xs", "ic-heart"]);
    const at = (text: string) => css.indexOf(text);

    expect(at(".ic-heart {")).toBeLessThan(at("@media (hover:hover)"));
    expect(at("@media (hover:hover)")).toBeLessThan(at("@media (min-width:48rem)"));
    expect(at("@media (min-width:48rem)")).toBeLessThan(at(".dark\\:ic-x"));
  });

  it("skips a class under a variant that is no icon and none of the base classes", () => {
    expect(set(["md:ic-nope", "md:ic", "md:ic-trigger"])).toBe("");
  });

  it("reads a class under something that is not a variant as no icon class", () => {
    expect(set(["print:ic-heart"])).toBe("");
  });
});

describe("stacked variants", () => {
  const set = (classes: string[]) => generateIconSetCss(classes, createRegistry(), { injectBase: false }).css;

  it("nests a class under each of its variants, the leftmost outermost", () => {
    expect(set(["md:hover:ic-xl"])).toContain(
      "@media (min-width:48rem) {\n  @media (hover:hover) {\n    .md\\:hover\\:ic-xl:hover {\n      --ic-size: 1.5rem;\n    }\n  }\n}",
    );
    expect(set(["hover:md:ic-xl"])).toContain(
      "@media (hover:hover) {\n  @media (min-width:48rem) {\n    .hover\\:md\\:ic-xl:hover {\n      --ic-size: 1.5rem;\n    }\n  }\n}",
    );
  });

  it("writes an icon's artwork and a motion class's reduced-motion rule under a stack", () => {
    expect(set(["md:focus:ic-heart/1.5"])).toContain(
      "@media (min-width:48rem) {\n  .md\\:focus\\:ic-heart\\/1\\.5:focus {\n    --ic-uri: url(",
    );
    expect(set(["md:hover:ic-anim-spin"])).toContain(
      "@media (prefers-reduced-motion: reduce) {\n  @media (min-width:48rem) {\n    @media (hover:hover) {\n      .md\\:hover\\:ic-anim-spin:hover {\n        animation: none !important;",
    );
  });

  it("writes a stack after every class under its last variant alone, and before the next", () => {
    const css = set(["lg:ic-sm", "md:hover:ic-xs", "md:ic-lg", "focus:hover:ic-xl", "hover:ic-md"]);
    const order = [...css.matchAll(/^ *\.((?:[\w-]|\\.)+)/gm)].map(([, selector]) => selector);

    expect(order).toEqual(["hover\\:ic-md", "focus\\:hover\\:ic-xl", "md\\:ic-lg", "md\\:hover\\:ic-xs", "lg\\:ic-sm"]);
  });

  it("writes nothing for a repeated variant, one it lacks, or more than eight", () => {
    const nine = "group-hover:focus-within:hover:focus:focus-visible:active:disabled:sm:md";

    expect(set(["md:md:ic-lg", "md:print:ic-lg", "print:md:ic-lg", `${nine}:ic-lg`])).toBe("");
    expect(set([`${nine.slice(nine.indexOf(":") + 1)}:ic-lg`])).toContain(".focus-within\\:hover\\:");
  });
});

describe("generateBaseCss", () => {
  it("covers the standalone element and .ic forms only", () => {
    const css = generateBaseCss();

    expect(css).toContain('i[class^="ic-"]');
    expect(css).toContain(".ic {");
  });

  it("emits no ::before, ::after, or form-control form", () => {
    const css = generateBaseCss();

    expect(css).not.toContain("::before");
    expect(css).not.toContain("::after");
    expect(css).not.toContain(".ic-after");
    expect(css).not.toContain("input[class");
    expect(css).not.toContain(".ic-bg");
  });

  it("sizes and colours an inlined SVG that carries an icon class from the same custom properties", () => {
    const css = generateBaseCss();

    expect(css).toContain('svg[class^="ic-"]');
    expect(css).toContain('svg[class*=" ic-"]');
    expect(css).toMatch(/svg\[class\^="ic-"\][\S\s]*?width: var\(--ic-size, 1em\);/);
    expect(css).toMatch(/svg\[class\^="ic-"\][\S\s]*?height: var\(--ic-size, 1em\);/);
    expect(css).toMatch(/svg\[class\^="ic-"\][\S\s]*?color: var\(--ic-color, currentColor\);/);
  });

  it("emits the ic-xs through ic-xl size axis as one declaration each", () => {
    const css = generateBaseCss();

    expect(css).toContain(".ic-xs {\n  --ic-size: 0.75rem;\n}");
    expect(css).toContain(".ic-sm {\n  --ic-size: 0.875rem;\n}");
    expect(css).toContain(".ic-md {\n  --ic-size: 1rem;\n}");
    expect(css).toContain(".ic-lg {\n  --ic-size: 1.25rem;\n}");
    expect(css).toContain(".ic-xl {\n  --ic-size: 1.5rem;\n}");
  });

  it("honors a custom class prefix", () => {
    const css = generateBaseCss({ prefix: "ux" });

    expect(css).toContain('i[class^="ux-"]');
    expect(css).toContain('svg[class^="ux-"]');
    expect(css).toContain(".ux-lg {\n  --ux-size: 1.25rem;\n}");
  });
});

describe("generateBaseCss motion", () => {
  it.each([
    ["spin", "1s", "linear"],
    ["pulse", "2s", "ease-in-out"],
    ["beat", "1s", "ease-in-out"],
    ["bounce", "1s", "ease-in-out"],
    ["wiggle", "1s", "ease-in-out"],
  ])("emits %s motion with an overridable duration and repeat count", (name, duration, easing) => {
    const css = generateBaseCss();

    expect(css).toContain(`@keyframes ic-anim-${name}`);
    expect(css).toContain(
      `.ic-anim-${name} {\n  animation: ic-anim-${name} var(--ic-anim-duration, ${duration}) ${easing} var(--ic-anim-iterations, infinite);\n}`,
    );
  });

  it("disables each animation when reduced motion is requested", () => {
    const css = generateBaseCss();
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));

    for (const name of ["spin", "pulse", "beat", "bounce", "wiggle"]) {
      expect(reduced).toContain(`.ic-anim-${name}`);
    }
    expect(reduced).toContain("animation: none !important;");
  });

  const rest =
    ":not(:hover):not(:focus-visible):not(:hover > *):not(:focus-visible > *):not(.ic-trigger:hover *):not(.ic-trigger:focus-visible *)";

  it("removes on-hover motion at rest, outside the icon, its parent, and any ic-trigger ancestor", () => {
    expect(generateBaseCss()).toContain(`.ic-on-hover${rest} {\n  animation: none;\n}`);
  });

  it("plays on-hover motion once per hover unless --ic-anim-iterations says otherwise", () => {
    expect(generateBaseCss()).toContain(
      '.ic-on-hover[class*="ic-anim-"] {\n  animation-iteration-count: var(--ic-anim-iterations, 1);\n}',
    );
  });

  it("shows static artwork for on-hover icons at rest", () => {
    expect(generateBaseCss()).toContain(
      `i.ic-on-hover${rest},\n.ic.ic-on-hover${rest} {\n  mask-image: var(--ic-static-mask, var(--ic-mask));`,
    );
  });

  it("namespaces motion classes, properties, and keyframes with the custom prefix", () => {
    const css = generateBaseCss({ prefix: "ux" });

    expect(css).toContain("@keyframes ux-anim-spin");
    expect(css).toContain(
      "animation: ux-anim-spin var(--ux-anim-duration, 1s) linear var(--ux-anim-iterations, infinite);",
    );
    expect(css).toContain(".ux-on-hover:not(:hover)");
    expect(css).toContain(":not(.ux-trigger:hover *)");
    expect(css).not.toContain("ic-anim-");
    expect(css).not.toContain("ic-trigger");
  });
});

describe("generateBaseCss colors", () => {
  it("paints with --ic-color first, then multicolor artwork, then an icon's brand color, then currentColor", () => {
    expect(generateBaseCss()).toContain(
      "background: var(--ic-color, var(--ic-brand-paint, var(--ic-brand-color, currentColor)));",
    );
  });
});

describe("multicolor artwork in generated rules", () => {
  it("paints a multicolor icon's own artwork as its background", () => {
    const { css } = generateIconSetCss(["ic-logo-google"], createRegistry());

    expect(css).toContain("--ic-brand-paint: var(--ic-uri) center / 100% 100% no-repeat;");
  });

  it("keeps the inline color override out of the image, where it could never apply", () => {
    const { css } = generateIconSetCss(["ic-logo-google"], createRegistry(), { injectBase: false });

    expect(css).toContain("ea4335");
    expect(css).not.toContain("--ic-color");
  });

  it("gives a one-color icon no artwork paint", () => {
    const { css } = generateIconSetCss(["ic-brand-mark"], createRegistry(), { injectBase: false });

    expect(css).not.toContain("--ic-brand-paint");
  });

  it("writes the paint into a family stylesheet", () => {
    expect(generateFamilyCss(createLogoFamily())).toContain("--ic-brand-paint:");
  });

  it("includes the paint in the inline-style properties, under the configured prefix", () => {
    expect(getIconCssProps("logo:google", createRegistry(), { prefix: "icon" })?.["--icon-brand-paint"]).toBe(
      "var(--icon-uri) center / 100% 100% no-repeat",
    );
  });
});

describe("brand colors in generated rules", () => {
  it("gives a brand icon's rule its color, and keeps the color out of the mask", () => {
    const { css } = generateIconSetCss(["ic-brand-mark"], createRegistry());

    expect(css).toContain("--ic-brand-color: #181717;");
    const mask = /--ic-uri: url\("([^"]+)"\)/.exec(css.slice(css.indexOf(".ic-brand-mark")))?.[1];
    expect(mask).toBeDefined();
    expect(mask).not.toContain("181717");
    expect(mask).not.toContain("ic-color");
  });

  it("does not group two icons whose artwork matches but whose colors differ", () => {
    const { css } = generateIconSetCss(["ic-brand-mark", "ic-brand-twin"], createRegistry(), { injectBase: false });

    expect(css).toContain(".ic-brand-mark {");
    expect(css).toContain(".ic-brand-twin {");
    expect(css).toContain("--ic-brand-color: #cb3837;");
  });

  it("writes the color into a family stylesheet", () => {
    expect(generateFamilyCss(createBrandFamily())).toContain("--ic-brand-color: #181717;");
  });

  it("includes the color in the inline-style properties", () => {
    expect(getIconCssProps("brand:mark", createRegistry())?.["--ic-brand-color"]).toBe("#181717");
  });
});

describe("generateIconCss", () => {
  it("emits the mask custom properties for one selector", () => {
    const css = generateIconCss(".ic-x", "<svg></svg>");

    expect(css).toContain(".ic-x {");
    expect(css).toContain('--ic-uri: url("data:image/svg+xml;charset=utf-8,');
    expect(css).toContain("--ic-mask: var(--ic-uri);");
  });

  it("groups several selectors on one rule", () => {
    expect(generateIconCss([".ic-x", ".ic-cancel"], "<svg></svg>")).toContain(".ic-x,\n.ic-cancel {");
  });
});

describe("escapeSelectorClass", () => {
  it("escapes the slash and the dot of a stroke modifier", () => {
    expect(escapeSelectorClass("ic-heart/1.5")).toBe("ic-heart\\/1\\.5");
  });

  it("escapes a backslash so it is not read as the start of an escape", () => {
    expect(escapeSelectorClass(String.raw`ic-a\b`)).toBe(String.raw`ic-a\\b`);
  });

  it.each([
    ["ic-a:b", String.raw`ic-a\:b`],
    ["ic-a#b+c", String.raw`ic-a\#b\+c`],
    ["ic-a b", String.raw`ic-a\ b`],
    ["ic-a\nb", String.raw`ic-a\a b`],
    ["ic-a\0b", "ic-a�b"],
    ["ic-café_x", "ic-café_x"],
    ["1a", String.raw`\31 a`],
    ["-1a", String.raw`-\31 a`],
    ["-", String.raw`\-`],
  ])("escapes %j as a CSS identifier", (className, expected) => {
    expect(escapeSelectorClass(className)).toBe(expected);
  });
});

describe("generateIconSetCss", () => {
  it("generates a rule for each resolved class and reports the families used", () => {
    const { css, families } = generateIconSetCss(["ic-heart", "ic-filled-star"], createRegistry());

    expect(css).toContain(".ic-heart {");
    expect(css).toContain(".ic-filled-star {");
    expect(families.map(({ prefix }) => prefix)).toEqual(["filled", "quill"]);
  });

  it("skips classes that resolve to no icon", () => {
    const { css, families } = generateIconSetCss(["ic-absent"], createRegistry());

    expect(css).not.toContain(".ic-absent");
    expect(families).toEqual([]);
  });

  it("ignores classes that do not carry the icon prefix", () => {
    const { css } = generateIconSetCss(["btn-primary"], createRegistry());

    expect(css).toBe(generateBaseCss());
  });

  it("groups an alias and its parent into one rule", () => {
    const { css } = generateIconSetCss(["ic-quill-x", "ic-quill-cancel"], createRegistry());

    expect(css).toContain(".ic-quill-x,\n.ic-quill-cancel {");
  });

  it("emits one rule for a class carrying a stroke modifier", () => {
    const { css } = generateIconSetCss(["ic-heart/1.5"], createRegistry());

    expect(css).toContain(".ic-heart\\/1\\.5 {");
    expect(css).toContain("stroke-width=%221.5%22");
  });

  it("keeps a modified class separate from the same icon unmodified", () => {
    const { css } = generateIconSetCss(["ic-heart", "ic-heart/1.5"], createRegistry());

    expect(css).toContain(".ic-heart {");
    expect(css).toContain(".ic-heart\\/1\\.5 {");
  });

  it("ignores a stroke modifier on a family drawn as filled paths", () => {
    const { css } = generateIconSetCss(["ic-filled-star", "ic-filled-star/1.5"], createRegistry());

    // Both classes resolve and render the same artwork, so they share one rule:
    // stroke width is meaningless for a family drawn as filled paths.
    expect(css).toContain(".ic-filled-star,\n.ic-filled-star\\/1\\.5 {");
  });

  it("omits the base rules when they are not wanted", () => {
    const { css } = generateIconSetCss(["ic-heart"], createRegistry(), { injectBase: false });

    expect(css).not.toContain('i[class^="ic-"]');
    expect(css).toContain(".ic-heart {");
  });

  it("applies the requested strokeWidth to the base icon rule", () => {
    const registry = createRegistry();
    const atOne = generateIconSetCss(["ic-heart"], registry, { strokeWidth: 1 });
    const atThree = generateIconSetCss(["ic-heart"], registry, { strokeWidth: 3 });

    expect(atOne.css).not.toBe(atThree.css);
  });
});

describe("getIconMaskUrl", () => {
  it("resolves a registered icon into a data URI", () => {
    expect(getIconMaskUrl("heart", createRegistry())?.startsWith('url("data:image/svg+xml')).toBe(true);
  });

  it("encodes raw SVG markup without a registry", () => {
    expect(getIconMaskUrl("<svg></svg>")).toBe(
      'url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22%3E%3C/svg%3E")',
    );
  });

  it("returns nothing for a name that resolves to no icon", () => {
    expect(getIconMaskUrl("absent", createRegistry())).toBeUndefined();
    expect(getIconMaskUrl("heart")).toBeUndefined();
  });

  it("differs when a different strokeWidth is requested", () => {
    const registry = createRegistry();

    expect(getIconMaskUrl("heart", registry, { strokeWidth: 1 })).not.toBe(
      getIconMaskUrl("heart", registry, { strokeWidth: 3 }),
    );
  });
});

describe("getIconCssProps", () => {
  it("returns the custom properties an inline style needs", () => {
    const props = getIconCssProps("heart", createRegistry());

    expect(Object.keys(props ?? {}).toSorted()).toEqual(["--ic-mask", "--ic-uri"]);
  });

  it("returns nothing for a name that resolves to no icon", () => {
    expect(getIconCssProps("absent", createRegistry())).toBeUndefined();
  });
});

describe("generateFamilyCss", () => {
  const family = createQuillFamily();

  it("writes every icon of the family", () => {
    const css = generateFamilyCss(family);

    expect(css).toContain(".ic-quill-heart");
    expect(css).toContain(".ic-quill-x");
  });

  it("gives each rule a bare selector beside the qualified one", () => {
    // One rule, two selectors: the bare name costs a selector rather than a
    // second copy of the artwork, and import order decides which family wins it.
    expect(generateFamilyCss(family)).toContain(".ic-quill-heart,\n.ic-heart {");
  });

  it("omits the bare selectors when they are not wanted", () => {
    const css = generateFamilyCss(family, { bareNames: false });

    expect(css).toContain(".ic-quill-heart {");
  });

  it("writes an alias as its own selector", () => {
    expect(generateFamilyCss(family)).toContain(".ic-quill-cancel");
  });

  it("opens with the family license notice as a preserved comment", () => {
    const css = generateFamilyCss(family);

    expect(css.startsWith("/*!")).toBe(true);
    expect(css).toContain("ISC License");
  });

  it("omits the notice when it is not wanted", () => {
    const css = generateFamilyCss(family, { attribution: false });

    expect(css.startsWith("@layer theme,base,components,utilities;")).toBe(true);
    expect(css).not.toContain("/*!");
  });

  it("honours a custom class prefix", () => {
    expect(generateFamilyCss(family, { prefix: "icon" })).toContain(".icon-quill-heart,\n.icon-heart {");
  });

  it("keeps the motion utilities' names out of the bare selectors, leaving the qualified ones", () => {
    const body = '<path d="m" />';
    const css = generateFamilyCss({
      ...family,
      icons: { "anim-spin": { body }, heart: { body }, "on-hover": { body }, trigger: { body } },
    });

    expect(css).toContain(".ic-quill-anim-spin {");
    expect(css).toContain(".ic-quill-on-hover {");
    expect(css).toContain(".ic-quill-trigger {");
    expect(css).toContain(".ic-quill-heart,\n.ic-heart {");
    expect(css).not.toMatch(/\.ic-(?:anim-spin|on-hover|trigger)\b/);
  });
});
