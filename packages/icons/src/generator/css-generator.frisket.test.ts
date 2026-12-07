import type * as Frisket from "frisket";
import { describe, expect, it, vi } from "vitest";

import { generateBaseCss } from "./css-generator.js";

/* frisket 0.4 names the four layers alone in `LAYER_ORDER`. The `/frisket`
   source runs on the project's frisket, so the generator must state the
   sublayers itself under either version. */
vi.mock("frisket", async (load) => ({
  ...(await load<typeof Frisket>()),
  LAYER_ORDER: "@layer theme,base,components,utilities;",
}));

describe("cascade layers under a frisket that names no sublayer", () => {
  it("states the sublayers of utilities itself, families first", () => {
    expect(generateBaseCss()).toMatch(
      /^@layer theme,base,components,utilities;\n@layer utilities\.families,utilities\.icons;\n/,
    );
  });
});
