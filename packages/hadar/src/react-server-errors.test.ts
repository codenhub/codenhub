// A server render of a page whose action or search values failed: React runs no error boundary on the server, so the
// route's error component has to render in place of what would throw.
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Outlet, RouterProvider, useRoute, type RouteErrorProps, type RouterProviderProps } from "./react";
import { notFound } from "./route";
import { createRouter, route } from "./router";
import type { AnyRoute } from "./types";

const Failure = ({ error }: RouteErrorProps): ReactNode => `failed: ${(error as Error).message}`;
const Layout = (): ReactNode => createElement("main", null, "menu ", createElement(Outlet));

interface Place {
  readonly name: string;
  readonly own?: Record<string, unknown>;
  readonly layout?: Record<string, unknown>;
  readonly provider?: Partial<RouterProviderProps>;
  // Whether the layout stays on screen around the error.
  readonly keepsLayout: boolean;
}

const places: readonly Place[] = [
  { name: "the route's own error component", own: { errorComponent: Failure }, keepsLayout: true },
  {
    name: "the route's own error component, around its pending component",
    own: { errorComponent: Failure, pendingComponent: () => "loading" },
    keepsLayout: true,
  },
  { name: "the layout's error component", layout: { errorComponent: Failure }, keepsLayout: false },
  { name: "the provider's error component", provider: { errorComponent: Failure }, keepsLayout: false },
];

const SECRET = "database detail";

const render = async (
  place: Place,
  own: Record<string, unknown>,
  request?: Request,
): Promise<{ readonly html: string; readonly status: number }> => {
  const routes: readonly AnyRoute[] = [
    route("/", { component: Layout, ...place.layout }, (route) => [route("/notes", { ...own, ...place.own })]),
  ];
  const router = createRouter({ routes });
  const url = request?.url ?? "https://app.test/notes?page=2";
  const result = await router.load(url, request === undefined ? {} : { request });
  const html = renderToString(createElement(RouterProvider, { router, ...place.provider }));
  return { html, status: result.status };
};

const post = (): Request =>
  new Request("https://app.test/notes", {
    method: "POST",
    body: new URLSearchParams({ title: "x" }),
    headers: { origin: "https://app.test" },
  });

describe.each(places)("a server render with $name", (place) => {
  it("shows an action that threw in the error component, without its message", async () => {
    const { html, status } = await render(
      place,
      {
        component: () => String(useRoute("/notes" as never).action),
        action: () => {
          throw new Error(SECRET);
        },
      },
      post(),
    );
    expect(status).toBe(500);
    expect(html).toContain("failed: ");
    expect(html).not.toContain(SECRET);
    expect(html.includes("menu")).toBe(place.keepsLayout);
  });

  it("shows a search function that threw in the error component, without its message", async () => {
    const { html } = await render(place, {
      component: () => JSON.stringify(useRoute("/notes" as never).search),
      search: () => {
        throw new Error(SECRET);
      },
    });
    expect(html).toContain("failed: ");
    expect(html).not.toContain(SECRET);
    expect(html.includes("menu")).toBe(place.keepsLayout);
  });
});

it("shows a layout's search that threw at the boundary above the layout, not the child's", async () => {
  const router = createRouter({
    routes: [
      route(
        "/",
        {
          component: Layout,
          search: () => {
            throw notFound();
          },
        },
        (route) => [
          route("/notes", {
            component: () => JSON.stringify(useRoute("/notes" as never).search),
            errorComponent: ({ error }: RouteErrorProps) => `child: ${(error as Error).name}`,
          }),
        ],
      ),
    ],
  });
  await router.load("https://app.test/notes");
  const html = renderToString(createElement(RouterProvider, { router, errorComponent: () => "app failed" }));
  expect(html).toContain("app failed");
  expect(html).not.toContain("menu");
});

it("renders a page whose action succeeded and whose search parses", async () => {
  const { html } = await render(
    { name: "", own: { errorComponent: Failure }, keepsLayout: true },
    {
      component: () => {
        const match = useRoute("/notes" as never);
        return `${String(match.action)} ${JSON.stringify(match.search)}`;
      },
      search: () => ({ page: 1 }),
      action: () => "saved",
    },
    post(),
  );
  expect(html).toContain("<main>menu <!-- -->saved {&quot;page&quot;:1}</main>");
});
