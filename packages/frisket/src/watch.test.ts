import path from "node:path";

import { describe, expect, it } from "vitest";

import { folderOf } from "./watch.ts";

describe("folderOf", () => {
  const cwd = path.resolve("/site");

  it.each([
    ["templates/**/*.html", "templates"],
    ["app/views/*.erb", "app/views"],
    ["**/*.html", "."],
    ["src/{a,b}/*.tsx", "src"],
    ["src/@(pages|views)/**/*.html", "src"],
    ["pages/about.html", "pages"],
  ])("watches %s from %s", (entry, folder) => {
    expect(folderOf(entry, cwd)).toBe(path.resolve(cwd, folder));
  });
});
