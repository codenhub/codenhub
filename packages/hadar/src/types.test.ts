import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterAll, describe, expect, expectTypeOf, it } from "vitest";

import type {
  ActionContext,
  GroupBuilderFor,
  HookContext,
  LoadContext,
  LoadResult,
  NavigateOptions,
  NotFound,
  RegisteredContext,
  RegisteredState,
  RouteBuilderFor,
  RouterLocation,
} from "./index";
// @ts-expect-error -- Renamed `HookContext`.
import type { RouteContext } from "./index";
// @ts-expect-error -- Internal.
import type { StandardResult } from "./index";
// @ts-expect-error -- Internal.
import type { TargetArgs } from "./index";
// @ts-expect-error -- Internal.
import type { PathParamsInput as InternalPathParamsInput } from "./index";
import * as entry from "./index";
import type { PathParams, PathParamsInput } from "./pattern";
import { group } from "./route";
import { createRouter, redirect, route } from "./router";
import type {
  AnyRouter,
  RouteAction,
  RouteData,
  RouteMatch,
  RouteParams,
  RoutePattern,
  RouteSearch,
  RouteTarget,
  TargetOptions,
} from "./types";

const router = createRouter({
  routes: [
    route("/"),
    route(
      "/users",
      {
        search: (params) => ({ q: params.get("q") ?? "" }),
      },
      (route) => [
        route("/"),
        route("/:id", {
          search: (params) => ({ tab: params.get("tab") === "posts" ? ("posts" as const) : ("profile" as const) }),
        }),
      ],
    ),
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
      routes: [route("/settings", {}, (route) => [route("/profile")]), route("/users", {}, (route) => [route("/")])],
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

  it("types the preload and guard hooks by their route's pattern and search values", () => {
    route("/teams/:team/:member?", {
      search: (params) => ({ page: Number(params.get("page") ?? "1") }),
      preload: ({ params, search, signal, location }) => {
        expectTypeOf(params.team).toEqualTypeOf<string>();
        expectTypeOf(params.member).toEqualTypeOf<string | undefined>();
        expectTypeOf(search).toEqualTypeOf<{ readonly page: number }>();
        expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
        expectTypeOf(location.pathname).toEqualTypeOf<string>();
      },
      guard: async ({ search }) => {
        if (search.page > 9) {
          throw redirect(new URL("/teams", "https://app.test"));
        }
      },
    });
  });

  it("takes a pattern or a URL as a redirect's target", () => {
    expectTypeOf(redirect(new URL("https://app.test/login"))).toEqualTypeOf<ReturnType<typeof redirect>>();
    expectTypeOf(redirect(new URL("https://client.test/callback"), { external: true })).toEqualTypeOf<
      ReturnType<typeof redirect>
    >();
    // @ts-expect-error -- A URL takes no params, search values, or fragment; they are in the URL.
    redirect(new URL("https://app.test/login"), { search: { next: "/" } });
    // @ts-expect-error -- Only a URL can be external; a pattern is always the app's.
    redirect("/login", { external: true });
  });

  it("accepts any pattern on an untyped router", () => {
    const untyped = createRouter({ routes: [] as ReturnType<typeof route>[] });
    expectTypeOf(untyped.href("/anything/:x", { params: { x: "1" } })).toEqualTypeOf<string>();
  });

  it("infers the route from the pattern alone, not from the params given", () => {
    const mixed = createRouter({
      routes: [route("/", {}, (route) => [route("/users/:id"), route("/files/*")])],
    });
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
        route(
          "/p",
          {
            search: (query) => ({ page: Number(query.get("page") ?? "1"), keep: query.has("keep") }),
          },
          (route) => [route("/c", { search: (query) => ({ page: query.get("page") ?? "" }) })],
        ),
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
        route(
          "/users",
          {
            search: (params) => ({ q: params.get("q") ?? "" }),
            load: ({ search, signal }) => {
              expectTypeOf(search).toEqualTypeOf<{ readonly q: string }>();
              expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
              return Promise.resolve([search.q]);
            },
          },
          (route) => [route("/:id", { load: ({ params }) => ({ id: params.id }) })],
        ),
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
        route(
          "/teams/:team",
          {
            params: ({ team }) => (team === "" ? null : { team: team as `@${string}` }),
          },
          (route) => [
            route("/notes/:id/:from?", {
              params: ({ id, from }) => ({ id: Number(id), from: from === undefined ? undefined : new Date(from) }),
              load: ({ params }) => {
                expectTypeOf(params.id).toEqualTypeOf<number>();
                return null;
              },
            }),
            route("/raw/:slug", { params: ({ slug }) => ({ slug: new Map([[slug, 1]]) }) }),
          ],
        ),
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
        route(
          "/orgs/:org",
          {
            params: ({ org }) => ({ org: org.toUpperCase() as Uppercase<string> }),
            search: (params) => ({ q: params.get("q") ?? "" }),
          },
          (child) => [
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
        ),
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
      routes: [route("/notes/:id", { load: () => Promise.resolve(1) }, (route) => [route("/"), route("/edit")])],
    });
    expectTypeOf<RouteData<typeof layout, "/notes/:id">>().toEqualTypeOf<Promise<number>>();
    expectTypeOf<RouteData<typeof layout, "/notes/:id/edit">>().toEqualTypeOf<undefined>();
  });

  it("types a match of a shared pattern as either level's data, since its index level holds none", () => {
    const layout = createRouter({
      routes: [route("/notes/:id", { load: () => Promise.resolve(1) }, (route) => [route("/"), route("/edit")])],
    });
    for (const match of layout.match("/notes/1")) {
      if (match.pattern === "/notes/:id") {
        expectTypeOf(match.data).toEqualTypeOf<Promise<number> | undefined>();
      }
    }
  });
});

