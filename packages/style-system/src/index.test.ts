import { describe, expect, it } from "vitest";

import { LAYER_ORDER, LAYERS, VARIANTS } from "./index.ts";

describe("LAYER_ORDER", () => {
  it("names the four layers in their order and no sublayer", () => {
    expect(LAYER_ORDER).toBe("@layer theme,base,components,utilities;");
    expect(LAYER_ORDER).toBe(`@layer ${LAYERS.join(",")};`);
  });
});

describe("VARIANTS", () => {
  it("holds the fourteen variants of the specification, in Tailwind's order", () => {
    expect(Object.keys(VARIANTS)).toEqual([
      "group-hover",
      "focus-within",
      "hover",
      "focus",
      "focus-visible",
      "active",
      "disabled",
      "motion-reduce",
      "sm",
      "md",
      "lg",
      "xl",
      "2xl",
      "dark",
    ]);
  });

  it("gives each a template that writes the selector and the body", () => {
    for (const template of Object.values(VARIANTS)) {
      expect(template).toContain("$s");
      expect(template).toContain("$b");
    }
  });
});
