import { describe, expect, it } from "vitest";

import { RouterError } from "./errors";
import { compileRoutes } from "./match";
import { route } from "./router";
import type { AnyRoute } from "./types";

const leafPattern = (routes: readonly AnyRoute[], pathname: string): string | null =>
  compileRoutes(routes).match(pathname)?.levels.at(-1)?.pattern ?? null;

const paramsOf = (routes: readonly AnyRoute[], pathname: string): Record<string, string> | null => {
  const found = compileRoutes(routes).match(pathname);
  return found === null ? null : { ...found.params };
};

describe("compileRoutes", () => {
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
      expect(paramsOf(routes, "/caf%C3%A9/a%20b%2Fc")).toEqual({ name: "a b/c" });
    });

    it("lets a route miss when a segment is not valid percent-encoding, so a catch-all takes it", () => {
      const routes = [route("/users/:id"), route("/*")];
      expect(leafPattern(routes, "/users/%E0%A4")).toBe("/*");
      expect(leafPattern([route("/users/:id")], "/users/%E0%A4")).toBeNull();
    });

    it("exposes the rest of the path for a splat, still percent-encoded", () => {
      expect(paramsOf([route("/files/*")], "/files/a%2Fb/c%20d")).toEqual({ "*": "a%2Fb/c%20d" });
      expect(paramsOf([route("/files/*")], "/files")).toEqual({ "*": "" });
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
      const layout = route("/users", { children: [route("/:id")] });
      const table = compileRoutes([layout]);
      expect(table.match("/users")).toBeNull();
      expect(table.match("/users/1")?.levels.map((level) => level.pattern)).toEqual(["/users", "/users/:id"]);
    });

    it("treats a route with empty children as a leaf", () => {
      expect(leafPattern([route("/users", { children: [] })], "/users")).toBe("/users");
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
      expect(codeAndMessage([route("/users", { children: [route("/")] }), route("/users")])[0]).toBe(
        "router.invalid_route",
      );
    });

    it('rejects a search function on a "/" child', () => {
      expect(codeAndMessage([route("/users", { children: [route("/", { search: () => ({}) })] })])).toEqual([
        "router.invalid_route",
        'The "/" child of "/users" has a search function. Put it on "/users", which the "/" child shares its URL with.',
      ]);
    });

    it('accepts a search function on a root "/" route', () => {
      expect(() => compileRoutes([route("/", { search: () => ({}) })])).not.toThrow();
    });

    it("names the child pattern as written when it is not valid", () => {
      expect(codeAndMessage([route("/users", { children: [route(":id")] })])[1]).toBe(
        'Route pattern ":id" is not valid: it must start with "/".',
      );
    });

    it("rejects a splat in a parent pattern", () => {
      expect(codeAndMessage([route("/files/*", { children: [route("/x")] })])[1]).toBe(
        'Route pattern "/files/*/x" is not valid: "*" may only be the last segment.',
      );
    });

    it("rejects a param name that repeats a parent's", () => {
      expect(codeAndMessage([route("/:id", { children: [route("/:id")] })])[1]).toBe(
        'Route pattern "/:id/:id" is not valid: the param "id" appears twice.',
      );
    });
  });
});
