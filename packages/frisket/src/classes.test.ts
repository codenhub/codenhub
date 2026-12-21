import { describe, expect, it } from "vitest";

import { findClasses, findWords } from "./classes.ts";
import { growth, MAX_GROWTH } from "./test-utils.ts";

const known = new Set(["btn", "primary", "md:flex", "px-1", "px-1.5", "w-1/2"]);
const found = (content: string) => [...findClasses(content, known)];

describe("findClasses", () => {
  it.each([
    ["a class attribute", `<a class="btn primary">`, ["btn", "primary"]],
    ["a variant", `<div class="md:flex">`, ["md:flex"]],
    ["a Svelte class directive", `<a class:primary={isPrimary}>`, ["primary"]],
    ["a CSS module's property", "styles.btn", ["btn"]],
    ["a half step, not the whole step before its dot", `<div class="px-1.5">`, ["px-1.5"]],
    ["a fraction", `<div class="w-1/2">`, ["w-1/2"]],
    ["a half step that ends a sentence", "// keeps px-1.5.", ["px-1.5"]],
    ["a class directive on a half step", `<div class:px-1.5={tight}>`, ["px-1.5"]],
  ])("finds %s", (_case, content, names) => {
    expect(found(content)).toEqual(names);
  });

  it.each([
    ["an arbitrary value", "w-[calc(100%-2rem)]"],
    ["an arbitrary variant", "[&>svg]:size-4"],
    ["a custom property shorthand", "bg-(--brand)"],
    ["a leading important modifier", "!mt-0"],
    ["a trailing important modifier", "mt-1!"],
    ["a container query variant", "@lg:flex"],
    ["a variant with a value", "data-[state=open]:block"],
    ["a name with a letter outside ASCII", "café"],
  ])("finds %s, whole between spaces", (_case, name) => {
    const classes = new Set([name, "btn"]);

    expect([...findClasses(`btn ${name}\n${name}`, classes)]).toEqual(["btn", name, name]);
    expect([...findClasses(`{"class": "${name}", 'x': '${name}'}`, classes)]).toEqual([name, name]);
  });

  it("finds nothing in a word that only holds a known class", () => {
    expect(found("buttons btn-group")).toEqual([]);
  });

  it("reads a long run of dots in linear time", async () => {
    expect(await growth((scale) => expect(found(`${".".repeat(6250 * scale)}x btn`)).toEqual(["btn"]))).toBeLessThan(
      MAX_GROWTH,
    );
  }, 30_000);

  it("reads a long run of quotes inside a word in linear time", async () => {
    expect(await growth((scale) => expect(found(`a${'"'.repeat(6250 * scale)}a btn`)).toEqual(["btn"]))).toBeLessThan(
      MAX_GROWTH,
    );
  }, 30_000);
});

describe("findWords", () => {
  it.each([
    ["a tag and its attributes", `<table id="main" data-state="open">`, ["table", "id", "main", "data-state", "open"]],
    ["each part of a word around a dot, a colon, or a slash", "table.data", ["table.data", "table", "data"]],
    [
      "the attribute a dataset property sets",
      "root.dataset.motionLevel = 1",
      ["root.dataset.motionLevel", "root", "dataset", "motionLevel", "data-motion-level", "1"],
    ],
    [
      "the attribute an ARIA property sets",
      "el.ariaValueNow = 1",
      ["el.ariaValueNow", "el", "ariaValueNow", "aria-valuenow", "1"],
    ],
    ["the attribute readOnly sets", "input.readOnly = 1", ["input.readOnly", "input", "readOnly", "readonly", "1"]],
    ["a word without a full stop that ends a sentence", "a table.", ["a", "table"]],
  ])("reads %s", (_case, content, words) => {
    expect([...findWords(content)]).toEqual(words);
  });
});
