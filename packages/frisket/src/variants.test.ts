import { describe, expect, it } from "vitest";

import { LAYER_ORDER, LAYERS, sortKey, splitVariant, VARIANTS } from "./variants.ts";

describe("LAYER_ORDER", () => {
  it("names the four layers, then the two sublayers of utilities, families first", () => {
    expect(LAYER_ORDER).toBe("@layer theme,base,components,utilities;@layer utilities.families,utilities.icons;");
    expect(LAYER_ORDER.startsWith(`@layer ${LAYERS.join(",")};`)).toBe(true);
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

describe("splitVariant", () => {
  it("reads a plain class as one without a variant", () => {
    expect(splitVariant("mt-4")).toEqual([undefined, "mt-4"]);
  });

  it("splits a class under a variant", () => {
    expect(splitVariant("focus-visible:underline")).toEqual(["focus-visible", "underline"]);
  });

  it("fails on a variant that is not in the list", () => {
    expect(() => splitVariant("peer-hover:flex")).toThrow(RangeError);
  });
});

describe("sortKey", () => {
  it("keys a plain class by its rank", () => {
    expect(sortKey("mt-4", 7, 100)).toBe(7);
  });

  it("keys a class under a variant past every plain one, by the variant's place", () => {
    expect(sortKey("group-hover:mt-4", 7, 100)).toBe(107);
    expect(sortKey("hover:mt-4", 7, 100)).toBe(307);
    expect(sortKey("dark:mt-4", 7, 100)).toBe(1407);
    expect(sortKey("hover:mt-4", 99, 100)).toBeLessThan(sortKey("focus:mt-4", 0, 100));
  });
});
