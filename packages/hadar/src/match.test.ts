import { describe, expect, it } from "vitest";

import { RouterError } from "./errors";
import { compileRoutes } from "./match";
import { group, route } from "./route";
import type { AnyRoute } from "./types";

const leafPattern = (routes: readonly AnyRoute[], pathname: string): string | null =>
  compileRoutes(routes).match(pathname)?.levels.at(-1)?.pattern ?? null;

const paramsOf = (routes: readonly AnyRoute[], pathname: string): Record<string, unknown> | null => {
  const found = compileRoutes(routes).match(pathname);
  return found === null ? null : { ...found.params };
};

describe("compileRoutes", () => {
  describe("params", () => {
    const numeric = route("/users/:id", {
      params: ({ id }) => (/^\d+$/.test(id) ? { id: Number(id) } : null),
    });

    it("gives a match the values a route's params parsed", () => {
      expect(paramsOf([numeric], "/users/42")).toEqual({ id: 42 });
    });

    it("lets a URL the params reject fall through to the next route", () => {
      const routes = [numeric, route("/users/*"), route("/*")];
      expect(leafPattern(routes, "/users/abc")).toBe("/users/*");
      expect(leafPattern([numeric, route("/*")], "/users/abc")).toBe("/*");
      expect(leafPattern([numeric], "/users/abc")).toBeNull();
    });

    it("tries a less specific branch when a more specific one rejects", () => {
      const routes = [
        route(
          "/:org",
          {
            params: ({ org }) => (org.startsWith("@") ? { org: org.slice(1) } : null),
          },
          (route) => [route("/:repo")],
        ),
        route("/:user/:tab?"),
      ];
      expect(leafPattern(routes, "/@acme/site")).toBe("/:org/:repo");
      expect(paramsOf(routes, "/@acme/site")).toEqual({
        org: "acme",
        repo: "site",
      });
      expect(leafPattern(routes, "/ada/site")).toBe("/:user/:tab?");
    });

    it("passes each route only its own pattern's params, parents' parsed first", () => {
      const seen: unknown[] = [];
      const routes = [
        route(
          "/teams/:team",
          {
            params: ({ team }) => ({ team: team.toUpperCase() }),
          },
          (route) => [
            route("/members/:member", {
              params: (params) => {
                seen.push({ ...params });
                return params;
              },
            }),
          ],
        ),
      ];
      expect(paramsOf(routes, "/teams/a/members/b")).toEqual({
        team: "A",
        member: "b",
      });
      expect(seen).toEqual([{ member: "b" }]);
    });

    it("accepts a Standard Schema, and misses where it reports issues", () => {
      const schema = {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: (value: unknown) => {
            const { id } = value as { id: string };
            return /^\d+$/.test(id) ? { value: { id: Number(id) } } : { issues: [{ message: "not a number" }] };
          },
        },
      };
      const routes = [route("/notes/:id", { params: schema }), route("/*")];
      expect(paramsOf(routes, "/notes/7")).toEqual({ id: 7 });
      expect(leafPattern(routes, "/notes/x")).toBe("/*");
    });

    const failing = new SyntaxError("Cannot convert abc to a BigInt");
    it.each([
      ["a function that throws", () => route("/n/:id", { params: ({ id }) => ({ id: BigInt(id) }) })],
      [
        "a schema whose validate throws",
        () =>
          route("/n/:id", {
            params: {
              "~standard": {
                version: 1 as const,
                vendor: "test",
                validate: (): { value: { id: bigint } } => {
                  throw failing;
                },
              },
            },
          }),
      ],
    ])("treats %s as rejecting the URL, so it falls through", (_, build) => {
      const routes = [build(), route("/*")];
      expect(leafPattern(routes, "/n/abc")).toBe("/*");
      expect(leafPattern([build()], "/n/abc")).toBeNull();
    });

    it("throws for a schema that validates asynchronously", () => {
      const schema = {
        "~standard": {
          version: 1 as const,
          vendor: "test",
          validate: async () => ({ value: {} }),
        },
      };
      expect(() => compileRoutes([route("/notes/:id", { params: schema })]).match("/notes/1")).toThrow(
        expect.objectContaining({ code: "router.invalid_route" }),
      );
    });
  });

  describe("ranking", () => {
    it("prefers a static segment over a param, whichever is declared first", () => {
      const routes = [route("/users/:id"), route("/users/new")];
      expect(leafPattern(routes, "/users/new")).toBe("/users/new");
      expect(leafPattern([...routes].reverse(), "/users/new")).toBe("/users/new");
      expect(leafPattern(routes, "/users/42")).toBe("/users/:id");
    });

    it("prefers a param over an optional param", () => {
      const routes = [route("/a/:x?"), route("/a/:y")];
      expect(leafPattern(routes, "/a/b")).toBe("/a/:y");
    });

    it("prefers an optional param over a splat", () => {
      const routes = [route("/a/*"), route("/a/:x?")];
      expect(leafPattern(routes, "/a/b")).toBe("/a/:x?");
      expect(leafPattern(routes, "/a")).toBe("/a/:x?");
    });

    it("accepts overlapping splat routes of different shapes, as routes.md describes", () => {
      const routes = [route("/:lang?/*"), route("/*")];
      expect(leafPattern(routes, "/")).toBe("/*");
      expect(leafPattern(routes, "/en")).toBe("/:lang?/*");
    });

    it("prefers an exact pattern over one that leaves an optional param empty", () => {
      const routes = [route("/a/:x?"), route("/a")];
      expect(leafPattern(routes, "/a")).toBe("/a");
    });

    it("compares from the first segment, so an early static segment wins", () => {
      const routes = [route("/:org/settings"), route("/admin/:page")];
      expect(leafPattern(routes, "/admin/settings")).toBe("/admin/:page");
    });

    it("keeps declaration order between patterns of equal rank", () => {
      const routes = [route("/:a?/b"), route("/b/:c?")];
      expect(leafPattern(routes, "/b")).toBe("/:a?/b");
      expect(leafPattern([...routes].reverse(), "/b")).toBe("/b/:c?");
    });
  });

  describe("matching", () => {
    it("ignores a trailing slash", () => {
      expect(leafPattern([route("/users")], "/users/")).toBe("/users");
      expect(leafPattern([route("/")], "/")).toBe("/");
    });

    it("is case-sensitive", () => {
      expect(leafPattern([route("/users")], "/Users")).toBeNull();
    });

    it("decodes params and compares static segments with the decoded path", () => {
      const routes = [route("/café/:name")];
      expect(paramsOf(routes, "/caf%C3%A9/a%20b%2Fc")).toEqual({
        name: "a b/c",
      });
    });

    it("lets a route miss when a segment is not valid percent-encoding, so a catch-all takes it", () => {
      const routes = [route("/users/:id"), route("/*")];
      expect(leafPattern(routes, "/users/%E0%A4")).toBe("/*");
      expect(leafPattern([route("/users/:id")], "/users/%E0%A4")).toBeNull();
    });

    it("exposes the rest of the path for a splat, still percent-encoded", () => {
      expect(paramsOf([route("/files/*")], "/files/a%2Fb/c%20d")).toEqual({
        "*": "a%2Fb/c%20d",
      });
      expect(paramsOf([route("/files/*")], "/files")).toEqual({ "*": "" });
    });

    it.each([
      ["/files//x", "x"],
      ["/files/a//b", "a/b"],
      ["/files/x/", "x"],
      ["/files/x//", "x"],
      ["/files//", ""],
    ])("leaves empty segments out of a splat value, so %s gives %j", (pathname, rest) => {
      expect(paramsOf([route("/files/*")], pathname)).toEqual({ "*": rest });
    });

    it.each([
      ["/files/100%", "100%25"],
      ["/files/a%zz/b%2", "a%25zz/b%252"],
      ["/files/%/a%2Fb", "%25/a%2Fb"],
    ])("encodes each percent sign that starts no escape in the splat value of %s", (pathname, rest) => {
      expect(paramsOf([route("/files/*")], pathname)).toEqual({ "*": rest });
    });

    it("leaves empty segments out of a root splat value", () => {
      expect(paramsOf([route("/*")], "//files/x")).toEqual({ "*": "files/x" });
    });

    it("matches a root catch-all on the root path", () => {
      expect(leafPattern([route("/*")], "/")).toBe("/*");
    });

    it("never matches an empty segment with a param", () => {
      expect(leafPattern([route("/users/:id/posts")], "/users//posts")).toBeNull();
    });

    it("tries an optional param both filled and empty", () => {
      const routes = [route("/:lang?/about")];
      expect(paramsOf(routes, "/about")).toEqual({});
      expect(paramsOf(routes, "/pt/about")).toEqual({ lang: "pt" });
      expect(paramsOf(routes, "/about/about")).toEqual({ lang: "about" });
    });

    it("returns params on a null-prototype object", () => {
      const found = compileRoutes([route("/:id")]).match("/1");
      expect(Object.getPrototypeOf(found?.params)).toBeNull();
    });

    it("matches a layout only through its children, returning the chain from the root", () => {
      const layout = route("/users", {}, (route) => [route("/:id")]);
      const table = compileRoutes([layout]);
      expect(table.match("/users")).toBeNull();
      expect(table.match("/users/1")?.levels.map((level) => level.pattern)).toEqual(["/users", "/users/:id"]);
    });

    it("treats a route with empty children as a leaf", () => {
      expect(leafPattern([route("/users", {}, () => [])], "/users")).toBe("/users");
    });
  });

  describe("levels", () => {
    const tree = () => [
      route("/", {}, (route, group) => [
        group("auth", {}, (route) => [route("/settings"), route("/billing", {}, (route) => [route("/:invoice")])]),
        route("/about"),
      ]),
      route("/users", {}, (route) => [route("/"), route("/:id")]),
    ];

    it("adds a level for a group, without a path segment", () => {
      const found = compileRoutes(tree()).match("/billing/7");
      expect(found?.levels.map((level) => [level.pattern, level.path])).toEqual([
        ["/", "/"],
        ["(auth)", "/"],
        ["/billing", "/billing"],
        ["/billing/:invoice", "/billing/:invoice"],
      ]);
      expect({ ...found?.params }).toEqual({ invoice: "7" });
    });

    it("numbers levels by a depth-first walk, the same for the same tree", () => {
      const table = compileRoutes(tree());
      expect(table.levels.map((level) => [level.id, level.pattern])).toEqual([
        [0, "/"],
        [1, "(auth)"],
        [2, "/settings"],
        [3, "/billing"],
        [4, "/billing/:invoice"],
        [5, "/about"],
        [6, "/users"],
        [7, "/users"],
        [8, "/users/:id"],
      ]);
      expect(compileRoutes(tree()).levels.map((level) => level.id)).toEqual(table.levels.map((level) => level.id));
      expect(table.levels.every((level, index) => level.id === index)).toBe(true);
    });

    it("gives a route object mounted twice a level for each occurrence", () => {
      const shared = route("/members");
      const table = compileRoutes([route("/orgs/:org", {}, () => [shared]), route("/teams/:team", {}, () => [shared])]);
      const orgs = table.match("/orgs/a/members")?.levels.at(-1);
      const teams = table.match("/teams/a/members")?.levels.at(-1);
      expect(orgs?.route).toBe(teams?.route);
      expect(orgs?.id).not.toBe(teams?.id);
    });

    it("lists the levels a pattern selects: a layout and its index share one", () => {
      const table = compileRoutes(tree());
      expect(table.levelsOf("/users").map((level) => level.id)).toEqual([6, 7]);
      expect(table.levelsOf("(auth)").map((level) => level.id)).toEqual([1]);
      expect(table.levelsOf("/nothing")).toEqual([]);
    });

    it("skips the branches through a skipped level, its subtree included", () => {
      const routes = [route("/:slug", {}, (route) => [route("/"), route("/edit")]), route("/*")];
      const table = compileRoutes(routes);
      expect(table.match("/a")?.levels.at(-1)?.pattern).toBe("/:slug");
      expect(table.match("/a", new Set([0]))?.levels.at(-1)?.pattern).toBe("/*");
      expect(table.match("/a/edit", new Set([0]))?.levels.at(-1)?.pattern).toBe("/*");
      expect(table.match("/a", new Set([1]))?.levels.at(-1)?.pattern).toBe("/*");
      expect(table.match("/a", new Set([0, 3]))).toBeNull();
    });
  });

  describe("validation", () => {
    const codeAndMessage = (routes: readonly AnyRoute[]): [string, string] => {
      try {
        compileRoutes(routes);
      } catch (error) {
        if (error instanceof RouterError) {
          return [error.code, error.message];
        }
        throw error;
      }
      throw new Error("Expected a RouterError.");
    };

    it("rejects two routes that match the same URLs, whatever their param names", () => {
      expect(codeAndMessage([route("/users/:id"), route("/users/:userId")])).toEqual([
        "router.invalid_route",
        'Routes "/users/:id" and "/users/:userId" match the same URLs.',
      ]);
    });

    it("rejects a child and a route that share a full pattern", () => {
      expect(codeAndMessage([route("/users", {}, (route) => [route("/")]), route("/users")])[0]).toBe(
        "router.invalid_route",
      );
    });

    it('rejects a search function on a "/" child', () => {
      expect(codeAndMessage([route("/users", {}, (route) => [route("/", { search: () => ({}) })])])).toEqual([
        "router.invalid_route",
        'The "/" child of "/users" has a search function. Put it on "/users", which the "/" child shares its URL with.',
      ]);
    });

    it('accepts a search function on a root "/" route', () => {
      expect(() => compileRoutes([route("/", { search: () => ({}) })])).not.toThrow();
    });

    it("names the child pattern as written when it is not valid", () => {
      expect(codeAndMessage([route("/users", {}, (route) => [route(":id")])])[1]).toBe(
        'Route pattern ":id" is not valid: it must start with "/".',
      );
    });

    it("rejects a splat in a parent pattern", () => {
      expect(codeAndMessage([route("/files/*", {}, (route) => [route("/x")])])[1]).toBe(
        'Route pattern "/files/*/x" is not valid: "*" may only be the last segment.',
      );
    });

    it("rejects routes in two groups that match the same URLs", () => {
      expect(
        codeAndMessage([group("a", {}, (route) => [route("/x")]), group("b", {}, (route) => [route("/x")])]),
      ).toEqual(["router.invalid_route", 'Routes "/x" and "/x" match the same URLs.']);
    });

    it("rejects two groups of one name, anywhere in the tree", () => {
      expect(
        codeAndMessage([
          group("a", {}, (route) => [route("/x")]),
          route("/y", {}, (_route, group) => [group("a", {}, (route) => [route("/z")])]),
        ]),
      ).toEqual(["router.invalid_route", 'Two groups are named "a".']);
    });

    it("rejects a group name that is not valid", () => {
      expect(() => group("a b", {}, (route) => [route("/x")])).toThrow(RouterError);
    });

    it("rejects children given as an array", () => {
      // @ts-expect-error -- `children` is a function of `route`.
      expect(() => route("/a", {}, [route("/b")])).toThrow(
        'The children of route "/a" must be a function of route and group, such as (route) => [route("/a")], not an array.',
      );
    });

    it.each([
      ["route", () => route("/a", { children: () => [route("/b")] } as never)],
      ["group", () => group("a", { children: () => [route("/b")] } as never, () => [route("/b")])],
    ])("rejects children given as an option of a %s", (_kind, define) => {
      expect(define).toThrow(
        /are the argument after its options, such as route\("\/a", \{\}, \(route\) => \[route\("\/b"\)\]\), not a "children" option\./,
      );
    });

    it("rejects a param name that repeats a parent's", () => {
      expect(codeAndMessage([route("/:id", {}, (route) => [route("/:id")])])[1]).toBe(
        'Route pattern "/:id/:id" is not valid: the param "id" appears twice.',
      );
    });
  });
});
