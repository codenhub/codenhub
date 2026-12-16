import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

// An app of sections of 11 routes each, with search values at two levels, registered, and using every typed
// entry point once: `href` with params and search values, a search function, the hooks, `Link`, a link made with
// `createLink`, links kept as data for the routes they name, the state's matches, and `router.match`. With
// `groups`, each section puts its last six routes in a group, which takes the place of one of them, so the app has
// as many levels as without. A `rich` app, as real ones are, also parses its first param with `params`, loads data
// in each section and group, loads in each child from its `parent`, and reads the data it loaded.
interface Shape {
  readonly sections: number;
  readonly groups: boolean;
  readonly rich?: boolean;
}

const fixture = (router: string, react: string, { sections, groups, rich = false }: Shape): string => {
  const children = ["/item", "/:id", "/:id/edit", "/:a/:b?", "/files/*"];
  const options = (pattern: string, search: string): string => {
    const name = /:([a-z]+\d+)/.exec(pattern)?.[1];
    const entries = [
      search,
      rich && name ? `params: ({ ${name} }) => (${name} === "" ? null : { ${name}: Number(${name}) })` : "",
      rich ? `load: async ({ parent }) => ({ ...(await parent), at: "${pattern}" as const })` : "",
    ].filter(Boolean);
    return entries.length === 0 ? "" : `, { ${entries.join(", ")} }`;
  };
  const rows = (offset: number): string[] => {
    const first = children[offset]!.replaceAll(/(:[a-z]+)/g, `$1${offset}`);
    const second = children[offset]!.replaceAll(/(:[a-z]+)/g, `$1${offset + 5}`).replace("/item", "/item2");
    return [
      `route("${first}"${options(first, `search: (q) => ({ tab: q.get("tab") ?? "x" })`)}),`,
      `route("${second}"${options(second, "")}),`,
    ];
  };
  const section = (index: number): string => {
    const own = [0, 1].flatMap(rows);
    const grouped = [2, 3, 4].flatMap(rows);
    const groupOptions = rich
      ? `{ load: async ({ parent }) => ({ section: (await parent).section, group: ${index} }) }`
      : "{}";
    const inner = groups
      ? [...own, `group("g${index}", ${groupOptions}, (route) => [\n${grouped.slice(0, -1).join("\n")}\n]),`]
      : [...own, ...grouped];
    return `    route("/section${index}", {
      search: (q) => ({ page: Number(q.get("page") ?? "1"), sort: q.get("sort") === "asc" ? ("asc" as const) : ("desc" as const) }),${rich ? `\n      load: async () => ({ section: ${index} }),` : ""}
    }, (route${groups ? ", group" : ""}) => [
        route("/"),
${inner.join("\n")}
    ]),`;
  };
  // A parsed param is a number, which a link then takes.
  const id = rich ? "1" : `"1"`;
  return `import type { ComponentProps } from "react";
import { createRouter, route } from ${JSON.stringify(router)};
import { createLink, Link, type LinkProps, useMatch, useNavigate, useRoute, useRouterState } from ${JSON.stringify(react)};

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

export const href = router.href("/section7/:id1", { params: { id1: ${id} }, search: { page: 2, tab: "y" } });

export const leaf = ${rich ? "await " : ""}router.match("/section2/item").at(-1)${rich ? "?.data" : ""};

router.subscribe((state) => state.matches.find((match) => match.pattern === "/section3/:a3/:b3?")?.search);

const ButtonLink = createLink((props: ComponentProps<"a"> & { readonly variant: "solid" | "plain" }) => <a {...props} />);

const menu: readonly LinkProps<"/section6/:id2/edit" | "/section2/item">[] = [
  { to: "/section6/:id2/edit", params: { id2: ${id} } },
  { to: "/section2/item", search: { page: 2 } },
];

export const Page = () => {
  for (const match of useRouterState().matches) {
    if (match.pattern === "/section9/:id1") {
      void [match.params.id1, match.search.tab${rich ? ", match.data, match.action" : ""}];
    }
  }
  void useMatch("/section5/:id6")${rich ? "?.data" : ""};
  const { params, search, setSearch } = useRoute("/section12/:a3/:b3?");
  const navigate = useNavigate();
  void navigate("/section4/:id2/edit", { params: { id2: params.a3 }, search: { page: search.page } });
  setSearch((current) => ({ ...current, tab: "z" }));
  return (
    <>
      <Link to="/section1/item" search={{ sort: "asc" }} />
      <Link to="/section17/:id6" params={{ id6: ${id} }} search={(current) => ({ ...current, page: 3 })} />
      <ButtonLink to="/section8/:id1" params={{ id1: ${id} }} variant="solid" />
      {menu.map((link) => <Link key={link.to} {...link} />)}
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
const instantiations = (name: string, shape: Shape): number => {
  const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");
  const file = join(directory, `${name}.tsx`);
  writeFileSync(file, fixture(source("./index"), source("./react"), shape));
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

  it(
    "stays under 1.2 million for an app of about 600 routes that parses params, loads from parents, and uses groups",
    { timeout: 60_000 },
    () => {
      // 1,166,963 with TypeScript 6.0.3. Without the links made with `createLink` and kept as data, the app took
      // 1,029,864, 1,144,728 before `Link` typed its props per route, and 1,120,624 before matches typed `data` and
      // `action` and `navigate` took one signature: about twice the 546,373 of the same app without params parsers
      // and loads, which the fixtures above measure. Their shape alone understated a real app's cost.
      expect(instantiations("rich", { sections: 55, groups: true, rich: true })).toBeLessThan(1_200_000);
    },
  );
});
