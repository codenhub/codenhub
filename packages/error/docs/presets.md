---
title: Presets
description: Every failure the browser, Node.js, HTTP, and Supabase presets recognize, with its translation key, and what each preset leaves out.
order: 4
---

# Presets

A preset is a ready-made, read-only registry for failures that come from a platform or a service rather than from your own code. Somebody already read the browser, Node.js, HTTP, and Supabase error lists so you do not have to; this page is what they found.

There are four presets. Each is a separate import, so an application only loads the ones it uses, and importing one changes nothing until you merge it:

```ts
import { getErrorRegistry } from "@codenhub/error";
import { browserErrorRegistry } from "@codenhub/error/registries/browser";

getErrorRegistry().merge(browserErrorRegistry);
```

Each preset also exports its raw mappings, frozen, for when you want to build something of your own from part of a preset. The code and name mappings are plain objects keyed by identifier; the pattern mappings are lists of `[pattern, feedback]` pairs:

| Import path                           | Registry                | Raw mappings                                            |
| ------------------------------------- | ----------------------- | ------------------------------------------------------- |
| `@codenhub/error/registries/browser`  | `browserErrorRegistry`  | `browserErrorNames`, `browserErrorPatterns`             |
| `@codenhub/error/registries/node`     | `nodeErrorRegistry`     | `nodeErrorCodes`, `nodeErrorNames`, `nodeErrorPatterns` |
| `@codenhub/error/registries/http`     | `httpErrorRegistry`     | `httpErrorCodes`                                        |
| `@codenhub/error/registries/supabase` | `supabaseErrorRegistry` | `supabaseErrorCodes`, `supabaseErrorNames`              |
| `@codenhub/error/registries`          | All four                | All eight                                               |

## How the messages are written

Every preset message says what happened and what the reader can do next, in plain words, and claims only what the matched identifier proves. None of them assumes your application has a password reset page, a support chat, or any other feature. Where the reader can do nothing else, a message says to contact support without naming how, because the preset has no idea whether your support is a chat widget or one very patient person.

Failures only a developer can fix, such as a missing table or column, share one message that says the problem is not the reader's doing and names no internals:

> Something went wrong on our side, and it isn't caused by anything you did. Contact support if it keeps happening.

The details stay on `originalError` for your logs.

