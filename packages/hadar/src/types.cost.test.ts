import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

// An app of sections of 11 routes each, with search values at two levels, registered, and using every typed
// entry point once: `href` with params and search values, a search function, the hooks, `Link`, and the state's
// matches. With `groups`, each section puts its last six routes in a group, which takes the place of one of them,
// so the app has as many levels as without.
const fixture = (router: string, react: string, sections: number, groups: boolean): string => {
  const children = ["/item", "/:id", "/:id/edit", "/:a/:b?", "/files/*"];
  const rows = (offset: number): string[] => [
    `route("${children[offset]!.replaceAll(/(:[a-z]+)/g, `$1${offset}`)}", { search: (q) => ({ tab: q.get("tab") ?? "x" }) }),`,
    `route("${children[offset]!.replaceAll(/(:[a-z]+)/g, `$1${offset + 5}`).replace("/item", "/item2")}"),`,
  ];
  const section = (index: number): string => {
    const own = [0, 1].flatMap(rows);
    const grouped = [2, 3, 4].flatMap(rows);
    const inner = groups
      ? [...own, `group("g${index}", {}, (route) => [\n${grouped.slice(0, -1).join("\n")}\n]),`]
      : [...own, ...grouped];
    return `    route("/section${index}", {
      search: (q) => ({ page: Number(q.get("page") ?? "1"), sort: q.get("sort") === "asc" ? ("asc" as const) : ("desc" as const) }),
    }, (route${groups ? ", group" : ""}) => [
        route("/"),
${inner.join("\n")}
    ]),`;
  };
  return `import { createRouter, route } from ${JSON.stringify(router)};
import { Link, useNavigate, useRoute, useRouterState } from ${JSON.stringify(react)};

export const router = createRouter({
  routes: [
    route("/"),
${Array.from({ length: sections }, (_, index) => section(index)).join("\n")}
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

export const href = router.href("/section7/:id1", { params: { id1: "1" }, search: { page: 2, tab: "y" } });

router.subscribe((state) => state.matches.find((match) => match.pattern === "/section3/:a3/:b3?")?.search);

export const Page = () => {
  for (const match of useRouterState().matches) {
    if (match.pattern === "/section9/:id1") {
      void [match.params.id1, match.search.tab];
    }
  }
  const { params, search, setSearch } = useRoute("/section12/:a3/:b3?");
  const navigate = useNavigate();
  void navigate("/section4/:id2/edit", { params: { id2: params.a3 }, search: { page: search.page } });
  setSearch((current) => ({ ...current, tab: "z" }));
  return (
    <>
      <Link to="/section1/item" search={{ sort: "asc" }} />
      <Link to="/section17/:id6" params={{ id6: "1" }} search={(current) => ({ ...current, page: 3 })} />
    </>
  );
};
`;
};

// Inside the package, so the fixture resolves React's types as the package's own files do.
const cache = fileURLToPath(new URL("../node_modules/.cache", import.meta.url));
mkdirSync(cache, { recursive: true });
const directory = mkdtempSync(join(cache, "router-types-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

// Type-checks the fixture against the package's source, expecting no errors, and returns how many types the
// checker instantiated.
const instantiations = (name: string, sections: number, groups: boolean): number => {
  const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");
  const file = join(directory, `${name}.tsx`);
  writeFileSync(file, fixture(source("./index"), source("./react"), sections, groups));
  const config = ts.getParsedCommandLineOfConfigFile(
    fileURLToPath(new URL("../tsconfig.src.json", import.meta.url)),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const options: ts.CompilerOptions = {
    ...config?.options,
    composite: false,
    incremental: false,
    jsx: ts.JsxEmit.ReactJSX,
  };
  const program = ts.createProgram([file], options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"))).toEqual([]);
  return program.getInstantiationCount();
};

describe("type-checking cost", () => {
  it("stays about linear in the number of routes, for an app of 1,100", { timeout: 60_000 }, () => {
    // 797,805 with TypeScript 6.0.3, 758,621 before the state's matches were typed, and 695,329 before groups and
    // `parent`. Finding a route's search values by filtering every route, as 0.1.0 did, took 7.8 million, and grows
    // with the square of the number of routes.
    expect(instantiations("large", 100, false)).toBeLessThan(1_000_000);
  });

  it(
    "stays within 1.2 times the cost before groups, for an app of about 200 routes in groups",
    { timeout: 60_000 },
    () => {
      // 208,836 with TypeScript 6.0.3, 198,337 before the state's matches were typed (168,538 without the groups).
      // Before groups and `parent`, the same app with a pathless layout, `route("/", { children })`, in place of each
      // group took 189,325.
      expect(instantiations("groups", 18, true)).toBeLessThanOrEqual(Math.round(189_325 * 1.2));
    },
  );
});
