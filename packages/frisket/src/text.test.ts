import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { isBinary, readFiles } from "@codenhub/file-scanner";
import { afterAll, describe, expect, it } from "vitest";

import { readText, readTextAsync, readTextUnlessBinary } from "./text.ts";

describe("readText", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "frisket-text-"));

  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it.each([
    ["UTF-8", Buffer.from(`<p class="card">é</p>`)],
    ["UTF-8 after its mark", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(" card ")])],
    ["UTF-16 LE after its mark", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(" card ", "utf16le")])],
    ["UTF-16 BE after its mark", Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(" card ", "utf16le").swap16()])],
    [
      "UTF-16 BE with an odd last byte",
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(" card", "utf16le").swap16(), Buffer.from([0x41])]),
    ],
    ["nothing", Buffer.alloc(0)],
  ])("decodes %s as the scanner's readFiles does", async (_, bytes) => {
    const file = path.join(folder, `${bytes.length}-${bytes[0] ?? "empty"}-${bytes.at(-1) ?? ""}.html`);

    writeFileSync(file, bytes);

    const [read] = [...readFiles([file])];

    expect(readText(file)).toBe(read);
    expect(await readTextAsync(file)).toBe(read);
  });

  it("reads nothing of a file that is gone, or of a folder", async () => {
    const inner = path.join(folder, "inner");

    mkdirSync(inner);

    expect(readText(path.join(folder, "gone.html"))).toBeUndefined();
    expect(readText(inner)).toBeUndefined();
    expect(await readTextAsync(path.join(folder, "gone.html"))).toBeUndefined();
    expect(await readTextAsync(inner)).toBeUndefined();
    expect(await readTextUnlessBinary(path.join(folder, "gone.html"))).toBeUndefined();
  });
});

describe("readTextUnlessBinary", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "frisket-binary-"));
  const text = (length: number) => Buffer.from("card ".repeat(length).slice(0, length));

  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it.each([
    ["text shorter than the probe", text(7999)],
    ["text as long as the probe", text(8000)],
    ["text longer than the probe", Buffer.concat([text(8000), Buffer.from("é"), text(9000)])],
    ["a character split across the end of the probe", Buffer.concat([text(7999), Buffer.from("é"), text(10)])],
    ["a NUL at the start", Buffer.concat([Buffer.from([0]), text(10)])],
    ["a NUL at the last byte of the probe", Buffer.concat([text(7999), Buffer.from([0]), text(10)])],
    ["a NUL past the probe", Buffer.concat([text(8000), Buffer.from([0]), text(10)])],
    [
      "UTF-16 LE, which holds NUL bytes",
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("card ".repeat(2000), "utf16le")]),
    ],
    [
      "UTF-16 BE, which holds NUL bytes",
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(" card", "utf16le").swap16()]),
    ],
    ["nothing", Buffer.alloc(0)],
  ])("reads %s as the scanner's isBinary and readFiles do", async (name, bytes) => {
    const file = path.join(folder, `${name.replaceAll(/\W+/g, "-")}.html`);

    writeFileSync(file, bytes);

    expect(await readTextUnlessBinary(file)).toBe(isBinary(file) ? undefined : [...readFiles([file])][0]);
  });
});