describe("parent data", () => {
  it("types `parent` as the nearest ancestor's load result, through a layout without one and through a group", () => {
    createRouter({
      routes: [
        route(
          "/orgs/:org",
          {
            load: () => ({ org: 1 }),
          },
          (route, group) => [
            route("/team", {}, (route) => [
              route("/members", {
                load: ({ parent }) => {
                  expectTypeOf(parent).toEqualTypeOf<{ org: number }>();
                },
              }),
            ]),
            group(
              "admin",
              {
                load: ({ parent }) => {
                  expectTypeOf(parent).toEqualTypeOf<{ org: number }>();
                },
              },
              (route) => [route("/settings")],
            ),
            group("billing", {}, (route) => [
              route("/invoices", {
                load: ({ parent }) => {
                  expectTypeOf(parent).toEqualTypeOf<{ org: number }>();
                },
              }),
            ]),
            group("plans", { load: () => "plans" as const }, (route) => [
              route("/compare", {
                load: ({ parent }) => {
                  expectTypeOf(parent).toEqualTypeOf<"plans">();
                },
              }),
            ]),
            route("/archive", { load: () => undefined }, (route) => [
              route("/old", {
                load: ({ parent }) => {
                  expectTypeOf(parent).toEqualTypeOf<undefined>();
                },
              }),
            ]),
          ],
        ),
        route("/top", {
          load: ({ parent }) => {
            expectTypeOf(parent).toEqualTypeOf<undefined>();
          },
        }),
      ],
    });
  });

  it("types `parent` from a `load` that takes its context, since the children are an argument of their own", () => {
    const typed = (): void => {
      route("/orgs/:org", { load: () => 1 }, (route, group) => [
        route("/projects", { load: ({ signal }) => (signal.aborted ? "aborted" : "projects") }, (route) => [
          route("/:id", {
            load: ({ parent }) => {
              expectTypeOf(parent).toEqualTypeOf<string>();
            },
          }),
        ]),
        group("admin", { load: ({ params }) => ({ org: params.org }) }, (route) => [
          route("/members", {
            load: ({ parent }) => {
              expectTypeOf(parent).toEqualTypeOf<{ org: string }>();
            },
          }),
        ]),
      ]);
    };
    expectTypeOf(typed).toBeFunction();
  });

  it("types children built apart from their parent through RouteBuilderFor and GroupBuilderFor", () => {
    interface Org {
      readonly name: string;
    }
    interface OrgRoute {
      readonly pattern: "/orgs/:org";
      readonly search: { readonly q: string };
      readonly data: Promise<Org>;
    }
    const orgRoutes = (route: RouteBuilderFor<OrgRoute>, group: GroupBuilderFor<OrgRoute>) => [
      route("/projects/:id", {
        load: ({ params, search, parent }) => {
          expectTypeOf(params.org).toEqualTypeOf<string>();
          expectTypeOf(params.id).toEqualTypeOf<string>();
          expectTypeOf(search.q).toEqualTypeOf<string>();
          expectTypeOf(parent).toEqualTypeOf<Promise<Org>>();
        },
      }),
      group("admin", {}, (route) => [route("/members")]),
    ];
    // Passed through an arrow, so TypeScript checks it after inferring the options: passed as is, it would be
    // checked before the context-sensitive `search` and `load` are, against a parent with neither.
    const orgs = route(
      "/orgs/:org",
      {
        search: (query) => ({ q: query.get("q") ?? "" }),
        load: async ({ params }): Promise<Org> => ({ name: params.org }),
      },
      (route, group) => orgRoutes(route, group),
    );
    const app = createRouter({ routes: [orgs] });
    app.href("/orgs/:org/projects/:id", { params: { org: "a", id: "1" } });
    app.href("/orgs/:org/members", { params: { org: "a" } });

    const parsed = (route: RouteBuilderFor<{ pattern: "/users/:id"; parsedParams: { readonly id: number } }>) => [
      route("/posts", {
        load: ({ params }) => {
          expectTypeOf(params.id).toEqualTypeOf<number>();
        },
      }),
    ];
    route("/users/:id", { params: ({ id }) => ({ id: Number(id) }) }, (route) => parsed(route));

    const wrong = (route: RouteBuilderFor<{ pattern: "/orgs/:org"; data: Promise<number> }>) => [route("/x")];
    route("/orgs/:org", { load: async (): Promise<Org> => ({ name: "Coden" }) }, (route) =>
      // @ts-expect-error -- A builder for another parent's data cannot build these children.
      wrong(route),
    );
  });
});

