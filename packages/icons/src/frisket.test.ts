import { findClasses } from "frisket";
import { describe, expect, it, vi } from "vitest";

import type { IconAttribution, IconFamilyData } from "./core/types.js";
import { icons, type IconsOptions } from "./frisket.js";
import { postcssIcons } from "./postcss/plugin.js";

function createFamily(attribution: IconAttribution = "notice"): IconFamilyData {
  return {
    icons: { search: { body: '<g stroke-width="2"><path d="search" /></g>' } },
    info: {
      attribution,
      author: { name: "Test Authors", url: "https://test.example" },
      license: { spdx: "ISC", title: "ISC License", url: "https://test.example/license" },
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

// What `frisket build` hands the source for `text`: the words it claims.
function cssOf(options: Omit<IconsOptions, "families">, text: string): string {
  const source = icons({ defaultPrefix: "test", families: [createFamily()], ...options });

  return source.css(new Set(findClasses(text, { has: (word: string) => source.isClass(word) }))) as string;
}

// What the PostCSS plugin appends for `text` and the same options.
function postcssOf(options: Omit<IconsOptions, "families">, text: string): string {
  const plugin = postcssIcons({ defaultPrefix: "test", families: [createFamily()], ...options });
  let appended = "";

  plugin.Once({ append: (value: unknown) => (appended += String(value)), toString: () => text }, {
    parse: (value: string) => value,
  } as never);

  return appended;
}

describe("icons()", () => {
  it("claims the words shaped like an icon class, with one variant and a stroke width", () => {
    const source = icons();

    expect(
      ["ic-heart", "md:ic-lg", "ic-heart/1.5", "md:hover:ic-x", "my-ic-heart", "icon", "ic-"].filter((word) =>
        source.isClass(word),
      ),
    ).toEqual(["ic-heart", "md:ic-lg", "ic-heart/1.5"]);
  });

  it("follows the class prefix", () => {
    const source = icons({ prefix: "i" });

    expect(source.isClass("i-heart")).toBe(true);
    expect(source.isClass("ic-heart")).toBe(false);
  });

  it("is delivered beside the @codenhub/icons import", () => {
    expect(icons().delivery).toEqual({ module: "virtual:icons.css", after: "@codenhub/icons" });
  });

  it("writes what the PostCSS plugin appends for the same classes", () => {
    expect(cssOf({}, PAGE)).toBe(postcssOf({}, PAGE));
    expect(cssOf({ injectBase: false, strokeWidth: 1 }, PAGE)).toBe(
      postcssOf({ injectBase: false, strokeWidth: 1 }, PAGE),
    );
    expect(cssOf({}, PAGE)).toContain(".ic-search");
  });

  it("writes nothing without classes when the base rules are left out", () => {
    expect(cssOf({ injectBase: false }, "")).toBe("");
  });

  it("warns instead of writing a banner when attribution is turned off", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    try {
      const css = cssOf({ attribution: "off" }, "ic-search");

      expect(css.startsWith("/*!")).toBe(false);
      expect(warn.mock.calls[0]?.[0]).toMatch(/^\[@codenhub\/icons\] .*Test Family/);
    } finally {
      warn.mockRestore();
    }
  });

  it("includes no family unless one is given", () => {
    expect(icons({ families: [] }).css(new Set(["ic-test-search"]))).not.toContain(".ic-test-search");
  });
});
