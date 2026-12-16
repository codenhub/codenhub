---
title: Server rendering
description: Render pages on a server, with React or as HTML strings, with the right status codes, redirects, and data handed to the browser.
order: 5
---

# Render on the server

A page rendered on the server shows its content before any script runs, answers search engines and link previews, and tells the browser with a status code that a page is missing or has moved. The router takes part in two ways: `router.load()` runs a request's guards, action, and loads on the server and says what status to answer with, and the router in the browser picks up what the server loaded instead of loading it again.

## Loading a request

Create a router for each request, and load the request's URL:

```ts
import { createRouter } from "hadar";

export async function handle(request: Request): Promise<Response> {
  const router = createRouter({ routes, context: { api: apiFor(request) } });
  const result = await router.load(request.url, { request });
  if (result.redirect !== null) {
    return new Response(null, { status: result.status, headers: { Location: result.redirect } });
  }
  // Render result.state, then answer with result.status.
}
```

`router.load(url, { request })` matches the URL, asks its guards, runs its [`action`](forms.md) for a form submission, and starts its loads. It resolves once the guards and the action have answered, without waiting for the loads, to a `LoadResult`:

- `status`: 200, or 404 when no route matches (including after every guard that could take the URL threw `notFound()`), the leaf route has [`notFound: true`](routes.md#pages-that-do-not-exist), or a `load` threw `notFound()` right away; 302 for a guard's redirect (303 after a form submission); and 403, 405, 415, or 500 for a submission, as [Forms](forms.md#without-javascript) lists, 403 being for one [another site sent](forms.md#submissions-from-other-sites), answered before any guard runs, or where a guard's `notFound()` falls through to a route whose action does not accept it. A `load` that throws right away also gives 500, and so does a `search` function that throws, or 404 for one that throws `notFound()`.
- `redirect`: the target of a redirect, including the `basePath`, or `null`. Send it as the `Location` header. It is a path with its query and fragment, such as `/account/sessions?tab=all`, also for `redirect(new URL(...))` on the app's origin, so a server behind a proxy never sends the address it listens on. Only a [`redirect(url, { external: true })`](routes.md#guards-and-redirects) to another site gives an absolute URL.
- `state`: what to render, the same object as `router.getState()`: the location and the route chain, each match with its `params`, `search`, `data`, and `action`.
- `settled`: a promise of the status once every load has settled, [described below](#status-codes-and-settled).

A guard that throws something other than `redirect()` or `notFound()` makes `router.load` reject with what it threw. The request's own `signal` aborts the guards, the action, and the loads when the client disconnects. When that happens before `router.load` resolves, it rejects with an `AbortError` `DOMException`, whatever a guard or the action running then throws, though one that ignores its `signal` delays the rejection until it returns. No one is left to answer, so a handler that logs its errors can tell this one apart by its `name` or by `request.signal.aborted`, and ignore it, instead of logging every closed tab as a server error.

The request's URL must be the one the browser used, with its public origin: a submission without a `Sec-Fetch-Site` header is judged by its `Origin` header, and refused as coming from another site when that differs from the URL's origin. Behind a proxy, where the server sees its own address, rebuild the URL from the forwarded host and protocol, and create the `Request` with it, or submissions from browsers that do not send `Sec-Fetch-Site` get 403; browsers that send it are judged by it alone and pass.

### One router per request

A router holds the state of the page it rendered, so it serves one request: create it inside the handler, as above, and give it the request's own `context`, such as an API client acting for the request's user. A router shared between requests would mix one user's page into another's. For the same reason, `router.load` throws `router.running` on a router that `start()` is handling.

### Limiting the request body

For a form submission to a page with an [`action`](forms.md), `router.load` reads the whole body into memory, however large, so a single large POST can exhaust the server's memory. Cap the body before passing the request: read at most one byte past the limit, answer 413 when it is over, and otherwise pass a new request holding the bytes read.

```ts
const BODY_LIMIT = 1024 * 1024; // 1 MiB

async function capped(request: Request, limit: number): Promise<Request | null> {
  if (request.body === null) {
    return request;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: new Blob(chunks),
    signal: request.signal,
  });
}

export async function handle(request: Request): Promise<Response> {
  const limited = await capped(request, BODY_LIMIT);
  if (!limited) {
    return new Response("Payload too large", { status: 413 });
  }
  const router = createRouter({ routes, context: { api: apiFor(request) } });
  const result = await router.load(limited.url, { request: limited });
  // …
}
```

Keep the request's `signal`, as above, so a client that disconnects still aborts the guards and loads. A server or framework that already limits the body, such as with a proxy's maximum body size, needs none of this.

`router.load` consumes the body of a submission. A server that also needs the body for its own checks reads a copy taken first, with `request.clone()`, and passes the original to `router.load`.

### Headers and cookies from an action

`result.status` and `result.redirect` are all the router says about the response. For an action that sets a cookie, such as a sign-in, or answers with a status of its own, such as 422 for a form with errors, give the request's `context` an object for the response, and apply it in the handler:

```ts
export async function handle(request: Request): Promise<Response> {
  const response: { status?: number; headers: Headers } = { headers: new Headers() };
  const router = createRouter({ routes, context: { api: apiFor(request), response } });
  const result = await router.load(request.url, { request });
  if (result.redirect !== null) {
    response.headers.set("Location", result.redirect);
    return new Response(null, { status: result.status, headers: response.headers });
  }
  const html = await render(result.state);
  // The action's status replaces a 200, never a 404 or a 500.
  const status = result.status === 200 ? (response.status ?? 200) : result.status;
  return new Response(html, { status, headers: response.headers });
}
```

```ts
route("/sign-in", {
  action: async ({ formData, context }) => {
    const session = await context.api.signIn(String(formData.get("email")), String(formData.get("password")));
    if (!session) {
      if (context.response) context.response.status = 422;
      return { error: "Wrong email or password" };
    }
    context.response?.headers.append("Set-Cookie", `session=${session.id}; Path=/; HttpOnly; Secure; SameSite=Lax`);
    throw redirect("/");
  },
});
```

`router.load` answers 403 to this form when another site posts it, before the action runs, so a page elsewhere cannot sign the user into an account of its choosing; see [Submissions from other sites](forms.md#submissions-from-other-sites).

Declare `response` as optional in `Register`'s `context`, as `response?: { status?: number; headers: Headers }`: the router in the browser gets a context without one, and when the action runs there, after the app has loaded, the cookie has to come from the server's API, such as `context.api.signIn`'s own response. Each request creates its own router and its own `response`, so one user's cookie never reaches another's response.

### Safe to import on a server

Every entry of the package imports on a server without touching browser globals, so the route tree, with its React components, can be shared between server and browser. Without a document, a router has no history: `navigate()`, `reload()`, and `invalidate()` reject with `router.no_navigation`, and `start()` does nothing. `href()`, `match()`, `preload()`, and `load()` work as in the browser.

## Rendering with React

`RouterProvider` renders a router that `router.load` loaded, and streams the data its loads return to the browser as they arrive. On the server:

```tsx
import { renderToReadableStream } from "react-dom/server";

const nonce = crypto.randomUUID();
const stream = await renderToReadableStream(
  <html lang="en">
    <head>
      <meta charSet="utf-8" />
      <title>Notes</title>
    </head>
    <body>
      <div id="root">
        <RouterProvider router={router} nonce={nonce} />
      </div>
    </body>
  </html>,
  { nonce, bootstrapModules: ["/client.js"] },
);
return new Response(stream, {
  status: result.status,
  headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `script-src 'nonce-${nonce}'` },
});
```

And in the browser, in `client.js`:

```tsx
import { hydrateRoot } from "react-dom/client";

const router = createRouter({ routes });
hydrateRoot(document.querySelector("#root")!, <RouterProvider router={router} />);
```

Keep `RouterProvider` inside an element, such as the `#root` div above. React sends nothing while a pending `Suspense` boundary sits at the very top of the stream, outside every element, so a provider rendered at the root of the stream waits for every load before sending a byte.

The page renders as it would in the browser: a route's `pendingComponent` shows where its data is still loading, and React streams the content in when the `load` resolves. A `load`, an `action`, or a `search` function that fails shows its error component, the route's own `errorComponent`, a parent route's, or the provider's, in the HTML the server sends. On a first load, in the server's HTML and once the page hydrates, a failed `load` that an error component covers shows that error component whether or not the page reads its data. On a later navigation in the browser, it shows only when the page reads the data, with `use()`, so a page whose `load` may fail should read it. To know which to send, the server waits for each `load` an error component covers before rendering its route, even one whose component never reads its data: an `errorComponent` covers its own route and the routes below it until the next one with an `errorComponent` or a `pendingComponent`, and the provider's covers the routes above the first one with either. A `load` no error component covers is not waited for. A route with a `pendingComponent` but no `errorComponent` has already sent its placeholder by then, so a `load` that fails below it is shown by the parent's or the provider's error component only once the page is hydrated. The provider writes small inline scripts carrying the router's state and each `load` result, before the route tree; `nonce` puts the page's Content Security Policy nonce on them, the same one React's `nonce` option takes. The browser does not need it.

In the browser, the router adopts the server's state the first time it starts: neither the guards nor the loads run again for the first page, and a `load` still streaming resolves when its script arrives. Create one router per document, as above; a second router would not see what the first one adopted. If the browser's URL differs from the one rendered, such as after a redirect the server did not follow, the router loads the page as it would without a server.

## Status codes and `settled`

The status a response sends must be known before its first byte, and a streamed page starts before its loads finish. A `load` that throws `notFound()` after a `fetch`, as most do, is too late for `status`: the page shows the route's error component, but the response said 200, and a search engine believes the status, so it indexes the error page as content.

`result.settled` resolves to the status once every load has settled: 404 when one threw `notFound()`, 500 when another failed, or `status` otherwise. When the client disconnects first, or a newer `router.load` replaces the render, it resolves at once to the status known then, without waiting for loads nobody will read. To send an accurate status, wait for it before answering, at the cost of streaming:

```ts
const status = await result.settled;
```

React's `renderToReadableStream` resolves once the shell is ready; awaiting `settled` too means the response waits for the slowest load. A page whose search ranking or caching depends on a 404 for a deleted record should wait; a page behind a login usually should not, and can stream.

## What reaches the browser

The browser's router starts with what each `load` returned on the server, so it does not load the first page twice. How a result travels depends on its kind:

- **A promise** is sent when it settles, as its own script, even if it had already settled when the page was rendered, and stays a promise in the browser, so `use()` reads it the same on both sides.
- **A plain value**, returned without a promise, is sent with the page's state. `undefined` is sent as is.
- **A value that cannot be written as text**, such as a function, a `bigint`, or an object that refers to itself, is not sent: the browser runs that `load` again for the first page, along with the loads that read it as `parent`.

Results are written as JSON by default, which turns a `Date` into a string and a `Map` into `{}`; JSON has never heard of either. Give `createRouter` a `serialize` option, with the same functions on the server and in the browser, to send richer values, such as with devalue:

```ts
import { parse, stringify } from "devalue";

const router = createRouter({ routes, serialize: { stringify, parse } });
```

The default writer refuses a value with a promise inside it, which JSON would turn into `{}`, and the browser loads it again; a custom one is trusted with whatever it accepts.

A `load` that fails on the server reaches the browser without its message, since a message can hold what the server knows and the user may not: the route's `errorComponent` receives an `Error` that says only that the page failed to load, on the server too, so the HTML never holds the message either. A `notFound()` arrives as a `NotFound`, which `isNotFound` recognizes, and a `RouterError` keeps its code.

Everything a `load` returns is written into the page, where anyone who can see the page can read it. Return what the page shows, never a token or a record with fields the user may not see.

## Pages rendered as HTML strings

A server that renders HTML strings, with templates and no React, uses the same routes and the same `router.load`. The templates build links with `router.href`, so a typo in a pattern is still a type error, and read params and data from the result's matches. Checking a match's `pattern` types its `params`, `data`, and `action` as that route's:

```ts
const result = await router.load(request.url, { request });
const status = await result.settled;
const leaf = result.state.matches.at(-1);
if (leaf?.pattern !== "/notes/:id") {
  return new Response("Not found", { status: 404 });
}
// `data` is what the route's `load` returned: await it, as a `load` that fetches returns a promise.
const note = await leaf.data;
const html = notePage({ title: note.title, backHref: router.href("/notes") });
return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
```

`router.match(path)` matches a path without loading anything, such as to build a breadcrumb from another URL.

The router does not route by HTTP method: it treats every request other than GET and HEAD as a form submission to the matched route's [`action`](forms.md). Keep your server's own request routing for API endpoints, webhooks, and other methods, and hand the router only the requests for pages. A server that already routes its pages itself can still use the router for typed URLs alone: `router.href` to build links and `router.match` to read a path's params, without calling `router.load`.

In the browser, `enhanceLinks(router)` gives the page's plain `<a href>` elements what React's `<Link>` adds: `aria-current` and `data-active` on the links to the current page and its section, and preloading when the user points at one. It does not start the router, so each click still loads the next page from the server:

```ts
import { createRouter, enhanceLinks } from "hadar";

const router = createRouter({ routes });
enhanceLinks(router);
```

A link's `data-preload` attribute chooses when it preloads: `intent` (the default), `viewport`, or `false`. A value it does not know means no preloading. Its `data-match-search` attribute chooses whether the query decides that it is current: `true` or `false`, and by default only when the href has a query, as [Without React](navigation.md#without-react) describes.

### When the browser renders too

To render pages in the browser after the first one, start the router there and render on each change, as [Without React](navigation.md#without-react) shows. The browser's router then reads the server's results instead of loading them again, once the page carries them. `hadar/server` writes the scripts that do it, which React's provider writes itself:

- `hydrationScript(router, { nonce })` is the `<script>` element carrying the state `router.load` rendered. Put it in the page before the app's own scripts.
- `loadScripts(router, { nonce })` yields one `<script>` element for each `load` that returned a promise, as it settles. Write every one of them, after the page's content, whenever the browser's router may read that data: the browser waits for each promise's script, and a missing one leaves it waiting. It keeps waiting for a `load` that never settles, so give slow loads their own timeout. It ends at once when the request's `signal` aborts, as when the client disconnects, or when a newer `router.load` on the same router replaces the render.

```ts
const encoder = new TextEncoder();
const body = new ReadableStream({
  async start(controller) {
    controller.enqueue(encoder.encode(head + hydrationScript(router, { nonce }) + content));
    for await (const script of loadScripts(router, { nonce })) {
      controller.enqueue(encoder.encode(script));
    }
    controller.enqueue(encoder.encode(tail));
    controller.close();
  },
});
```

Both throw `router.no_navigation` when `router.load` has not rendered a page, which includes a `load` that answered with a redirect: send the redirect instead.

## After signing in or out

Guards and loads that read the session ran on the server for the user who made the request. When the user signs in or out in the browser, call `router.invalidate()`, which asks every guard again and loads the page's data again for the new session.

Next, [Devtools](devtools.md) shows what the router is doing while you build all this.
