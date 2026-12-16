---
title: Forms
description: Handle form submissions with route actions, show their progress and result, and keep forms working without JavaScript.
order: 4
---

# Handle forms with actions

A form that changes data needs three things after the user presses Save: send the data, show the result or the error, and refresh everything on screen that the change affected. A route's `action` does all three for a plain `<form method="post">`, so the form keeps working as HTML: in the browser, the router handles it in the page; on a [server](server.md), the same action handles the POST when JavaScript never loaded.

## Writing an action

The notes app saves a note's edits with an action on the note's route:

```tsx
import { redirect, route } from "hadar";

route("/notes/:id/edit", {
  component: EditNote,
  load: ({ params, context, signal }) => context.api.getNote(params.id, { signal }),
  action: async ({ params, formData, context }) => {
    const title = String(formData.get("title") ?? "").trim();
    if (title === "") {
      return { error: "Give the note a title." };
    }
    await context.api.saveNote(params.id, { title, body: String(formData.get("body") ?? "") });
    throw redirect("/notes/:id", { params: { id: params.id } });
  },
});
```

```tsx
import { use } from "react";
import { useRoute } from "hadar/react";

function EditNote() {
  const { data, action } = useRoute("/notes/:id/edit");
  const note = use(data);
  return (
    <form method="post">
      <input name="title" defaultValue={note.title} />
      <textarea name="body" defaultValue={note.body} />
      {action?.error && <p role="alert">{action.error}</p>}
      <button>Save</button>
    </form>
  );
}
```

The form has no `action` attribute, so it posts to the page's own URL, `/notes/42/edit`, whose route has the action. The router intercepts the submission, asks the page's guards again, and calls the action with the form's data as `formData`, along with the same `params`, `search`, `location`, and `context` a guard receives, and a `signal`. In the browser that signal never aborts: a save keeps going when the user navigates away or submits again, since the server may already have it, and the page on screen loads again once it finishes. On a server it aborts when the client disconnects. Any element works as long as it submits a form, so a `<button formAction="/notes/42/delete" formMethod="post">` inside the same form posts to another route's action.

What the action does next decides what the user sees:

- **It throws `redirect()`.** The router goes to the target, replacing the submission's history entry, so Back does not return to a form that was already sent. This is the usual ending for a save. A URL on another site needs `redirect(url, { external: true })`, as [Guards and redirects](routes.md#guards-and-redirects) warns.
- **It returns a value.** The page renders again with the value, awaited, as `useRoute(pattern).action`, typed from the action. Use it for what the user must fix, as with the empty title above. The next navigation clears it.
- **It throws.** Reading `action` throws the error, which reaches the route's [`errorComponent`](react.md#when-a-page-fails). Throw [`notFound()`](routes.md#pages-that-do-not-exist) for a record that is gone. On the server, the error component shows in the HTML it sends, with an error that says only that the page failed, and the response is 500.

After a redirect or a returned value, a change happened, so the router forgets every `load` result it kept, for this page, the pages in the history, and the links pointed at, and loads the page's data again. A redirect's target loads fresh data too. Nothing needs `router.invalidate()` after an action.

