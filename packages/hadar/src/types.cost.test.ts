import { describe, expect, it } from "vitest";

import { instantiations } from "./types.cost.test-support";

describe("type-checking cost", () => {
  it("stays about linear in the number of routes, for an app of 1,100", { timeout: 60_000 }, () => {
    // 857,055 with TypeScript 6.0.3. About 80,000 of them come once, from spreading the links kept as data into
    // `Link`, when TypeScript works out how `LinkProps` varies with its pattern across every route. Without the links
    // made with `createLink` and kept as data, the app took 761,983, and 831,105 before `Link` typed its props per
    // route; 796,130 before matches typed `data` and `action` and `navigate` took one signature, 758,621 before the
    // state's matches were typed, and 695,329 before groups and `parent`. Finding a route's search values by
    // filtering every route, as 0.1.0 did, took 7.8 million, and grows with the square of the number of routes.
    expect(instantiations("large", { sections: 100, groups: false })).toBeLessThan(1_000_000);
  });

  it(
    "stays within 1.2 times the cost before groups, for an app of about 200 routes in groups",
    { timeout: 60_000 },
    () => {
      // 222,011 with TypeScript 6.0.3. Without the links made with `createLink` and kept as data, the app took
      // 196,108, and 215,944 before `Link` typed its props per route; 208,748 before matches typed `data` and
      // `action` and `navigate` took one signature, and 198,337 before the state's matches were typed (168,538
      // without the groups). Before groups and `parent`, the same app without those links and with a pathless
      // layout, `route("/", { children })`, in place of each group took 189,325.
      expect(instantiations("groups", { sections: 18, groups: true })).toBeLessThanOrEqual(Math.round(189_325 * 1.2));
    },
  );
});
