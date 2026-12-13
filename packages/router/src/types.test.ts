import { describe, expectTypeOf, it } from "vitest";

import type { PathParams, PathParamsInput } from "./pattern";
import { createRouter, route } from "./router";
import type {
  AnyRouter,
  RedirectTarget,
  RouteData,
  RouteParams,
  RoutePattern,
  RouteSearch,
  RouteTarget,
  TargetOptions,
} from "./types";

const router = createRouter({
  routes: [
    route("/"),
    route("/users", {
      search: (params) => ({ q: params.get("q") ?? "" }),
      children: [
        route("/"),
        route("/:id", {
          search: (params) => ({ tab: params.get("tab") === "posts" ? ("posts" as const) : ("profile" as const) }),
        }),
      ],
    }),
    route("/:lang?/about"),
    route("/files/*"),
  ],
});

type AppRouter = typeof router;

describe("route types", () => {
  it("infers every full pattern of the tree, layouts included", () => {
    expectTypeOf<RoutePattern<AppRouter>>().toEqualTypeOf<
      "/" | "/users" | "/users/:id" | "/:lang?/about" | "/files/*"
    >();
  });

  it("merges a route's search values with its parents'", () => {
    expectTypeOf<RouteSearch<AppRouter, "/users/:id">>().toEqualTypeOf<{
      readonly q: string;
      readonly tab: "posts" | "profile";
    }>();
    expectTypeOf<RouteSearch<AppRouter, "/users">>().toEqualTypeOf<{ readonly q: string }>();
  });

  it("types params from the pattern", () => {
    expectTypeOf<PathParams<"/users/:id">>().toEqualTypeOf<{ readonly id: string }>();
    expectTypeOf<PathParams<"/:lang?/about">>().toEqualTypeOf<{ readonly lang: string | undefined }>();
    expectTypeOf<PathParams<"/files/*">>().toEqualTypeOf<{ readonly "*": string }>();
    expectTypeOf<PathParamsInput<"/:lang?/about">>().toEqualTypeOf<{ readonly lang?: string | number | undefined }>();
    expectTypeOf<PathParamsInput<"/users/:id">>().toEqualTypeOf<{ readonly id: string | number }>();
    expectTypeOf<{ "*": number }>().not.toExtend<PathParamsInput<string>>();
    expectTypeOf<{ "*": string; id: number }>().toExtend<PathParamsInput<string>>();
  });

  it("requires params only for patterns that have required ones", () => {
    expectTypeOf(router.href("/users/:id", { params: { id: "42" }, search: { tab: "posts" } })).toEqualTypeOf<string>();
    expectTypeOf(router.href("/users")).toEqualTypeOf<string>();
    expectTypeOf(router.href("/files/*")).toEqualTypeOf<string>();
    // Type checks only: these calls would throw at runtime.
    const rejected = (): void => {
      // @ts-expect-error -- `id` is required.
      router.href("/users/:id");
      // @ts-expect-error -- `id` is required.
      router.href("/users/:id", { params: {} });
      // @ts-expect-error -- Not a route of this router.
      router.href("/user/:id", { params: { id: "1" } });
      // @ts-expect-error -- `page` is not a search value of this route.
      router.href("/users", { search: { page: 2 } });
      // @ts-expect-error -- `tab` is "posts" or "profile".
      router.href("/users/:id", { params: { id: "1" }, search: { tab: "post" } });
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it('accepts as a target only patterns a URL can match, not a layout without a "/" child', () => {
    const layouts = createRouter({
      routes: [route("/settings", { children: [route("/profile")] }), route("/users", { children: [route("/")] })],
    });
    expectTypeOf<RouteTarget<typeof layouts>>().toEqualTypeOf<"/settings/profile" | "/users">();
    expectTypeOf<RoutePattern<typeof layouts>>().toEqualTypeOf<"/settings" | "/settings/profile" | "/users">();
    const rejected = (): void => {
      // @ts-expect-error -- No URL matches "/settings" on its own.
      layouts.href("/settings");
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("types a search value as the route's own value, and any search value when the route's is not one", () => {
    const typed = createRouter({
      routes: [
        route("/d", {
          search: (query) => ({
            page: Number(query.get("page") ?? "1"),
            tags: query.getAll("tag"),
            from: new Date(),
            seen: new Set<string>(),
          }),
        }),
      ],
    });
    expectTypeOf(
      typed.href("/d", { search: { page: 2, tags: ["a"], from: new Date(), seen: "a" } }),
    ).toEqualTypeOf<string>();
    // A value written through `toJSON()`, such as a Date, spreads back from the current values.
    expectTypeOf(
      typed.href("/d", { search: (current) => ({ page: current.page + 1, from: current.from }) }),
    ).toEqualTypeOf<string>();
    const rejected = (): void => {
      // @ts-expect-error -- `from` is a Date.
      typed.href("/d", { search: { from: "2026-01-01" } });
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("types a search function by the target route's current values", () => {
    expectTypeOf(
      router.href("/users/:id", {
        params: { id: "1" },
        search: (current) => {
          expectTypeOf(current).toEqualTypeOf<{ readonly q: string; readonly tab: "posts" | "profile" }>();
          return { ...current, tab: "posts" };
        },
      }),
    ).toEqualTypeOf<string>();
    const rejected = (): void => {
      // @ts-expect-error -- `tab` is "posts" or "profile".
      router.href("/users/:id", { params: { id: "1" }, search: (current) => ({ ...current, tab: "post" }) });
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("types the preload and redirect hooks by their route's pattern and search values", () => {
    route("/teams/:team/:member?", {
      search: (params) => ({ page: Number(params.get("page") ?? "1") }),
      preload: ({ params, search, signal, location }) => {
        expectTypeOf(params.team).toEqualTypeOf<string>();
        expectTypeOf(params.member).toEqualTypeOf<string | undefined>();
        expectTypeOf(search).toEqualTypeOf<{ readonly page: number }>();
        expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
        expectTypeOf(location.pathname).toEqualTypeOf<string>();
      },
      redirect: async ({ search }) => (search.page > 9 ? "/teams" : null),
    });
    // @ts-expect-error -- A redirect returns where to go, or nothing.
    route("/x", { redirect: () => 1 });
  });

  it("builds a redirect target with the router it belongs to when the hook's return type is written", () => {
    const routes = [
      route("/login"),
      route("/admin", { redirect: (): RedirectTarget => (Math.random() > 0.5 ? guarded.href("/login") : null) }),
    ] as const;
    const guarded = createRouter({ routes });
    expectTypeOf<RoutePattern<typeof guarded>>().toEqualTypeOf<"/login" | "/admin">();
  });

  it("accepts any pattern on an untyped router", () => {
    const untyped = createRouter({ routes: [] as ReturnType<typeof route>[] });
    expectTypeOf(untyped.href("/anything/:x", { params: { x: "1" } })).toEqualTypeOf<string>();
  });

  it("infers the route from the pattern alone, not from the params given", () => {
    const mixed = createRouter({ routes: [route("/", { children: [route("/users/:id"), route("/files/*")] })] });
    expectTypeOf(mixed.href("/files/*", { params: { "*": "a/b" } })).toEqualTypeOf<string>();
    const link = <P extends RouteTarget<typeof mixed>>(_props: TargetOptions<typeof mixed, P> & { to: P }): void => {};
    link({ to: "/files/*", params: { "*": "a/b" } });
    link({ to: "/users/:id", params: { id: "1" } });
  });

  it("infers search values from a Standard Schema's output, as from a search function", () => {
    // Declared as zod declares its schemas' `~standard`, with distinct input and output types.
    interface Schema<Input, Output> {
      readonly "~standard": {
        readonly version: 1;
        readonly vendor: string;
        readonly validate: (value: unknown) => { value: Output } | { issues: readonly { message: string }[] };
        readonly types?: { readonly input: Input; readonly output: Output };
      };
    }
    const schema = null as unknown as Schema<{ page?: string }, { page: number; sort: "new" | "old" }>;
    const typed = createRouter({ routes: [route("/list", { search: schema })] });
    expectTypeOf<RouteSearch<typeof typed, "/list">>().toEqualTypeOf<{ page: number; sort: "new" | "old" }>();
    expectTypeOf(typed.href("/list", { search: { page: 2, sort: "old" } })).toEqualTypeOf<string>();
    const rejected = (): void => {
      // @ts-expect-error -- `sort` is "new" or "old".
      typed.href("/list", { search: { sort: "oldest" } });
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("lets a child's search value replace its parent's of the same key, as the runtime merge does", () => {
    const overriding = createRouter({
      routes: [
        route("/p", {
          search: (query) => ({ page: Number(query.get("page") ?? "1"), keep: query.has("keep") }),
          children: [route("/c", { search: (query) => ({ page: query.get("page") ?? "" }) })],
        }),
      ],
    });
    expectTypeOf<RouteSearch<typeof overriding, "/p/c">>().toEqualTypeOf<{
      readonly keep: boolean;
      readonly page: string;
    }>();
  });

  it("infers a route's data from its load, and undefined without one", () => {
    const loading = createRouter({
      routes: [
        route("/users", {
          search: (params) => ({ q: params.get("q") ?? "" }),
          load: ({ search, signal }) => {
            expectTypeOf(search).toEqualTypeOf<{ readonly q: string }>();
            expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
            return Promise.resolve([search.q]);
          },
          children: [route("/:id", { load: ({ params }) => ({ id: params.id }) })],
        }),
        route("/about"),
      ],
    });
    expectTypeOf<RouteData<typeof loading, "/users">>().toEqualTypeOf<Promise<string[]>>();
    expectTypeOf<RouteData<typeof loading, "/users/:id">>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<RouteData<typeof loading, "/about">>().toEqualTypeOf<undefined>();
  });

  it("types params by what a route's params parse, and links by what a URL can hold of them", () => {
    const parsed = createRouter({
      routes: [
        route("/teams/:team", {
          params: ({ team }) => (team === "" ? null : { team: team as `@${string}` }),
          children: [
            route("/notes/:id/:from?", {
              params: ({ id, from }) => ({ id: Number(id), from: from === undefined ? undefined : new Date(from) }),
              load: ({ params }) => {
                expectTypeOf(params.id).toEqualTypeOf<number>();
                return null;
              },
            }),
            route("/raw/:slug", { params: ({ slug }) => ({ slug: new Map([[slug, 1]]) }) }),
          ],
        }),
      ],
    });
    expectTypeOf<RouteParams<typeof parsed, "/teams/:team/notes/:id/:from?">>().toEqualTypeOf<{
      readonly team: `@${string}`;
      readonly id: number;
      readonly from: Date | undefined;
    }>();
    expectTypeOf<RouteParams<typeof parsed, "/teams/:team">>().toEqualTypeOf<{ readonly team: `@${string}` }>();
    expectTypeOf(
      parsed.href("/teams/:team/notes/:id/:from?", { params: { team: "@a", id: 4, from: new Date() } }),
    ).toEqualTypeOf<string>();
    // A value a URL cannot hold, such as a Map, is built from the pattern's own input type.
    expectTypeOf(parsed.href("/teams/:team/raw/:slug", { params: { team: "@a", slug: "x" } })).toEqualTypeOf<string>();
    const rejected = (): void => {
      // @ts-expect-error -- `id` is a number.
      parsed.href("/teams/:team/notes/:id/:from?", { params: { team: "@a", id: "4" } });
      // @ts-expect-error -- `team` starts with "@".
      parsed.href("/teams/:team/notes/:id/:from?", { params: { team: "a", id: 4 } });
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("reads search values of any pattern on an untyped router as unknown", () => {
    expectTypeOf<RouteSearch<AnyRouter, "/users/:id">>().toEqualTypeOf<Readonly<Record<string, unknown>>>();
  });
});

describe("children built from their parent", () => {
  it("types a child's hooks with the parent's params and search values", () => {
    const built = createRouter({
      routes: [
        route("/orgs/:org", {
          params: ({ org }) => ({ org: org.toUpperCase() as Uppercase<string> }),
          search: (params) => ({ q: params.get("q") ?? "" }),
          children: (child) => [
            child("/projects/:id", {
              search: (params) => ({ tab: params.get("tab") ?? "" }),
              load: ({ params, search }) => {
                expectTypeOf(params.org).toEqualTypeOf<Uppercase<string>>();
                expectTypeOf(params.id).toEqualTypeOf<string>();
                expectTypeOf(search.q).toEqualTypeOf<string>();
                expectTypeOf(search.tab).toEqualTypeOf<string>();
                return params.id;
              },
            }),
          ],
        }),
      ],
    });
    expectTypeOf<RoutePattern<typeof built>>().toEqualTypeOf<"/orgs/:org" | "/orgs/:org/projects/:id">();
    expectTypeOf<RouteData<typeof built, "/orgs/:org/projects/:id">>().toEqualTypeOf<string>();
  });
});

describe("search value literals", () => {
  it("keeps the literal values a search function returns, without `as const`", () => {
    const literal = createRouter({
      routes: [route("/notes", { search: (query) => ({ mode: query.get("mode") === "edit" ? "edit" : "view" }) })],
    });
    expectTypeOf<RouteSearch<typeof literal, "/notes">["mode"]>().toEqualTypeOf<"edit" | "view">();
    const rejected = (): void => {
      // @ts-expect-error -- "edt" is not a mode.
      literal.href("/notes", { search: { mode: "edt" } });
    };
    expectTypeOf(rejected).toBeFunction();
  });
});

describe("layout data", () => {
  it("types a layout's data by the level that loads, whatever its index route", () => {
    const layout = createRouter({
      routes: [route("/notes/:id", { load: () => Promise.resolve(1), children: [route("/"), route("/edit")] })],
    });
    expectTypeOf<RouteData<typeof layout, "/notes/:id">>().toEqualTypeOf<Promise<number>>();
    expectTypeOf<RouteData<typeof layout, "/notes/:id/edit">>().toEqualTypeOf<undefined>();
  });
});
