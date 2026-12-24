/* A class under stacked variants, as `md:hover:ic-xl`, is written by the
   package's own generator, since its `frisket` rule only claims it. These
   tests hold that generator to what frisket writes for a rule-written preset
   under the same variants: the same nesting, and the same order. */
import { VARIANTS } from "@codenhub/style-system";
import { build, type Preset } from "frisket";
import { describe, expect, it } from "vitest";

import { IconRegistry } from "../../src/core/registry.js";
import { generateIconSetCss } from "../../src/generator/css-generator.js";

const SIZES = {
  xs: "0.75rem",
  sm: "0.875rem",
  md: "1rem",
  lg: "1.25rem",
  xl: "1.5rem",
};

// frisket's own writing of the size classes, as a preset whose rules hold their CSS.
const sizes: Preset = {
  delivery: { replaces: ["sizes"] },
  name: "sizes",
  variants: VARIANTS,
  rules: Object.entries(SIZES).map(([size, value]) => ({
    name: `ic-${size}`,
    css: `--ic-size:${value}`,
  })),
};

async function rulesWritten(words: string[]): Promise<string> {
  const { css } = await build(
    { presets: [sizes], dropUnreferenced: false },
    { files: [{ path: "page.txt", text: words.join(" ") }], minify: false },
  );

  return css.replace("/*! frisket */", "");
}

// Whitespace and the last semicolon of a block apart, which the two writers space differently.
const bare = (css: string) => css.replaceAll(/\s+/g, "").replaceAll(";}", "}");
const iconsCss = (classes: string[]) =>
  bare(generateIconSetCss(classes, new IconRegistry(), { injectBase: false }).css);

describe("stacked variants, as frisket writes them", () => {
  it.each([
    "md:hover:ic-xl",
    "hover:md:ic-xl",
    "dark:md:ic-sm",
    "md:dark:ic-sm",
    "group-hover:focus:ic-xs",
    "motion-reduce:lg:hover:ic-lg",
  ])("nests %s the same way", async (word) => {
    expect(iconsCss([word])).toContain(bare(await rulesWritten([word])));
  });

  it("orders classes under variants the same way", async () => {
    const words = ["lg:ic-sm", "md:hover:ic-xs", "dark:hover:ic-md", "md:ic-lg", "focus:hover:ic-xl", "hover:ic-md"];
    // Each class's first rule: `dark` writes two, and its selectors name `.dark` and `.theme-dark` too.
    const selectors = (css: string) => [
      ...new Set([...css.matchAll(/\.((?:[\w-]|\\.)+ic-\w+)/g)].map(([, name]) => name)),
    ];
    const expected = selectors(bare(await rulesWritten(words)));

    expect(expected).toHaveLength(words.length);
    expect(selectors(iconsCss(words))).toEqual(expected);
  });
});
