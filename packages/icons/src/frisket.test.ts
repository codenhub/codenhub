import { build, css } from "frisket";
import { describe, expect, it, vi } from "vitest";

import { claimed } from "../tests/preset-source.js";
import type { IconAttribution, IconFamilyData } from "./core/types.js";
import { icons, type IconsOptions } from "./frisket.js";

function createFamily(attribution: IconAttribution = "notice"): IconFamilyData {
  return {
    icons: { search: { body: '<g stroke-width="2"><path d="search" /></g>' } },
    info: {
      attribution,
      author: { name: "Test Authors", url: "https://test.example" },
      license: {
        spdx: "ISC",
        title: "ISC License",
        url: "https://test.example/license",
      },
      name: "Test Family",
      strokeWidth: 2,
      tier: attribution === "credit" ? "extended" : "core",
      total: 1,
      upstream: { package: "test-icons", version: "1.0.0" },
    },
    prefix: "test",
  };
}

const PAGE = '<i class="ic ic-search md:ic-lg ic-test-search/1.5 ic-anim-spin"></i> <i class="md:hover:ic-xs"></i>';

// What the preset writes for the classes of `text`, the words `frisket` claims for it.
async function cssOf(options: Omit<IconsOptions, "families">, text: string): Promise<string> {
  const preset = icons({
    defaultPrefix: "test",
    families: [createFamily()],
    ...options,
  });

  return preset.css!(await claimed(preset, text));
}

describe("icons()", () => {
  it("claims the words shaped like an icon class, under stacked variants and with a stroke width", async () => {
    const words = [
      "ic-heart",
      "md:ic-lg",
      "ic-heart/1.5",
      "md:hover:ic-x",
      "dark:md:ic-lg",
      "md:md:ic-lg",
      "my-ic-heart",
      "icon",
      "ic-",
    ];
    const found = await claimed(icons(), words.join(" "));

    expect(words.filter((word) => found.has(word))).toEqual([
      "ic-heart",
      "md:ic-lg",
      "ic-heart/1.5",
      "md:hover:ic-x",
      "dark:md:ic-lg",
    ]);
  });

  it("follows the class prefix", async () => {
    expect(await claimed(icons({ prefix: "i" }), "i-heart ic-heart")).toEqual(new Set(["i-heart"]));
  });

  it("follows a class prefix that starts with a hyphen, which frisket reads as a sign", async () => {
    expect(await claimed(icons({ prefix: "-ic" }), "-ic-heart ic-heart")).toEqual(new Set(["-ic-heart"]));
    expect(await claimed(icons(), "-ic-heart")).not.toContain("-ic-heart");
  });

  it.each(["ic-search", "ic-lg"])("refuses to compose %s from a whole-sheet writer", async (name) => {
    const preset = icons({ defaultPrefix: "test", families: [createFamily()] });

    await expect(
      build(
        { presets: [preset], stylesheets: [css("app.css", { text: `.card{@compose ${name};}` })] },
        { files: [{ path: "page.html", text: '<div class="card"></div>' }] },
      ),
    ).rejects.toThrow(`writes "${name}" from its own stylesheet and cannot compose it`);
  });

  it("is delivered beside the @codenhub/icons import", () => {
    expect(icons().delivery).toEqual({
      module: "virtual:icons.css",
      after: "@codenhub/icons",
    });
  });

  it("writes the base rules and a rule for each class it found", async () => {
    const css = await cssOf({}, PAGE);

    expect(css).toContain(".ic {");
    expect(css).toContain(".ic-search {");
    expect(css).toContain("--ic-uri: url(");
  });

  it("writes a class under stacked variants, the leftmost outermost", async () => {
    expect(await cssOf({}, PAGE)).toContain(
      "@media (min-width:48rem) {\n  @media (hover:hover) {\n    .md\\:hover\\:ic-xs:hover {\n      --ic-size: 0.75rem;",
    );
  });

  it("leaves out the size, motion, and hover rules of a project that names none", async () => {
    const css = await cssOf({}, '<i class="ic-search"></i>');

    expect(css).toContain('i[class^="ic-"]');
    expect(css).toContain(".ic-search {");
    expect(css).not.toMatch(/\.ic-(?:xs|sm|md|lg|xl) \{/);
    expect(css).not.toContain(".ic-anim-");
    expect(css).not.toContain(".ic-on-hover");
  });

  it("keeps the base rules of the classes a project names, and only those", async () => {
    const css = await cssOf({}, '<i class="ic-search ic-anim-spin ic-lg"></i>');

    expect(css).toContain(".ic-anim-spin {");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[^]*\.ic-anim-spin \{\n\s*animation: none !important;/,
    );
    expect(css).toContain(".ic-lg {");
    expect(css).not.toContain(".ic-anim-pulse {");
    expect(css).not.toContain(".ic-xl {");
    expect(css).not.toContain(".ic-on-hover");
  });

  it("keeps every motion keyframe, which a project's own stylesheet may name", async () => {
    const css = await cssOf({}, '<i class="ic-search"></i>');

    expect(css).toContain("@keyframes ic-anim-spin");
    expect(css).toContain("@keyframes ic-anim-wiggle");
  });

  it("writes motion utilities without treating them as artwork or attributing a family", async () => {
    const css = await cssOf({}, "ic-xs ic-anim-spin ic-on-hover ic-trigger");

    expect(css).toContain("@keyframes ic-anim-spin");
    expect(css).toContain(".ic-on-hover:not(:hover)");
    expect(css).not.toContain("--ic-uri: url(");
    expect(css).not.toContain("Icon artwork in this build");
  });

  it("writes static masks for reduced motion, including stroke modifiers", () => {
    const family = createFamily();
    family.icons.search.staticBody = '<path stroke-width="2" d="static" />';
    const css = icons({ defaultPrefix: "test", families: [family] }).css!(new Set(["ic-search/1.5"]));

    expect(css).toContain("--ic-static-mask: url(");
    expect(css).toContain("d=%22static%22");
  });

  it("writes the rules under a custom class prefix", async () => {
    expect(await cssOf({ prefix: "ux" }, "<div class='ux-search'></div>")).toContain(".ux-search {");
  });

  it("writes the base rules alone when it found no class", async () => {
    expect(await cssOf({}, "")).toContain(".ic {");
  });

  it("prepends a preserved license banner by default", async () => {
    expect((await cssOf({}, "ic-search")).startsWith("/*!")).toBe(true);
  });

  it("omits the banner for a family that owes nothing", () => {
    const css = icons({
      defaultPrefix: "test",
      families: [createFamily("none")],
    }).css!(new Set(["ic-search"]));

    expect((css as string).startsWith("/*!")).toBe(false);
  });

  it("writes nothing without classes when the base rules are left out", async () => {
    expect(await cssOf({ injectBase: false }, "")).toBe("");
  });

  it("warns instead of writing a banner when attribution is turned off", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const css = await cssOf({ attribution: "off" }, "ic-search");

      expect(css.startsWith("/*!")).toBe(false);
      expect(warn.mock.calls[0]?.[0]).toMatch(/^\[@codenhub\/icons\] .*Test Family/);
    } finally {
      warn.mockRestore();
    }
  });

  it("includes no family unless one is given", () => {
    expect(icons({ families: [] }).css!(new Set(["ic-test-search"]))).not.toContain(".ic-test-search");
  });
});