describe("groups", () => {
  const grouped = createRouter({
    routes: [
      route(
        "/orgs/:org",
        {
          search: (query) => ({ q: query.get("q") ?? "" }),
        },
        (route, group) => [
          route("/"),
          group(
            "auth",
            {
              guard: ({ params, search }) => {
                expectTypeOf(params.org).toEqualTypeOf<string>();
                expectTypeOf(search).toEqualTypeOf<{ readonly q: string }>();
              },
            },
            (route) => [
              route("/settings", {
                load: ({ params, search }) => {
                  expectTypeOf(params.org).toEqualTypeOf<string>();
                  expectTypeOf(search.q).toEqualTypeOf<string>();
                  return params.org;
                },
              }),
            ],
          ),
        ],
      ),
      group("public", {}, (route) => [route("/about")]),
    ],
  });
  type Grouped = typeof grouped;

  it("names a group `(name)` among the patterns, never among the targets", () => {
    expectTypeOf<RoutePattern<Grouped>>().toEqualTypeOf<
      "/orgs/:org" | "(auth)" | "/orgs/:org/settings" | "(public)" | "/about"
    >();
    expectTypeOf<RouteTarget<Grouped>>().toEqualTypeOf<"/orgs/:org" | "/orgs/:org/settings" | "/about">();
    const rejected = (): void => {
      // @ts-expect-error -- A group is not a link target.
      grouped.href("(auth)");
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("gives a group's children its parent's prefix and params, and the group its parent's", () => {
    expectTypeOf<RouteParams<Grouped, "(auth)">>().toEqualTypeOf<{ readonly org: string }>();
    expectTypeOf<RouteSearch<Grouped, "(auth)">>().toEqualTypeOf<{ readonly q: string }>();
    expectTypeOf<RouteParams<Grouped, "/orgs/:org/settings">>().toEqualTypeOf<{ readonly org: string }>();
    expectTypeOf<RouteData<Grouped, "/orgs/:org/settings">>().toEqualTypeOf<string>();
    expectTypeOf(grouped.href("/orgs/:org/settings", { params: { org: "a" } })).toEqualTypeOf<string>();
  });

  it("takes no URL options on a group, and requires its children", () => {
    const rejected = (): void => {
      // @ts-expect-error -- A group owns no URL, so it has no search values.
      group("a", { search: (query: URLSearchParams) => ({ q: query.get("q") }) }, () => []);
      // @ts-expect-error -- A group has no action, so no submission to accept from another site.
      group("c", { acceptCrossSite: true }, (route) => [route("/c")]);
      // @ts-expect-error -- A group must have children.
      group("b", {});
    };
    expectTypeOf(rejected).toBeFunction();
  });
});

describe("contract", () => {
  it("exports `NotFound` as a type only, leaving `isNotFound` as the check", () => {
    expect(Object.keys(entry)).not.toContain("NotFound");
    // @ts-expect-error -- A type only, so `new NotFound()` and `instanceof NotFound` do not compile.
    expect(entry.NotFound).toBeUndefined();
    expectTypeOf(entry.isNotFound).guards.toEqualTypeOf<NotFound>();
  });

  it("rejects `children` given as a list", () => {
    const rejected = (): void => {
      // @ts-expect-error -- `children` is a function of `route`.
      route("/a", {}, [route("/b")]);
    };
    expectTypeOf(rejected).toBeFunction();
  });

  it("types a route's action result, awaited", () => {
    const acting = createRouter({
      routes: [route("/notes", { action: async ({ formData }) => ({ saved: formData.has("title") }) }), route("/")],
    });
    expectTypeOf<RouteAction<typeof acting, "/notes">>().toEqualTypeOf<{ saved: boolean } | undefined>();
    expectTypeOf<RouteAction<typeof acting, "/">>().toEqualTypeOf<undefined>();
  });

  it("gives `state` and `location.state` the registered state type", () => {
    expectTypeOf<NavigateOptions<typeof router, "/">["state"]>().toEqualTypeOf<RegisteredState | undefined>();
    expectTypeOf<RouterLocation["state"]>().toEqualTypeOf<RegisteredState | undefined>();
  });

  it("types function params by the target's current params, and checks what they return", () => {
    const update = (): void => {
      router.href("/users/:id", {
        params: (current) => {
          expectTypeOf(current).toEqualTypeOf<Partial<RouteParams<AppRouter, "/users/:id">>>();
          return { id: 2 };
        },
      });
      // @ts-expect-error -- `id` is required.
      router.href("/users/:id", { params: () => ({}) });
      // @ts-expect-error -- `id` is required.
      router.href("/users/:id", {});
    };
    expectTypeOf(update).toBeFunction();
  });

  it("keeps a page behind a navigation, the one on screen or a location", () => {
    const navigate = (location: RouterLocation): void => {
      void router.navigate("/users", { background: true });
      void router.navigate("/users", { background: location });
      // @ts-expect-error -- `true` or a location.
      void router.navigate("/users", { background: false });
    };
    expectTypeOf(navigate).toBeFunction();
  });

  it("types the state's matches by pattern, for a router's own routes", () => {
    const read = (state: ReturnType<AppRouter["getState"]>): void => {
      for (const match of state.matches) {
        if (match.pattern === "/users/:id") {
          expectTypeOf(match.params).toEqualTypeOf<{ readonly id: string }>();
          expectTypeOf(match.search).toEqualTypeOf<{ readonly q: string; readonly tab: "posts" | "profile" }>();
        }
      }
    };
    router.subscribe(read);
    expectTypeOf<ReturnType<AppRouter["getState"]>["matches"][number]["pattern"]>().toEqualTypeOf<
      RoutePattern<AppRouter>
    >();
    expectTypeOf<ReturnType<AnyRouter["getState"]>["matches"][number]>().toEqualTypeOf<RouteMatch>();
  });

  it("types a narrowed match's data and action, in the state, a load's result, and `match()`", () => {
    const notes = createRouter({
      routes: [
        route("/", {}, (route) => [
          route("/notes/:id", {
            params: ({ id }) => ({ id: Number(id) }),
            load: async ({ params }) => ({ id: params.id, title: "A" }),
            action: async () => ({ saved: true }),
          }),
          route("/about"),
        ]),
      ],
    });
    type Note = Promise<{ id: number; title: string }>;
    const read = (matches: ReturnType<typeof notes.match>): void => {
      for (const match of matches) {
        if (match.pattern === "/notes/:id") {
          expectTypeOf(match.params).toEqualTypeOf<{ readonly id: number }>();
          expectTypeOf(match.data).toEqualTypeOf<Note>();
          expectTypeOf(match.action).toEqualTypeOf<{ saved: boolean } | undefined>();
        }
        if (match.pattern === "/about") {
          expectTypeOf(match.data).toEqualTypeOf<undefined>();
          expectTypeOf(match.action).toEqualTypeOf<undefined>();
        }
      }
    };
    read(notes.getState().matches);
    const rendered = async (): Promise<void> => {
      const result = await notes.load("/notes/1");
      read(result.state.matches);
      const leaf = result.state.matches.at(-1);
      if (leaf?.pattern === "/notes/:id") {
        expectTypeOf((await leaf.data).title).toEqualTypeOf<string>();
      }
    };
    expectTypeOf(rendered).toBeFunction();
    read(notes.match("/notes/1"));
    expectTypeOf(notes.match("/notes/1")[0]!.data).toEqualTypeOf<Note | undefined>();
    expectTypeOf<ReturnType<AnyRouter["match"]>[number]>().toEqualTypeOf<RouteMatch>();
  });

  it("loads a URL into a result, and invalidates by pattern or predicate", () => {
    expectTypeOf(router.load).returns.toEqualTypeOf<Promise<LoadResult<AppRouter>>>();
    const invalidate = (): void => {
      void router.invalidate("/users");
      void router.invalidate((match) => match.pattern === "/users");
      // @ts-expect-error -- Not a route of this router.
      void router.invalidate("/user");
    };
    expectTypeOf(invalidate).toBeFunction();
  });

  // The usage docs/routes.md "A hook in a file of its own" shows.
  it("accepts hooks written in a file of their own against the exported context types", () => {
    const requireUser = async ({ context, location }: HookContext): Promise<void> => {
      expectTypeOf(context).toEqualTypeOf<RegisteredContext>();
      if (location.pathname === "/") {
        throw redirect("/");
      }
    };
    const loadNote = ({ params, signal }: LoadContext<"/notes/:id">): Promise<string> => {
      expectTypeOf(params.id).toEqualTypeOf<string>();
      return Promise.resolve(signal.aborted ? "" : params.id);
    };
    const saveNote = ({ formData }: ActionContext<"/notes/:id">): string => String(formData.get("title"));
    const tree = [
      route("/account", { guard: requireUser, component: () => null }),
      route("/notes/:id", { guard: requireUser, load: loadNote, action: saveNote, component: () => null }),
    ];
    expectTypeOf(tree).toBeArray();
  });

  it("exports the hook context, and not the internal or renamed types", () => {
    expectTypeOf<HookContext["signal"]>().toEqualTypeOf<AbortSignal>();
    expectTypeOf<
      [RouteContext, StandardResult<unknown>, TargetArgs<object, "/">, InternalPathParamsInput]
    >().toBeArray();
  });
});

// Inside the package, so the fixture resolves React's and vitest's types as the package's own files do.
const cache = fileURLToPath(new URL("../node_modules/.cache", import.meta.url));
mkdirSync(cache, { recursive: true });
const directory = mkdtempSync(join(cache, "router-registered-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

// A registered router changes the types of every file in a program, so it is checked in a program of its own.
const registered = (router: string, react: string): string => `import { expectTypeOf } from "vitest";
import { createRouter, route, type RouterLocation } from ${JSON.stringify(router)};
import { use } from "react";
import { Link, lazyRoute, useNavigate, useRoute } from ${JSON.stringify(react)};

// Components whose return type depends on the registered router's data, which typed as a component made
// \`typeof router\` circular.
function NoteList() {
  const notes = use(useRoute("/notes").data);
  return notes.map((note) => <p key={note.id}>{note.title}</p>);
}
const Count = () => use(useRoute("/notes").data).length;

export const router = createRouter({
  routes: [
    route("/", {}, (route, group) => [
      route("/notes", {
        load: async () => [{ id: "a", title: "A" }],
        action: async () => ({ saved: true }),
        component: NoteList,
        outlets: { count: Count },
      }),
      route("/archive", { ...lazyRoute(() => import("./archive")) }),
      group("auth", {}, (route) => [route("/settings")]),
    ]),
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
    state: { readonly modal: boolean };
  }
}

export const Notes = () => {
  const { action } = useRoute("/notes");
  expectTypeOf(action).toEqualTypeOf<{ saved: boolean } | undefined>();
  const navigate = useNavigate();
  void navigate("/settings", { state: { modal: true } });
  // @ts-expect-error -- Not the registered state.
  void navigate("/settings", { state: { modal: "yes" } });
  const location = router.getState().location as RouterLocation;
  expectTypeOf(location.state).toEqualTypeOf<{ readonly modal: boolean } | undefined>();
  return (
    <>
      <Link to="/settings" state={{ modal: false }} />
      {/* @ts-expect-error -- A group is not a link target. */}
      <Link to="(auth)" />
    </>
  );
};

// A listener may return any value, such as what \`Set.add\` returns.
const states = new Set<unknown>();
router.subscribe((state) => states.add(state));
`;

// A misspelled pattern with options, in a call that also takes a URL, reported in its own file.
const typo = (): string => `import { router } from "./app";

void router.navigate("/notse/:id", { params: { id: "a" } });
router.preload("/notse");
`;

// An app with a param route: options stay required wherever the target may need params, including a target typed
// as every route, such as a menu item's.
const paramTargets = (
  router: string,
  react: string,
): string => `import { createRouter, redirect, route, type RouteTarget } from ${JSON.stringify(router)};
import { Link, useLinkProps, useNavigate } from ${JSON.stringify(react)};

export const router = createRouter({ routes: [route("/", {}, (route) => [route("/notes"), route("/notes/:id")])] });

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

// @ts-expect-error -- \`id\` is required.
router.href("/notes/:id");
router.href("/notes");
declare const to: "/notes" | "/notes/:id";
// @ts-expect-error -- \`id\` may be required.
router.href(to, {});
router.href(to, { params: { id: "1" } });

declare const item: RouteTarget;
// @ts-expect-error -- \`id\` may be required.
router.href(item);
// @ts-expect-error -- \`id\` may be required.
void router.navigate(item);
// @ts-expect-error -- \`id\` may be required.
router.preload(item);
// @ts-expect-error -- \`id\` may be required.
void redirect(item);

export const Item = () => {
  // @ts-expect-error -- \`id\` may be required.
  void useNavigate()(item);
  // @ts-expect-error -- \`id\` may be required.
  void useLinkProps(item);
  // @ts-expect-error -- \`id\` may be required.
  return <Link to={item} />;
};
`;

// Targets given wrong to each call that also takes a URL, one per line, whose errors must name the patterns or
// params, never only the URL form; and URLs given with the options a URL takes.
const targets = (
  router: string,
  react: string,
): string => `import { createRouter, redirect, route } from ${JSON.stringify(router)};
import { useNavigate } from ${JSON.stringify(react)};

export const router = createRouter({
  routes: [
    route("/", {}, (route) => [
      route("/notes"),
      route("/notes/:id", { search: (q) => ({ tab: q.get("tab") === "b" ? ("b" as const) : ("a" as const) }) }),
    ]),
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

const url = new URL("https://app.test/notes");
void router.navigate(url, { replace: true, state: undefined, background: true });
router.preload(url);
void redirect(url);
void redirect(new URL("https://client.test/callback"), { external: true });

export const Note = () => {
  const navigate = useNavigate();
  void navigate(url, { replace: true });
  void navigate("/notse");
  return null;
};

void router.navigate("/notse");
void router.navigate("/notes/:id");
void router.navigate("/notes/1");
void router.navigate("/notes/:id", { params: { id: "1" }, search: { tab: "c" } });
router.preload("/notse");
router.preload("/notes/:id");
void redirect("/logn");
void redirect("/notes/:id");
void redirect(url, { search: { tab: "a" } });
`;

// An app that registers a context, which `createRouter` then requires.
const withContext = (
  router: string,
): string => `import { createRouter, route, type CreateRouterOptions } from ${JSON.stringify(router)};

export const router = createRouter({ routes: [route("/")], context: { session: "a" } });

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
    context: { readonly session: string };
  }
}

const options: CreateRouterOptions = { routes: [route("/other")], context: { session: "b" } };
export const other = createRouter(options);

// @ts-expect-error -- The registered context is required.
const missing: CreateRouterOptions = { routes: [route("/other")] };
void missing;
// @ts-expect-error -- The registered context is required.
export const without = createRouter({ routes: [route("/other")] });
`;

// An app that reads the state's matches, from the router and from \`useRouterState\`.
const matches = (router: string, react: string): string => `import { expectTypeOf } from "vitest";
import { createRouter, route } from ${JSON.stringify(router)};
import { useRouterState } from ${JSON.stringify(react)};

export const router = createRouter({
  routes: [
    route("/", {}, (route, group) => [
      route("/notes"),
      route("/notes/:id", {
        search: (q) => ({ tab: q.get("tab") ?? "text" }),
        load: async () => ({ title: "A" }),
        action: async () => ({ saved: true }),
      }),
      group("auth", {}, (route) => [route("/settings")]),
    ]),
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

// Checking a match's pattern narrows its params and search values to that route's.
export const Title = () => {
  const state = useRouterState();
  for (const match of [...state.matches, ...(state.background?.matches ?? [])]) {
    if (match.pattern === "/notes/:id") {
      expectTypeOf(match.params).toEqualTypeOf<{ readonly id: string }>();
      expectTypeOf(match.search).toEqualTypeOf<{ readonly tab: string }>();
      expectTypeOf(match.data).toEqualTypeOf<Promise<{ title: string }>>();
      expectTypeOf(match.action).toEqualTypeOf<{ saved: boolean } | undefined>();
    }
  }
  return null;
};

expectTypeOf(router.getState().matches[0]!.pattern).toEqualTypeOf<"/" | "/notes" | "/notes/:id" | "(auth)" | "/settings">();
router.subscribe((state) => {
  const match = state.matches.find((candidate) => candidate.pattern === "/notes/:id");
  if (match?.pattern === "/notes/:id") {
    expectTypeOf(match.params.id).toEqualTypeOf<string>();
  }
});

// The server example of \`docs/server.md\`, rendering HTML strings.
declare const notePage: (page: { readonly title: string; readonly backHref: string }) => string;
export async function handle(request: Request): Promise<Response> {
  const result = await router.load(request.url, { request });
  const status = await result.settled;
  const leaf = result.state.matches.at(-1);
  if (leaf?.pattern !== "/notes/:id") {
    return new Response("Not found", { status: 404 });
  }
  const note = await leaf.data;
  const html = notePage({ title: note.title, backHref: router.href("/notes") });
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// A second router's server render is typed by its own routes, not the registered one's.
export const admin = createRouter({ routes: [route("/admin/:user")] });
export const rendered = admin.load("/admin/ada");
expectTypeOf((await rendered).state.matches[0]!.pattern).toEqualTypeOf<"/admin/:user">();
expectTypeOf((await router.load("/")).state.matches[0]!.pattern).toEqualTypeOf<
  "/" | "/notes" | "/notes/:id" | "(auth)" | "/settings"
>();
`;

// A lazily loaded route module whose component reads the registered router.
const archive = (react: string): string => `import { use } from "react";
import { useRoute } from ${JSON.stringify(react)};

export default function Archive() {
  return use(useRoute("/notes").data).map((note) => <p key={note.id}>{note.title}</p>);
}
`;

// Links typed as data, a wrapper that forwards to `Link`, and links made from an app's own anchor component.
const linkComponents = (router: string, react: string): string => `import type { ComponentProps } from "react";
import { createRouter, route } from ${JSON.stringify(router)};
import { createLink, Link, type LinkProps } from ${JSON.stringify(react)};

export const router = createRouter({
  routes: [
    route("/", {}, (route) => [
      route("/notes", { search: (q) => ({ page: Number(q.get("page") ?? "1") }) }, (route) => [
        route("/"),
        route("/:id", { search: (q) => ({ tab: q.get("tab") === "history" ? ("history" as const) : ("body" as const) }) }),
      ]),
    ]),
  ],
});

declare module ${JSON.stringify(router)} {
  interface Register {
    router: typeof router;
  }
}

// A list of links, each checked against the route its \`to\` names.
const sidebar: readonly LinkProps[] = [
  { to: "/notes", search: { page: 2 }, children: "Notes" },
  { to: "/notes/:id", params: { id: 1 }, search: { tab: "history" }, children: "History" },
];
// @ts-expect-error -- \`id\` is required.
const missing: LinkProps = { to: "/notes/:id" };
// @ts-expect-error -- Not a search value of this route.
const wrong: LinkProps = { to: "/notes/:id", params: { id: 1 }, search: { tab: "draft" } };
void [missing, wrong];

// A wrapper typed with every route's props forwards them, and its callers are checked per route.
function MenuLink({ icon, ...link }: LinkProps & { readonly icon?: string }) {
  return <li>{icon}<Link {...link} className="menu" /></li>;
}

// An app's own component that renders the anchor.
const Button = (props: ComponentProps<"a"> & { readonly variant: "primary" | "ghost" }) => <a {...props} />;
const ButtonLink = createLink(Button);
// A component whose props are a union, as an icon button's and a text button's: each variant keeps its own props.
type ToolProps = Pick<ComponentProps<"a">, "href" | "ref" | "onClick"> &
  ({ readonly variant: "icon"; readonly label: string } | { readonly variant: "text"; readonly children: string });
const Tool = (props: ToolProps) => <a {...props} />;
const ToolLink = createLink(Tool);
// Links kept as data go to a link \`createLink\` made as they go to \`Link\`.
const toolbar: readonly LinkProps[] = [{ to: "/notes/:id", params: { id: 2 }, children: "Open" }];
declare const anyPath: string;

export const Nav = () => (
  <>
    {sidebar.map((link) => <Link key={link.to} {...link} />)}
    <MenuLink to="/notes/:id" params={{ id: 1 }} search={(current) => ({ tab: current.tab })} icon="*" />
    {/* @ts-expect-error -- \`id\` is required. */}
    <MenuLink to="/notes/:id" />
    <ButtonLink to="/notes" search={(current) => ({ page: current.page + 1 })} variant="primary" />
    <ButtonLink to="/notes/:id" params={{ id: 1 }} variant="ghost" onClick={(event) => event.currentTarget.focus()} />
    {/* @ts-expect-error -- \`id\` is required. */}
    <ButtonLink to="/notes/:id" variant="ghost" />
    {/* @ts-expect-error -- The component's own \`variant\` is required. */}
    <ButtonLink to="/notes" />
    {/* @ts-expect-error -- The link sets \`href\`. */}
    <ButtonLink to="/notes" variant="ghost" href="/elsewhere" />
    {toolbar.map((link) => <ButtonLink key={link.to} {...link} variant="ghost" />)}
    {/* @ts-expect-error -- Not a route of this router. */}
    <Link to="/nowhere" />
    {/* @ts-expect-error -- Not a route of this router. */}
    <ButtonLink to="/nowhere" variant="ghost" />
    {/* @ts-expect-error -- Any string may name no route. */}
    <Link to={anyPath} />
    {/* @ts-expect-error -- Any string may name no route. */}
    <ButtonLink to={anyPath} variant="ghost" />
    <ToolLink to="/notes/:id" params={{ id: 1 }} variant="icon" label="Open" />
    <ToolLink to="/notes" variant="text">Notes</ToolLink>
    {/* @ts-expect-error -- An icon's \`label\` is required. */}
    <ToolLink to="/notes" variant="icon" />
    {/* @ts-expect-error -- \`children\` is a text button's, not an icon's. */}
    <ToolLink to="/notes" variant="icon" label="Notes">Notes</ToolLink>
    {/* @ts-expect-error -- \`label\` is an icon's, not a text button's. */}
    <ToolLink to="/notes" variant="text" label="Notes">Notes</ToolLink>
  </>
);

// @ts-expect-error -- A button's \`ref\` and \`onClick\` are not an anchor's.
createLink((props: ComponentProps<"button">) => <button {...props} />);
// @ts-expect-error -- A component that takes no \`href\`, \`onClick\`, or \`ref\` cannot render a link.
createLink((props: { readonly label: string }) => <span>{props.label}</span>);
`;

// Type-checks `files` in a program of their own, rooted at the first, and returns each file's errors.
const check = (files: Record<string, string>): Record<string, string[]> => {
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(directory, name), text);
  }
  const config = ts.getParsedCommandLineOfConfigFile(
    fileURLToPath(new URL("../tsconfig.src.json", import.meta.url)),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} },
  );
  const roots = Object.keys(files).map((name) => join(directory, name));
  const program = ts.createProgram(roots, {
    ...config?.options,
    composite: false,
    incremental: false,
    jsx: ts.JsxEmit.ReactJSX,
  });
  const errors: Record<string, string[]> = Object.fromEntries(Object.keys(files).map((name) => [name, []]));
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const name = diagnostic.file ? diagnostic.file.fileName.split("/").at(-1)! : "(global)";
    (errors[name] ??= []).push(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  }
  return errors;
};

const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");

describe("registered router", () => {
  it("types hooks, links, and state through Register", { timeout: 60_000 }, () => {
    const errors = check({
      "app.tsx": registered(source("./index"), source("./react")),
      "archive.tsx": archive(source("./react")),
      "typo.tsx": typo(),
    });
    const { "typo.tsx": typos, ...rest } = errors;
    expect(rest).toEqual({ "app.tsx": [], "archive.tsx": [] });
    expect(typos).toEqual([
      `Argument of type '"/notse/:id"' is not assignable to parameter of type '"/notes" | "/archive" | "/settings" | URL'.`,
      `Argument of type '"/notse"' is not assignable to parameter of type '"/notes" | "/archive" | "/settings" | URL'.`,
    ]);
  });

  it(
    "names the patterns and params in the error for a wrong target, and takes a URL with its options",
    {
      timeout: 60_000,
    },
    () => {
      const patterns = `'"/notes" | "/notes/:id" | URL'`;
      expect(check({ "targets.tsx": targets(source("./index"), source("./react")) })["targets.tsx"]).toEqual([
        `Argument of type '"/notse"' is not assignable to parameter of type ${patterns}.`,
        `Argument of type '"/notse"' is not assignable to parameter of type ${patterns}.`,
        "Expected 2 arguments, but got 1.",
        `Argument of type '"/notes/1"' is not assignable to parameter of type ${patterns}.`,
        `Type '"c"' is not assignable to type '"b" | "a" | undefined'.`,
        `Argument of type '"/notse"' is not assignable to parameter of type ${patterns}.`,
        "Expected 2 arguments, but got 1.",
        `Argument of type '"/logn"' is not assignable to parameter of type ${patterns}.`,
        "Expected 2 arguments, but got 1.",
        "Object literal may only specify known properties, and 'search' does not exist in type '{ readonly external?: boolean; }'.",
      ]);
    },
  );

  it("requires options for a target that may have params, even one typed as every route", { timeout: 60_000 }, () => {
    expect(check({ "params.tsx": paramTargets(source("./index"), source("./react")) })["params.tsx"]).toEqual([]);
  });

  it(
    "types links given as data, wrappers that forward to `Link`, and links made with `createLink`",
    { timeout: 60_000 },
    () => {
      expect(check({ "links.tsx": linkComponents(source("./index"), source("./react")) })["links.tsx"]).toEqual([]);
    },
  );

  it("narrows the state's matches by pattern", { timeout: 60_000 }, () => {
    expect(check({ "matches.tsx": matches(source("./index"), source("./react")) })["matches.tsx"]).toEqual([]);
  });

  it("types `CreateRouterOptions` as `createRouter` takes it, with the registered context", { timeout: 60_000 }, () => {
    // Only the app's own file: without `hadar/react`, the package's sources have an unused type param.
    expect(check({ "context.ts": withContext(source("./index")) })["context.ts"]).toEqual([]);
  });
});
