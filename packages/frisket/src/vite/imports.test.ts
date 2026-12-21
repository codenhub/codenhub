import { describe, expect, it } from "vitest";

import { importRequestsIn } from "./imports.ts";

describe("importRequestsIn", () => {
  it.each([
    ['@import "a.css";', ["a.css"]],
    ["@import url(./a.css?inline) layer(base);", ["./a.css"]],
    // PostCSS, which Vite inlines an import with, reads a comment after `@import` as a space.
    ['@import/**/"a.css";', ["a.css"]],
    ['/* @import "a.css"; */ .x{}', []],
    [String.raw`.x::before{content:"@import 'a.css'"}`, []],
    [String.raw`.x::before{content:'\'@import "a.css"'}`, []],
    ['.x::before{content:"/*"}@import "a.css";', ["a.css"]],
    ['@use "a"; @forward "b";', []],
  ])("in %s, finds %j", (code, requests) => {
    expect(importRequestsIn(code)).toEqual(requests);
  });
});
