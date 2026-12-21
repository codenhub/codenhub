import { describe, expect, it } from "vitest";

import { decodeState, encodeState, fileNameProblem, MAX_FILES, MAX_STATE_BYTES, readAll, StateError } from "./state.ts";
import type { PlaygroundState } from "./trim.ts";

const STATE: PlaygroundState = {
  css: ".md\\:grid { display: grid; }\n/* café ☕ */\n",
  files: [
    { path: "index.html", text: '<div class="md:grid"></div>' },
    { path: "App.vue", text: '<Transition name="fade"><p v-if="x">é</p></Transition>' },
  ],
  keep: ".show\n/^modal-/",
  dropUnreferenced: false,
  minify: true,
};

function base64Url(text: string): string {
  return Buffer.from(text).toString("base64url");
}

async function deflated(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));

  return Buffer.from(await new Response(stream).arrayBuffer()).toString("base64url");
}

describe("encodeState and decodeState", () => {
  it.each([
    ["compressed", true, "v1.z."],
    ["plain", false, "v1.b."],
  ])("round-trip the state %s", async (_, compress, prefix) => {
    const hash = await encodeState(STATE, { compress });

    expect(hash.startsWith(prefix)).toBe(true);
    expect(hash).toMatch(/^v1\.[zb]\.[A-Za-z0-9_-]*$/);
    expect(await decodeState(`#${hash}`)).toEqual(STATE);
    expect(await decodeState(hash)).toEqual(STATE);
  });

  it("compresses when the runtime has CompressionStream", async () => {
    expect((await encodeState(STATE)).startsWith("v1.z.")).toBe(true);
  });

  it("makes a compressed link shorter than a plain one for a real stylesheet", async () => {
    const big = { ...STATE, css: ".btn { padding: 0.5rem 1rem; }\n".repeat(200) };

    expect((await encodeState(big, { compress: true })).length).toBeLessThan(
      (await encodeState(big, { compress: false })).length / 10,
    );
  });

  it.each(["", "#"])("reads %j as no state", async (hash) => {
    expect(await decodeState(hash)).toBeUndefined();
  });

  it.each([
    ["another prefix", "#v2.b.e30", /not made by this playground/],
    ["an unknown encoding", "#v1.x.e30", /not made by this playground/],
    ["characters outside base64url", "#v1.b.e30+", /cut short or damaged/],
    ["an impossible base64 length", "#v1.b.e", /cut short or damaged/],
    ["text that is not JSON", `#v1.b.${base64Url("{")}`, /cut short or damaged/],
    [
      "bytes that are not UTF-8",
      `#v1.b.${Buffer.from([0x7b, 0xff, 0x7d]).toString("base64url")}`,
      /cut short or damaged/,
    ],
    ["deflate data cut short", "#v1.z.q1Y", /cut short or damaged/],
    ["JSON that is not an object", `#v1.b.${base64Url("[]")}`, /no playground state/],
  ])("rejects %s", async (_, hash, message) => {
    const decoding = decodeState(hash);

    await expect(decoding).rejects.toBeInstanceOf(StateError);
    await expect(decoding).rejects.toThrow(message);
  });

  it.each([
    ["a missing stylesheet", { ...STATE, css: undefined }, /stylesheet or the keep list/],
    ["a keep list that is not text", { ...STATE, keep: [".show"] }, /stylesheet or the keep list/],
    ["an option that is not a boolean", { ...STATE, minify: "yes" }, /options/],
    ["no files", { ...STATE, files: [] }, new RegExp(`between 1 and ${MAX_FILES}`)],
    [
      "too many files",
      { ...STATE, files: Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ path: `${i}.html`, text: "" })) },
      /between 1 and/,
    ],
    ["a file with no text", { ...STATE, files: [{ path: "index.html" }] }, /no name or text/],
  ])("rejects a state with %s", async (_, state, message) => {
    await expect(decodeState(`v1.b.${base64Url(JSON.stringify(state))}`)).rejects.toThrow(message);
  });

  it("drops fields the state does not have", async () => {
    const extra = { ...STATE, files: [{ ...STATE.files[0], extra: 1 }], admin: true };

    expect(await decodeState(`v1.b.${base64Url(JSON.stringify(extra))}`)).toEqual({
      ...STATE,
      files: [STATE.files[0]],
    });
  });

  it("stops decompressing past the size limit", async () => {
    const bomb = new Uint8Array(MAX_STATE_BYTES + 1).fill(0x20);

    await expect(decodeState(`v1.z.${await deflated(bomb)}`)).rejects.toThrow(/more than 2 MB/);
  });

  it("rejects a plain state past the size limit", async () => {
    const big = Buffer.alloc(MAX_STATE_BYTES + 1, 0x20).toString("base64url");

    await expect(decodeState(`v1.b.${big}`)).rejects.toThrow(/more than 2 MB/);
  });

  it.each([true, false])("refuses to make a link the page could not read back, compress: %s", async (compress) => {
    const big = { ...STATE, css: " ".repeat(MAX_STATE_BYTES) };

    await expect(encodeState(big, { compress })).rejects.toThrow(StateError);
    await expect(encodeState(big, { compress })).rejects.toThrow(/more than 2 MB/);
  });
});

describe("fileNameProblem", () => {
  const files = [
    { path: "index.html", text: "" },
    { path: "  ", text: "" },
    { path: " index.html ", text: "" },
    { path: "App.vue", text: "" },
  ];

  it("accepts a name no other file has", () => {
    expect(fileNameProblem(files, 3)).toBeUndefined();
  });

  it("asks for a name when it is blank", () => {
    expect(fileNameProblem(files, 1)).toMatch(/^Name the file/);
  });

  it("names a duplicate, ignoring surrounding spaces", () => {
    expect(fileNameProblem(files, 0)).toBe("Another file is named index.html. Give each file its own name.");
    expect(fileNameProblem(files, 2)).toBe("Another file is named index.html. Give each file its own name.");
  });
});

describe("readAll", () => {
  it("stops reading, and cancels the stream, once it passes the limit", async () => {
    let cancelled = false;
    // Endless, as a decompression bomb is to a reader that waits for its end.
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(0x10000)),
      cancel: () => {
        cancelled = true;
      },
    });

    await expect(readAll(endless, MAX_STATE_BYTES)).rejects.toThrow(/more than 2 MB/);
    expect(cancelled).toBe(true);
  });
});
