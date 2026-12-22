import { describe, expect, it } from "vitest";

import { splitKept } from "./kept.ts";
import { type PlaygroundState, trim } from "./trim.ts";

const STATE: PlaygroundState = {
  css: ".card {\n  padding: 1rem;\n}\n.btn.primary {\n  color: blue;\n}\n.gone {\n  margin: 0;\n}\n",
  files: [{ path: "index.html", text: '<div class="card"></div>' }],
  keep: "",
  dropUnreferenced: true,
  minify: false,
};

async function split(state: PlaygroundState) {
  return splitKept((await trim(state)).report);
}

describe("splitKept", () => {
  it("shows each selector the markup kept, with what it needed", async () => {
    expect((await split(STATE)).selectors).toEqual([
      { source: "app.css", selector: ".card", keptBy: null, names: [{ name: ".card", reason: "from index.html" }] },
    ]);
  });

  it("shows a selector a keep line or a frisket keep comment kept", async () => {
    const { selectors } = await split({
      ...STATE,
      css: `/* frisket keep */\n.x {\n  color: red;\n}\n${STATE.css}`,
      keep: "/^gone$/",
    });

    expect(selectors).toContainEqual({
      source: "app.css",
      selector: ".gone",
      keptBy: null,
      names: [{ name: ".gone", reason: "from keep /^gone$/" }],
    });
    expect(selectors).toContainEqual({
      source: "app.css",
      selector: ".x",
      keptBy: "/* frisket keep */ at app.css:1",
      names: [],
    });
  });

  it("lists apart the selectors that need nothing frisket checks", async () => {
    const kept = await split({
      ...STATE,
      css: `${STATE.css}:root {\n  color: red;\n}\nbody, [open] {\n  color: red;\n}\n`,
    });

    expect(kept.unjudged).toBe(":root\nbody\n[open]");
    expect(kept.selectors.map(({ selector }) => selector)).toEqual([".card"]);
  });
});
