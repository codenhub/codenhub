import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

const SECTIONS = 100;

// An app of 100 sections of 11 routes each, with search values at two levels, registered, and using every
// typed entry point once: `href` with params and search values, a search function, the hooks, and `Link`.
const fixture = (router: string, react: string): string => {
  const children = ["/item", "/:id", "/:id/edit", "/:a/:b?", "/files/*"];
  const section = (index: number): string => `    route("/section${index}", {
      search: (q) => ({ page: Number(q.get("page") ?? "1"), sort: q.get("sort") === "asc" ? ("asc" as const) : ("desc" as const) }),
      children: [
        route("/"),
${children
  .flatMap((child, offset) => [
    `        route("${child.replaceAll(/(:[a-z]+)/g, `$1${offset}`)}", { search: (q) => ({ tab: q.get("tab") ?? "x" }) }),`,
    `        route("${child.replaceAll(/(:[a-z]+)/g, `$1${offset + 5}`).replace("/item", "/item2")}"),`,
  ])
  .join("\n")}
      ],
    }),`;
  return `import { createRouter, route } from ${JSON.stringify(router)};
import { Link, useNavigate, useRoute } from ${JSON.stringify(react)};

export const router = createRouter({
  routes: [
    route("/"),
${Array.from({ length: SECTIONS }, (_, index) => section(index)).join("\n")}
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

export const href = router.href("/section7/:id1", { params: { id1: "1" }, search: { page: 2, tab: "y" } });

export const Page = () => {
  const { params, search, setSearch } = useRoute("/section12/:a3/:b3?");
  const navigate = useNavigate();
  void navigate("/section4/:id2/edit", { params: { id2: params.a3 }, search: { page: search.page } });
  setSearch((current) => ({ ...current, tab: "z" }));
  return (
    <>
      <Link to="/section1/item" search={{ sort: "asc" }} />
      <Link to="/section18/:id6" params={{ id6: "1" }} search={(current) => ({ ...current, page: 3 })} />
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

describe("type-checking cost", () => {
  it("stays about linear in the number of routes, for an app of 1,100", { timeout: 60_000 }, () => {
    const source = (name: string): string => fileURLToPath(new URL(name, import.meta.url)).replaceAll("\\", "/");
    const file = join(directory, "app.tsx");
    writeFileSync(file, fixture(source("./index"), source("./react")));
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
    // About 340,000 with TypeScript 6.0.3. Finding a route's search values by filtering every route, as
    // 0.1.0 did, took 7.8 million, and grows with the square of the number of routes.
    expect(program.getInstantiationCount()).toBeLessThan(1_000_000);
  });
});
