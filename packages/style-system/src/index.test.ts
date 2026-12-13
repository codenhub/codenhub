import { describe, expect, it } from "vitest";

import { LAYER_ORDER, LAYERS, TOKENS, VARIANTS } from "./index.ts";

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

describe("TOKENS", () => {
  it("names each token as a custom property with a value", () => {
    for (const group of Object.values(TOKENS)) {
      for (const [name, value] of Object.entries(group)) {
        expect(name).toMatch(/^--[a-z][a-z0-9-]*$/);
        expect(value.trim()).not.toBe("");
      }
    }
  });

  it("names no token twice", () => {
    const names = Object.values(TOKENS).flatMap((group) => Object.keys(group));

    expect(new Set(names).size).toBe(names.length);
  });
});