The page's deepest route with an `action` handles the submission, so a layout's action handles posts to every page below it that has none of its own. A form that posts to a URL whose routes have no action is not the router's: the browser sends it to the server as it would without a router. When the route with the action gives way after the router took the submission, such as to a guard that throws `notFound()`, and no route that wins has an action, the navigation fails with a `RouterError` whose code is `router.method_not_allowed`, where a server answers 405. A form with `method="get"`, such as a search box, is a navigation like a link: its fields become the query, and the route's [search values](routes.md#search-values) read them.

## While it sends

`useRouterState().pending` is the navigation in progress, and for a submission, its `formData` holds what the user sent. A form can disable its button, or show the new title before the server confirms it:

```tsx
import { useRouterState } from "hadar/react";

function SaveButton() {
  const { pending } = useRouterState();
  const isSaving = pending !== null && pending.formData !== null;
  return <button disabled={isSaving}>{isSaving ? "Saving…" : "Save"}</button>;
}
```

A submission to another page is held by a [blocker](navigation.md#unsaved-changes) like any navigation, and `proceed()` sends it again with the same data. A submission to the page on screen, same path and query, such as the editor's own Save, is not held, since the page stays mounted. A submission always asks the page's guards again, so a session that expired while the user typed redirects to the login page instead of running the action. When the submission was to the page on screen, blockers are asked about that redirect, so an editor holding unsaved changes can keep them.

## Without JavaScript

A page [rendered on a server](server.md) shows the form before any script runs, and a user on a slow connection, or with scripts blocked, can press Save before the app loads. Someone always does. The browser then posts the form to the server. Pass the request to `router.load`, and the same action handles it:

```ts
const router = createRouter({ routes, context: { api } });
const result = await router.load(request.url, { request });
```

`router.load` reads the whole form into memory, with no size limit, so the server must cap the request body before passing the request, answering 413 when it is too large, as [Limiting the request body](server.md#limiting-the-request-body) shows; it consumes the body, so a server that needs it too reads a `request.clone()` first. It reads the form from the request and answers with a status for the response:

| What happened                                             | `result.status`                   | `result.redirect` |
| --------------------------------------------------------- | --------------------------------- | ----------------- |
| The action threw `redirect()`                             | 303                               | the target's href |
| The action returned a value                               | 200, or 404 on a `notFound` route | `null`            |
| The action threw `notFound()`                             | 404                               | `null`            |
| The action threw anything else                            | 500                               | `null`            |
| No route of the page has an action                        | 405                               | `null`            |
| No route matches, or a `notFound` route without an action | 404                               | `null`            |
| The body is not form data, such as JSON                   | 415                               | `null`            |
| [Another site sent it](#submissions-from-other-sites)     | 403                               | `null`            |

For a 303, send the redirect and stop: the browser then loads the target with a GET, so reloading it does not post the form again. That is why a successful save should end in `redirect()`: a page rendered from a POST that returned a value is resubmitted when the user reloads it, after the browser asks. For a 200, render the page as usual: the action's value is on the page's matches, and `useRoute(pattern).action` reads it in the server render as in the browser. In the action, `request` holds the server's request, such as to read a cookie; in the browser it is `undefined`. To set a cookie or answer with a status of the action's own, such as 422 for a form with errors, the server passes an object for the response in each request's `context`, as [Headers and cookies from an action](server.md#headers-and-cookies-from-an-action) shows.

A request with any method other than GET or HEAD counts as a submission.

### Submissions from other sites

A page on another site can hold a form that posts to yours, and the user's browser sends it with their cookies. To stop such a form from acting as the user, such as signing them into the attacker's account, `router.load` answers 403 to a submission another site sent, before any guard, action, or load runs, as Go's `http.CrossOriginProtection` and SvelteKit do. The browser says where a submission came from: when the request has a `Sec-Fetch-Site` header, only `same-origin`, and `none`, which marks a request the user started, such as from a bookmark, pass; without it, an `Origin` header must equal the request URL's origin. A request with neither header, such as from curl or another server, is not a browser's, so no page made it, and it passes. Only the `Origin` comparison reads the request URL, so its origin must be the one the browser used: behind a proxy, where the server sees its own address, rebuild it from the forwarded host and protocol before creating the `Request`, or every submission from a browser that does not send `Sec-Fetch-Site` gets 403. A browser that sends it passes either way. A submission without `Sec-Fetch-Site` whose `Origin` is `null` gets 403 with or without a proxy, even from your own page: the Fetch standard has browsers send `null` for a form on a page served with `Referrer-Policy: no-referrer`.

A 403 renders nothing: `result.state` holds no location or matches, and `hydrationScript` throws, as after a redirect. Answer with a short error page.

A route whose action must take posts from another site, such as a sign-in provider's callback sent with OpenID Connect's `response_mode=form_post`, sets `acceptCrossSite: true`. It applies to the route whose `action` handles the submission, the deepest one with an action, and that action must check the submission itself, such as its `state` parameter against the one stored in the user's session:

```ts
route("/auth/callback", {
  acceptCrossSite: true,
  action: async ({ formData, context }) => {
    await context.api.finishSignIn(String(formData.get("code")), String(formData.get("state")));
    throw redirect("/");
  },
});
```

When a guard throws [`notFound()`](routes.md#pages-that-do-not-exist) and the URL falls through to another route, `acceptCrossSite` is read again from the route whose action would handle the submission there. Unless that route sets it too, a submission from another site gets the same 403 at that point, and no more guards, no action, and no load run. So a guard on `/teams/:team/sso` that throws `notFound()` for an unknown team cannot hand a post from another site to the action of `/teams/:team/:section`.

A form the router handles in the browser never reaches `router.load`, and is the page's own, so it needs no check.

Next, [Server rendering](server.md) renders those pages on the server.