When your application can say something more useful, register your own mapping for the same identifier after merging the preset. The later one wins, as [Getting started](getting-started.md#2-create-one-module-that-configures-errors) does for `23505`.

Every mapping has a `messageKey`. The keys are stable: each key keeps its meaning across releases, even when its English wording changes, so a translation catalog can rely on them. Several identifiers share one key when they mean the same thing to the reader: Supabase has four different codes for "your session ended", and the reader only needs to hear it once. ErrorKit does not ship translations; see [Recipes](recipes.md#translate-messages).

The tables below list every mapping, so you can also build a catalog straight from this page.

## Browser

For code that runs in a browser. It recognizes the `DOMException` names the Web APIs raise, a failed `fetch`, and a code-split chunk that fails to load.

| Name                 | `messageKey`                         | Retryable |
| -------------------- | ------------------------------------ | --------- |
| `AbortError`         | `error.browser.abort`                | No        |
| `QuotaExceededError` | `error.browser.storageQuotaExceeded` | No        |
| `NotAllowedError`    | `error.browser.permissionDenied`     | No        |
| `NotFoundError`      | `error.browser.notFound`             | No        |
| `SecurityError`      | `error.browser.security`             | No        |
| `TimeoutError`       | `error.browser.timeout`              | No        |
| `NotSupportedError`  | `error.browser.notSupported`         | No        |
| `InvalidStateError`  | `error.browser.invalidState`         | No        |
| `NetworkError`       | `error.browser.network`              | No        |
| `NotReadableError`   | `error.browser.notReadable`          | No        |
| `EncodingError`      | `error.browser.encoding`             | No        |
| `ChunkLoadError`     | `error.browser.moduleLoadFailed`     | No        |

Its `fetch` patterns match whole messages only, and its `import()` pattern matches the start of the message, so text that merely contains the same words is not classified:

| Message                                                                                                                                                                                  | `messageKey`                     | Retryable |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------- |
| A failed `fetch`: `Failed to fetch` (Chromium), `NetworkError when attempting to fetch resource.` (Firefox), `Load failed` (Safari)                                                      | `error.browser.requestFailed`    | No        |
| A failed `import()`: `Failed to fetch dynamically imported module: …` (Chromium), `error loading dynamically imported module: …` (Firefox), `Importing a module script failed.` (Safari) | `error.browser.moduleLoadFailed` | No        |

Notes:

- **Nothing is retryable.** A failed `fetch` looks the same whether the connection never opened or the response was lost after the server acted on the request, as a CORS block or a dropped connection does. A `TimeoutError` from `AbortSignal.timeout()` can fire after the server received the request. The messages ask the reader to check whether the action went through before trying again.
- **A failed chunk is usually a tab left open across a deploy**: the page asks for a file the new deploy removed. The message tells the reader to reload. Somebody always has that tab open from last Thursday. `ChunkLoadError` is what webpack throws; Vite and other bundlers that use native `import()` produce the browser's message.
- **The names match only a `DOMException`**, the class the browser raises, so your own `class NotFoundError` or a library's `TimeoutError` stays `"unknown"`. `ChunkLoadError` is the exception: webpack throws its own class with that name. See [Caveats](caveats.md#preset-names-match-only-the-platforms-own-errors).
- **`AbortError` is often deliberate.** It also fires when your own code cancels a request, such as an effect cleanup or a newer search replacing an older one. See [Caveats](caveats.md#cancelled-requests-are-errors-too).

## Node.js

For server code. It recognizes network failures from sockets, DNS lookups, and the built-in `fetch`, which puts the real failure on the `cause` of its `TypeError: fetch failed`, and the errors an `AbortSignal` raises.

| Code                      | `messageKey`                             | Retryable |
| ------------------------- | ---------------------------------------- | --------- |
| `ECONNREFUSED`            | `error.node.network.connectionRefused`   | Yes       |
| `ENOTFOUND`               | `error.node.network.addressNotFound`     | Yes       |
| `UND_ERR_CONNECT_TIMEOUT` | `error.node.network.connectionTimeout`   | Yes       |
| `EAI_AGAIN`               | `error.node.network.addressLookupFailed` | Yes       |
| `EHOSTUNREACH`            | `error.node.network.unreachable`         | Yes       |
| `ENETUNREACH`             | `error.node.network.unreachable`         | Yes       |
| `ECONNRESET`              | `error.node.network.connectionReset`     | No        |
| `UND_ERR_SOCKET`          | `error.node.network.connectionClosed`    | No        |
| `EPIPE`                   | `error.node.network.connectionClosed`    | No        |
| `ETIMEDOUT`               | `error.node.network.responseTimeout`     | No        |
| `UND_ERR_HEADERS_TIMEOUT` | `error.node.network.responseTimeout`     | No        |
| `UND_ERR_BODY_TIMEOUT`    | `error.node.network.responseTimeout`     | No        |

| Name           | `messageKey`                         | Retryable |
| -------------- | ------------------------------------ | --------- |
| `TimeoutError` | `error.node.network.responseTimeout` | No        |
| `AbortError`   | `error.node.abort`                   | No        |

| Message                             | `messageKey`                       | Retryable |
| ----------------------------------- | ---------------------------------- | --------- |
| `fetch failed`, with no known cause | `error.node.network.requestFailed` | No        |

Notes:

- **The messages speak about "a service this depends on".** On a server, the failing call is your server calling something else, so the person reading the message is not the one whose connection failed, and the messages do not ask them to check it.
- **Only failures before a connection is made are retryable**: refused, an address that did not resolve, an unreachable host, a connection timeout. A reset, a closed socket, or a response timeout can follow a request the other side already acted on. `ETIMEDOUT` is not retryable either, because Node.js raises it both for a connection attempt and for a socket that already carried the request.
- **Not covered:** filesystem codes such as `ENOENT`, because the right message depends on what the application was doing, and TLS certificate codes, which only an operator can fix.
- **`TimeoutError` and `AbortError` are also browser preset names.** They are the `DOMException` names an `AbortSignal` raises, as in `fetch(url, { signal: AbortSignal.timeout(5000) })`. Server code should use this preset for them: the browser preset's `TimeoutError` message tells the reader to check their internet connection. When you merge both, the one merged last wins.
- **`TimeoutError` matches only a `DOMException`**, so a library's own `TimeoutError`, which can fire before a request is sent, stays `"unknown"`. `AbortError` matches any error with that name, because the `AbortError` Node.js raises from `timers/promises`, streams, and `fs` is a plain `Error`.
- The codes were observed on Node.js 24 and 26. Other server runtimes, such as Deno or Bun, may report network failures differently.

## HTTP

For the status of a failed response. `fetch` resolves on a `404` or a `500`, because as far as `fetch` is concerned the request went fine, so a status is not something `createAppError` finds by itself. Pass the status as the `code`, and pass this preset as the `registry` for that call rather than merging it into the global one. Statuses are short numbers that only mean something for a response, and they could collide with another service's codes.

```ts
import { err } from "@codenhub/error";
import { httpErrorRegistry } from "@codenhub/error/registries/http";

if (!response.ok) {
  return err({ code: response.status }, { registry: httpErrorRegistry });
}
```

| Code  | `messageKey`                 | Retryable |
| ----- | ---------------------------- | --------- |
| `400` | `error.http.badRequest`      | No        |
| `401` | `error.http.unauthorized`    | No        |
| `403` | `error.http.forbidden`       | No        |
| `404` | `error.http.notFound`        | No        |
| `409` | `error.http.conflict`        | No        |
| `413` | `error.http.payloadTooLarge` | No        |
| `422` | `error.http.unprocessable`   | No        |
| `429` | `error.http.rateLimited`     | No        |
| `500` | `error.http.serverError`     | No        |
| `502` | `error.http.badGateway`      | No        |
| `503` | `error.http.unavailable`     | No        |
| `504` | `error.http.gatewayTimeout`  | No        |

Notes:

- **Nothing is retryable.** A status is the server's answer, so the request reached it; even a `503` or `504` can follow a request the server, or a service behind it, already acted on. A `429` needs a wait the flag cannot express.
- **The messages are generic.** A `401` from a sign-in form means a wrong password, and a `404` from a search means no results. Where a status means something specific, register your own mapping for that call in a registry of its own.
- **`500` carries the shared developer-fault message**, and should reach your error tracker; see [Recipes](recipes.md#report-to-an-error-tracker).
- **Not covered:** `1xx`, `2xx`, and `3xx` statuses, which are not failures, and the rarer `4xx` and `5xx` statuses. They resolve to `"unknown"`.
- **When your server sends `error.toJSON()`**, rebuild that error with `appErrorFromJSON` instead; it says more than the status.

## Supabase

For code that calls Supabase. It recognizes the Auth error codes a person using your application can run into and do something about, a few PostgreSQL error codes, and the error names the Supabase client raises.

Supabase Auth codes:

| Code                                | `messageKey`                                         | Retryable |
| ----------------------------------- | ---------------------------------------------------- | --------- |
| `invalid_credentials`               | `error.supabase.auth.invalidCredentials`             | No        |
| `email_not_confirmed`               | `error.supabase.auth.emailNotConfirmed`              | No        |
| `phone_not_confirmed`               | `error.supabase.auth.phoneNotConfirmed`              | No        |
| `user_already_exists`               | `error.supabase.auth.userAlreadyExists`              | No        |
| `email_exists`                      | `error.supabase.auth.emailExists`                    | No        |
| `phone_exists`                      | `error.supabase.auth.phoneExists`                    | No        |
| `signup_disabled`                   | `error.supabase.auth.signupDisabled`                 | No        |
| `provider_disabled`                 | `error.supabase.auth.methodUnavailable`              | No        |
| `email_provider_disabled`           | `error.supabase.auth.methodUnavailable`              | No        |
| `phone_provider_disabled`           | `error.supabase.auth.methodUnavailable`              | No        |
| `otp_disabled`                      | `error.supabase.auth.methodUnavailable`              | No        |
| `provider_email_needs_verification` | `error.supabase.auth.providerEmailNeedsVerification` | No        |
| `otp_expired`                       | `error.supabase.auth.otpExpired`                     | No        |
| `invite_not_found`                  | `error.supabase.auth.inviteNotFound`                 | No        |
| `weak_password`                     | `error.supabase.auth.weakPassword`                   | No        |
| `same_password`                     | `error.supabase.auth.samePassword`                   | No        |
| `email_address_invalid`             | `error.supabase.auth.emailAddressInvalid`            | No        |
| `validation_failed`                 | `error.supabase.auth.validationFailed`               | No        |
| `captcha_failed`                    | `error.supabase.auth.captchaFailed`                  | No        |
| `user_banned`                       | `error.supabase.auth.userBanned`                     | No        |
| `user_not_found`                    | `error.supabase.auth.userNotFound`                   | No        |
| `session_expired`                   | `error.supabase.auth.sessionEnded`                   | No        |
| `session_not_found`                 | `error.supabase.auth.sessionEnded`                   | No        |
| `refresh_token_not_found`           | `error.supabase.auth.sessionEnded`                   | No        |
| `refresh_token_already_used`        | `error.supabase.auth.sessionEnded`                   | No        |
| `reauthentication_needed`           | `error.supabase.auth.reauthenticationNeeded`         | No        |
| `reauthentication_not_valid`        | `error.supabase.auth.reauthenticationNotValid`       | No        |
| `mfa_verification_failed`           | `error.supabase.auth.mfaVerificationFailed`          | No        |
| `mfa_challenge_expired`             | `error.supabase.auth.mfaChallengeExpired`            | No        |
| `insufficient_aal`                  | `error.supabase.auth.insufficientAal`                | No        |
| `flow_state_expired`                | `error.supabase.auth.signInInterrupted`              | No        |
| `flow_state_not_found`              | `error.supabase.auth.signInInterrupted`              | No        |
| `bad_oauth_callback`                | `error.supabase.auth.signInInterrupted`              | No        |
| `pkce_code_verifier_not_found`      | `error.supabase.auth.signInInterrupted`              | No        |
| `bad_oauth_state`                   | `error.supabase.auth.badOAuthState`                  | No        |
| `sms_send_failed`                   | `error.supabase.auth.smsSendFailed`                  | No        |
| `over_sms_send_rate_limit`          | `error.supabase.auth.overSmsSendRateLimit`           | No        |
| `over_email_send_rate_limit`        | `error.supabase.auth.overEmailSendRateLimit`         | No        |
| `over_request_rate_limit`           | `error.supabase.auth.overRequestRateLimit`           | No        |
| `request_timeout`                   | `error.supabase.auth.requestTimeout`                 | No        |
| `unexpected_failure`                | `error.supabase.auth.unexpectedFailure`              | No        |

PostgreSQL codes, as returned by Supabase's database API:

| Code    | Meaning                          | `messageKey`                                  | Retryable |
| ------- | -------------------------------- | --------------------------------------------- | --------- |
| `23502` | A required value is missing      | `error.supabase.database.notNullViolation`    | No        |
| `23503` | Linked data is missing or in use | `error.supabase.database.foreignKeyViolation` | No        |
| `23505` | A unique value is taken          | `error.supabase.database.uniqueViolation`     | No        |
| `42P01` | A table does not exist           | `error.supabase.database.undefinedTable`      | No        |
| `42703` | A column does not exist          | `error.supabase.database.undefinedColumn`     | No        |
| `57014` | A query took too long            | `error.supabase.database.timeout`             | No        |

Error names raised by the Supabase client:

| Name                      | `messageKey`                       | Retryable |
| ------------------------- | ---------------------------------- | --------- |
| `AuthSessionMissingError` | `error.supabase.auth.sessionEnded` | No        |
| `FunctionsHttpError`      | `error.supabase.functions.http`    | No        |
| `FunctionsRelayError`     | `error.supabase.functions.relay`   | No        |
| `FunctionsFetchError`     | `error.supabase.functions.fetch`   | No        |

Notes:

- **Nothing is retryable.** Rate-limit errors need a wait the flag cannot express, so retrying on them at once only counts against the limit again; their messages tell the reader how long to wait. Edge Function errors arrive after the function may have run.
- **`AuthSessionMissingError` has no code.** It is what most Auth calls return when nobody is signed in, and it is classified as an ended session. `pkce_code_verifier_not_found` is raised by the client itself, when a sign-in link is opened in a different browser from the one that asked for it.
- **Not covered:** Auth codes only a developer can resolve, such as `bad_jwt` and the `hook_*` and `saml_*` families. They resolve to `"unknown"`, which is what you want reported.
- **`23505` is generic on purpose.** "A unique value is taken" cannot say which value. Register your own `23505` mapping where you know, as the project tracker does in [Getting started](getting-started.md#2-create-one-module-that-configures-errors), or classify a specific table's errors against its own registry.

## Next

Presets and your own mappings cover what a failure means. [Results](results.md) covers a different question: how a failure travels through your code, as a value in the return type instead of an exception someone has to remember to catch.
