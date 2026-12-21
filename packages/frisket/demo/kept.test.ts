import { describe, expect, it } from "vitest";

import { explainKept } from "./kept.ts";
import { type PlaygroundState, trim } from "./trim.ts";

const STATE: PlaygroundState = {
  css: ".card {\n  padding: 1rem;\n}\n.btn.primary {\n  color: blue;\n}\n.gone {\n  margin: 0;\n}\n",
  files: [{ path: "index.html", text: '<div class="card"></div>' }],
  keep: "",
  dropUnreferenced: true,
  minify: false,
};

async function explain(state: PlaygroundState) {
  return explainKept(state, (await trim(state)).report);
}

describe("explainKept", () => {
  it("names the names each kept selector needs, with the file that shows them", async () => {
    const { selectors } = await explain(STATE);

    expect(selectors).toEqual([
      { selector: ".card", shown: [{ name: ".card", files: ["index.html"] }], keptBy: [], marked: false },
    ]);
  });

  it("names each file that shows a name, when there are several", async () => {
    const { selectors } = await explain({
      ...STATE,
      files: [
        { path: " a.html ", text: '<b class="btn"></b>' },
        { path: "b.html", text: '<i class="primary card"></i>' },
        { path: "c.html", text: '<i class="btn primary"></i>' },
      ],
    });

    expect(selectors).toEqual([
      { selector: ".card", shown: [{ name: ".card", files: ["b.html"] }], keptBy: [], marked: false },
      {
        selector: ".btn.primary",
        shown: [
          { name: ".btn", files: ["a.html", "c.html"] },
          { name: ".primary", files: ["b.html", "c.html"] },
        ],
        keptBy: [],
        marked: false,
      },
    ]);
  });

  it("names the keep line that keeps a selector the markup does not", async () => {
    const { selectors } = await explain({ ...STATE, keep: "/^gone$/\n.card" });

    expect(selectors).toContainEqual({ selector: ".gone", shown: [], keptBy: ["/^gone$/"], marked: false });
    // The markup keeps .card on its own, so its keep line is not its reason.
    expect(selectors).toContainEqual({
      selector: ".card",
      shown: [{ name: ".card", files: ["index.html"] }],
      keptBy: [],
      marked: false,
    });
  });

  it("tells a selector a frisket keep comment keeps", async () => {
    const { selectors } = await explain({ ...STATE, css: `/* frisket keep */\n${STATE.css.replace(".card", ".x")}` });

    expect(selectors).toContainEqual({ selector: ".x", shown: [], keptBy: [], marked: true });
  });

  it("gives the rules kept with no markup at all, which need nothing frisket checks", async () => {
    const report = await explain({
      ...STATE,
      css: `${STATE.css}:root {\n  color: red;\n}\n[open] {\n  color: red;\n}\n`,
    });

    expect(report.unjudged).toContain(":root");
    expect(report.unjudged).toContain("[open]");
    expect(report.unjudged).not.toContain(".card");
    expect(report.unjudged).not.toMatch(/^\/\*!/);
    expect(report.selectors.map(({ selector }) => selector)).toEqual([".card"]);
  });
});
