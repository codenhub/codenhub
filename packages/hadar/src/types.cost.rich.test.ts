import { describe, expect, it } from "vitest";

import { instantiations } from "./types.cost.test-support";

// Apart from types.cost.test.ts, since each fixture takes seconds and Vitest runs files, not tests, side by side.
describe("type-checking cost", () => {
  it(
    "stays under 1.2 million for an app of about 600 routes that parses params, loads from parents, and uses groups",
    { timeout: 60_000 },
    () => {
      // 1,166,963 with TypeScript 6.0.3. Without the links made with `createLink` and kept as data, the app took
      // 1,029,864, 1,144,728 before `Link` typed its props per route, and 1,120,624 before matches typed `data` and
      // `action` and `navigate` took one signature: about twice the 546,373 of the same app without params parsers
      // and loads, which `types.cost.test.ts` measures. Their shape alone understated a real app's cost.
      expect(instantiations("rich", { sections: 55, groups: true, rich: true })).toBeLessThan(1_200_000);
    },
  );
});
