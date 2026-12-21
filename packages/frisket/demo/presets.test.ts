import { describe, expect, it } from "vitest";

import { PRESETS } from "./presets.ts";
import { trim } from "./trim.ts";

// What each preset's summary says goes, as docs/comparison.md lists it.
const DROPPED: Record<string, { selectors: string[]; unreferenced: string[] }> = {
  escaped: { selectors: [".gadget"], unreferenced: [] },
  nesting: { selectors: [":is(.card) .badge"], unreferenced: [] },
  "never-matching": { selectors: [".btn:not(.btn)"], unreferenced: [] },
  "vue-transition": { selectors: [".unused-panel", ".slide-enter-active"], unreferenced: [] },
  "react-transition-group": { selectors: [".toast-enter", ".unused-banner"], unreferenced: [] },
  table: { selectors: ["thead th", "tfoot td", "caption"], unreferenced: [] },
  keep: { selectors: [".collapsing"], unreferenced: [] },
  unreferenced: { selectors: [], unreferenced: ["--unused-accent", "pulse"] },
};

describe("presets", () => {
  it("covers every preset with the result its summary describes", () => {
    expect(PRESETS.map(({ id }) => id).toSorted()).toEqual(Object.keys(DROPPED).toSorted());
  });

  it.each(PRESETS.map((preset) => [preset.id, preset] as const))(
    "%s drops what its summary says",
    async (id, preset) => {
      const { report, notices } = await trim(preset.state);

      expect(report.selectors.map(({ selector }) => selector)).toEqual(DROPPED[id]!.selectors);
      expect(report.unreferenced.map(({ name }) => name)).toEqual(DROPPED[id]!.unreferenced);
      expect(notices).toEqual([]);
    },
  );

  it("keeps Vue's named transition classes", async () => {
    const { css } = await trim(PRESETS.find(({ id }) => id === "vue-transition")!.state);

    expect(css).toContain(".fade-enter-active");
    expect(css).toContain(".v-leave-to");
  });

  it("drops what keep kept once the keep list is cleared", async () => {
    const { state } = PRESETS.find(({ id }) => id === "keep")!;
    const { report } = await trim({ ...state, keep: "" });

    expect(report.selectors.map(({ selector }) => selector)).toEqual([
      ".dropdown-menu.show",
      ".modal-backdrop",
      ".collapsing",
    ]);
  });

  it("keeps unread tokens and keyframes with dropUnreferenced off", async () => {
    const { state } = PRESETS.find(({ id }) => id === "unreferenced")!;
    const { report, css } = await trim({ ...state, dropUnreferenced: false });

    expect(report.unreferenced).toEqual([]);
    expect(css).toContain("--unused-accent");
    expect(css).toContain("@keyframes pulse");
  });
});
