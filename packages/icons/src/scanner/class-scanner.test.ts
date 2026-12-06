import { describe, expect, it } from "vitest";

import { scanIconClasses } from "./class-scanner.js";

describe("class-scanner", () => {
  it("collects motion utilities like size utilities, including custom prefixes", () => {
    expect([...scanIconClasses('<i class="ux-heart ux-xs ux-anim-spin ux-on-hover"></i>', { prefix: "ux" })]).toEqual([
      "ux-heart",
      "ux-xs",
      "ux-anim-spin",
      "ux-on-hover",
    ]);
  });

  it("keeps a variant in front of a class", () => {
    expect([
      ...scanIconClasses('<i class="ic-lucide-x md:ic-lg hover:ic-anim-spin focus-visible:ic-heart/1.5 2xl:ic-xl">'),
    ]).toEqual(["ic-lucide-x", "md:ic-lg", "hover:ic-anim-spin", "focus-visible:ic-heart/1.5", "2xl:ic-xl"]);
  });

  it("reads a class without a variant the list does not hold, or under two", () => {
    expect([...scanIconClasses('<i class="group-hover:ic-x md:hover:ic-y print:ic-z">')]).toEqual([
      "ic-x",
      "ic-y",
      "ic-z",
    ]);
  });

  it("should extract ic-* classes from HTML string", () => {
    const html = '<button class="btn ic-close ic-search"></button>';
    const found = scanIconClasses(html);
    expect(Array.from(found)).toEqual(["ic-close", "ic-search"]);
  });

  it("extracts icon classes from TSX/JSX template string", () => {
    const jsx = `
      export function Header() {
        return (
          <header className="header">
            <i className="ic-search text-blue" />
            <i className="ic-user" />
            <i className="ic-settings size-32" />
          </header>
        );
      }
    `;
    const extracted = scanIconClasses(jsx);
    expect(Array.from(extracted)).toEqual(["ic-search", "ic-user", "ic-settings"]);
  });

  it("should support custom prefix", () => {
    const html = '<div class="icon-heart icon-star ic-close"></div>';
    const found = scanIconClasses(html, { prefix: "icon" });
    expect(Array.from(found)).toEqual(["icon-heart", "icon-star"]);
  });

  it("should return empty set when no icon classes found", () => {
    const html = '<div class="normal-class"></div>';
    const found = scanIconClasses(html);
    expect(found.size).toBe(0);
  });

  it("should extract stroke modifiers, including floats", () => {
    const html = '<button class="ic-close ic-close/1.5 ic-user/2 ic-user/3.75"></button>';
    const found = scanIconClasses(html);
    expect(Array.from(found)).toContain("ic-close/1.5");
    expect(Array.from(found)).toContain("ic-user/2");
    expect(Array.from(found)).toContain("ic-user/3.75");
    expect(Array.from(found)).toContain("ic-close");
  });
});
