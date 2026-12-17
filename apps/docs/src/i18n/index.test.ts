import { describe, expect, it } from "vitest";

import { defaultLocale, locales, messagesFor } from ".";

/** Every string in a dictionary, by its dotted key. */
function entries(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") {
    return [[prefix, value]];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => entries(child, prefix === "" ? key : `${prefix}.${key}`));
  }
  return [];
}

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();

describe("dictionaries", () => {
  const english = new Map(entries(messagesFor(defaultLocale)));

  it.each(locales)("%s has no empty text", (locale) => {
    const empty = entries(messagesFor(locale))
      .filter(([, text]) => text.trim() === "")
      .map(([key]) => key);

    expect(empty).toEqual([]);
  });

  // A translation that drops or renames `{version}` shows the brace text, or
  // loses the value, and the type check cannot see inside a string.
  it.each(locales)("%s asks for the same values as English in every text", (locale) => {
    const mismatched = entries(messagesFor(locale))
      .filter(
        ([key, text]) => english.has(key) && placeholders(text).join() !== placeholders(english.get(key) ?? "").join(),
      )
      .map(([key]) => key);

    expect(mismatched).toEqual([]);
  });

  it.each(locales)("%s has every text English has", (locale) => {
    const keys = new Set(entries(messagesFor(locale)).map(([key]) => key));

    expect([...english.keys()].filter((key) => !keys.has(key))).toEqual([]);
  });
});
