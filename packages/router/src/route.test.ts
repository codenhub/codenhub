import { describe, expect, it } from "vitest";

import { RouterError } from "./errors";
import { compileRoutes } from "./match";
import { group, GROUP, isGroup, isNotFound, NotFound, notFound, route } from "./route";
import type { AnyRoute } from "./types";

// Calls `define` and returns the code and message of the router error it throws.
const failure = (define: () => unknown): { code: string; message: string } => {
  try {
    define();
  } catch (error) {
    expect(error).toBeInstanceOf(RouterError);
    return { code: (error as RouterError).code, message: (error as RouterError).message };
  }
  throw new Error("Expected a router error.");
};

describe("notFound", () => {
  it("throws a NotFound", () => {
    expect(() => notFound()).toThrow(NotFound);
    expect(() => notFound()).toThrow("Not found");
  });

  it("is told apart by isNotFound from any other error", () => {
    let thrown: unknown;
    try {
      notFound();
    } catch (error) {
      thrown = error;
    }
    expect(isNotFound(thrown)).toBe(true);
    expect(thrown).toMatchObject({ name: "NotFound" });
    expect(isNotFound(new Error("Not found"))).toBe(false);
    expect(isNotFound({ name: "NotFound" })).toBe(false);
    expect(isNotFound(undefined)).toBe(false);
  });
});

describe("route", () => {
  it("calls its children function once, with route and group, and keeps the list it returns", () => {
    const calls: unknown[][] = [];
    const parent = route("/a", {
      children: (...args) => {
        calls.push(args);
        return [route("/b")];
      },
    });
    expect(calls).toEqual([[route, group]]);
    expect(parent.options.children?.map((child: AnyRoute) => child.pattern)).toEqual(["/b"]);
  });

  it("rejects children given as a list, naming the route", () => {
    expect(
      failure(() =>
        // @ts-expect-error -- `children` is a function of `route`.
        route("/a", { children: [route("/b")] }),
      ),
    ).toEqual({
      code: "router.invalid_route",
      message:
        'The children of route "/a" must be a function of route and group, such as (route) => [route("/a")], not an array.',
    });
  });

  it("rejects a children function that returns no list", () => {
    expect(
      failure(() =>
        // @ts-expect-error -- `children` returns routes.
        route("/a", { children: () => route("/b") }),
      ).code,
    ).toBe("router.invalid_route");
  });
});

describe("group", () => {
  it("is a level named `(name)` with its children, which isGroup tells from a route", () => {
    const auth = group("auth", { children: (route) => [route("/settings")] });
    expect(auth.pattern).toBe("(auth)");
    expect((auth as unknown as Record<typeof GROUP, string>)[GROUP]).toBe("auth");
    expect(isGroup(auth)).toBe(true);
    expect(isGroup(route("/(auth)"))).toBe(false);
    expect(auth.options.children?.map((child: AnyRoute) => child.pattern)).toEqual(["/settings"]);
  });

  it.each(["", "a b", "a/b", "(a)", "a:b"])("rejects the name %j", (name) => {
    expect(failure(() => group(name, { children: () => [route("/a")] })).code).toBe("router.invalid_route");
  });

  it("accepts letters, digits, `_`, `.`, and `-` in a name", () => {
    expect(group("Admin_2.x-y", { children: () => [route("/a")] }).pattern).toBe("(Admin_2.x-y)");
  });

  it("requires children, as a function", () => {
    expect(
      failure(() =>
        // @ts-expect-error -- A group must have children.
        group("auth", {}),
      ),
    ).toEqual({ code: "router.invalid_route", message: 'The group "auth" must have children.' });
    expect(
      failure(() =>
        // @ts-expect-error -- `children` is a function of `route`.
        group("auth", { children: [route("/a")] }),
      ).code,
    ).toBe("router.invalid_route");
  });

  it.each(["search", "params", "action", "notFound"])("rejects `%s`, which belongs to a route with a path", (key) => {
    const options = { [key]: () => ({}), children: () => [route("/a")] };
    expect(failure(() => group("auth", options as never))).toEqual({
      code: "router.invalid_route",
      message: `Group "auth" cannot have "${key}", which belongs to a route with a path.`,
    });
  });

  it("is rejected by createRouter when two share a name, or when it has no routes", () => {
    const twice = [
      group("auth", { children: (route) => [route("/a")] }),
      route("/b", { children: (_route, group) => [group("auth", { children: (route) => [route("/c")] })] }),
    ];
    expect(failure(() => compileRoutes(twice))).toEqual({
      code: "router.invalid_route",
      message: 'Two groups are named "auth".',
    });
    expect(failure(() => compileRoutes([group("empty", { children: () => [] })]))).toEqual({
      code: "router.invalid_route",
      message: 'Group "empty" has no routes.',
    });
  });
});
