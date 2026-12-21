import { describe, expect, it } from "vitest";

import { buildConfig, type PlaygroundState, parseKeep, STYLESHEET_PATH, trim } from "./trim.ts";

const STATE: PlaygroundState = {
  css: ".card {\n  padding: 1rem;\n}\n.gone {\n  margin: 0;\n}\n",
  files: [{ path: "index.html", text: '<div class="card"></div>' }],
  keep: "",
  dropUnreferenced: true,
  minify: false,
};

describe("parseKeep", () => {
  it("takes one entry per line, trimmed, and skips blank lines", () => {
    expect(parseKeep("  .show \r\n\n#app\n   \n[data-theme]")).toEqual([".show", "#app", "[data-theme]"]);
  });

  it("reads /pattern/flags as a regular expression", () => {
    expect(parseKeep("/^modal-/\n/^Fira Code$/i")).toEqual([/^modal-/, /^Fira Code$/i]);
  });

  it("leaves a line that only starts with / for frisket to judge", () => {
    expect(parseKeep("/half")).toEqual(["/half"]);
  });

  it("names the line of a pattern that does not compile", () => {
    expect(() => parseKeep(".show\n/(/")).toThrow(/^keep, line 2: \/\(\/ is not a regular expression/);
  });
});

describe("buildConfig", () => {
  it("passes the stylesheet as one stylesheet named app.css, with keep and dropUnreferenced", () => {
    const config = buildConfig({ ...STATE, keep: ".show\n/^modal-/", dropUnreferenced: false });

    expect(config.stylesheets?.map(({ name }) => name)).toEqual([STYLESHEET_PATH]);
    expect(config.keep).toEqual([".show", /^modal-/]);
    expect(config.dropUnreferenced).toBe(false);
  });

  it("passes dropUnreferenced when it is on, never leaving it to frisket's default", () => {
    expect(buildConfig(STATE).dropUnreferenced).toBe(true);
  });
});

describe("trim", () => {
  it("returns the trimmed stylesheet, the report, and both sizes in UTF-8 bytes, as frisket gives them", async () => {
    const state = { ...STATE, css: `${STATE.css}/* café */\n` };
    const result = await trim(state);

    expect(result.css).toContain(".card");
    expect(result.css).not.toContain(".gone");
    expect(result.report.selectors).toEqual([{ source: STYLESHEET_PATH, selector: ".gone", missing: [".gone"] }]);
    expect(result.bytesBefore).toBe(new TextEncoder().encode(state.css).byteLength);
    expect(result.bytesBefore).toBe(state.css.length + 1);
    // What it kept as the stylesheet lays it out, the comment included, which is what frisket build prints.
    expect(result.bytesAfter).toBe(new TextEncoder().encode(".card {\n  padding: 1rem;\n}\n/* café */\n").byteLength);
  });

  it("compacts the output when minify is on, and keeps frisket's sizes", async () => {
    const [compacted, laidOut] = await Promise.all([trim({ ...STATE, minify: true }), trim(STATE)]);

    expect(compacted.css).toBe("/*! frisket */ .card{padding: 1rem}");
    expect([compacted.bytesBefore, compacted.bytesAfter]).toEqual([laidOut.bytesBefore, laidOut.bytesAfter]);
  });

  it("trims the spaces around a file's name, so its extension still picks how it is read", async () => {
    const result = await trim({
      ...STATE,
      css: ".fade-enter-active {\n  opacity: 1;\n}\n",
      files: [
        { path: " App.vue ", text: '<template><Transition name="fade"><p v-if="x"></p></Transition></template>' },
      ],
    });

    expect(result.report.selectors).toEqual([]);
  });

  it("fails with frisket's own message on a keep entry it rejects", async () => {
    await expect(trim({ ...STATE, keep: "table td" })).rejects.toThrow(/table td/);
  });
});
