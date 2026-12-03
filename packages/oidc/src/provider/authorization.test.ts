import { generateKeyPair, type KeyPair, sign } from "@codenhub/jwt";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { digestKey } from "../shared/encoding";
import { MAX_FRONT_CHANNEL_BODY_BYTES, MAX_PARAMETER_LENGTH, MAX_URL_LENGTH } from "../shared/limits";
import { computeCodeChallenge } from "../shared/pkce";
import type { OidcResult } from "../shared/types";
import { createMemoryStore, type MemoryStore } from "../testing/memory-store";
import { beginAuthorization, completeAuthorization } from "./authorization";
import { type ResolvedOptions, resolveOptions } from "./options";
import type { AuthorizationFailure, AuthorizationGrant, AuthorizationInteraction, ClientRecord } from "./types";

const ISSUER = "https://op.example";
const REDIRECT_URI = "https://app.example/cb";
const CLIENT_ID = "app";
const STATE = "state-value-42";
const NOW_MS = 1_800_000_000_000;
const NOW_SECONDS = 1_800_000_000;
const DEFAULT_INTERACTION_TTL = 1800;
const DEFAULT_CODE_TTL = 60;

const client: ClientRecord = {
  clientId: CLIENT_ID,
  redirectUris: [REDIRECT_URI],
  scopes: ["openid", "profile", "email", "offline_access"],
  auth: { method: "none" },
};

let keyPair: KeyPair;
let codeChallenge: string;
let clockMs: number;
let store: MemoryStore;
let options: ResolvedOptions;

beforeAll(async () => {
  keyPair = await generateKeyPair({ alg: "ES256", kid: "k1" });
  codeChallenge = await computeCodeChallenge("a".repeat(43));
});

beforeEach(() => {
  clockMs = NOW_MS;
  store = createMemoryStore({ clients: [client] });
  options = resolveOptions({
    issuer: ISSUER,
    signingKeys: [keyPair],
    store,
    claims: () => ({}),
    now: () => clockMs,
  });
});

/** The parameters of a valid request, before any override. */
function baseParameters(): Record<string, string | null> {
  return {
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: "openid profile",
    state: STATE,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  };
}

/** A form-encoded query of the valid request, with `overrides` applied; a `null` value removes the parameter. */
function query(overrides: Readonly<Record<string, string | null>> = {}): string {
  const merged = { ...baseParameters(), ...overrides };
  const entries = Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== null);
  return new URLSearchParams(entries).toString();
}

const getRequest = (search: string): Request => new Request(`${ISSUER}/authorize?${search}`);

const postRequest = (body: string, contentType = "application/x-www-form-urlencoded"): Request =>
  new Request(`${ISSUER}/authorize`, {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });

function failureOf(result: OidcResult<unknown, AuthorizationFailure>): AuthorizationFailure {
  if (result.ok) {
    throw new Error("expected the request to fail");
  }
  return result.error;
}

async function beginOk(search = query()): Promise<AuthorizationInteraction> {
  const result = await beginAuthorization(options, getRequest(search));
  if (!result.ok) {
    throw new Error("expected the request to be accepted");
  }
  return result.value;
}

function locationOf(response: Response | null): URL {
  if (response === null) {
    throw new Error("expected a redirect");
  }
  return new URL(response.headers.get("location") ?? "");
}

function expectErrorRedirect(response: Response | null, error: string): void {
  const location = locationOf(response);
  expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
  expect(location.searchParams.get("error")).toBe(error);
  expect(location.searchParams.get("state")).toBe(STATE);
  expect(location.searchParams.get("iss")).toBe(ISSUER);
  expect(location.href).toContain("iss=https%3A%2F%2Fop.example");
}

const GRANT: AuthorizationGrant = {
  subject: "user-1",
  authTime: NOW_SECONDS,
  scopes: ["openid", "profile"],
};

describe("beginAuthorization", () => {
  describe("accepted requests", () => {
    it("shouldAcceptGetRequest", async () => {
      const result = await beginAuthorization(options, getRequest(query()));
      expect(result.ok).toBe(true);
    });

    it("shouldReturnInteractionFieldsOfGetRequest", async () => {
      const interaction = await beginOk();
      expect(interaction).toMatchObject({
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        scopes: ["openid", "profile"],
        prompt: [],
        createdAt: NOW_SECONDS,
      });
      expect(interaction.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it("shouldAcceptPostFormRequest", async () => {
      const result = await beginAuthorization(options, postRequest(query()));
      expect(result.ok).toBe(true);
    });

    it("shouldAcceptFormContentTypeWithParametersAndUppercase", async () => {
      const result = await beginAuthorization(
        options,
        postRequest(query(), "Application/X-WWW-Form-Urlencoded; charset=UTF-8"),
      );
      expect(result.ok).toBe(true);
    });

    it("shouldReadOnlyTheBodyForPost", async () => {
      const request = new Request(`${ISSUER}/authorize?client_id=someone-else`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: query(),
      });
      const result = await beginAuthorization(options, request);
      expect(result.ok && result.value.clientId).toBe(CLIENT_ID);
    });

    it("throws TypeError for a POST whose body was already read", async () => {
      const request = postRequest(query(), "application/x-www-form-urlencoded");
      await request.text();
      await expect(beginAuthorization(options, request)).rejects.toThrow(TypeError);
    });

    it("refuses a form body whose charset is not utf-8 as it refuses any other content type", async () => {
      const latin1 = await beginAuthorization(
        options,
        postRequest(query(), "application/x-www-form-urlencoded; charset=iso-8859-1"),
      );
      const plain = await beginAuthorization(options, postRequest(query(), "text/plain"));
      expect(latin1.ok).toBe(false);
      expect(failureOf(latin1)).toEqual(failureOf(plain));
    });

    it("shouldSaveInteractionUnderDigestOfIdNotTheId", async () => {
      const saveSpy = vi.spyOn(store, "saveInteraction");
      const interaction = await beginOk();
      expect(saveSpy).toHaveBeenCalledTimes(1);
      const [key, record] = saveSpy.mock.calls[0] ?? [];
      expect(key).toBe(await digestKey(interaction.id));
      expect(key).not.toBe(interaction.id);
      expect(record).toMatchObject({
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        state: STATE,
        codeChallenge,
        createdAt: NOW_SECONDS,
        expiresAt: NOW_SECONDS + DEFAULT_INTERACTION_TTL,
      });
    });

    it("shouldOmitOptionalMembersThatAreAbsent", async () => {
      const saveSpy = vi.spyOn(store, "saveInteraction");
      const interaction = await beginOk();
      const [, record] = saveSpy.mock.calls[0] ?? [];
      expect(Object.keys(record ?? {})).not.toContain("nonce");
      expect(Object.keys(record ?? {})).not.toContain("maxAge");
      expect("maxAge" in interaction).toBe(false);
      expect("loginHint" in interaction).toBe(false);
    });

    it("shouldAcceptAScopeOnlyTheClientRecordAllows", async () => {
      // `data:ns:read` is in no `scopes` option: it lives only in the client's record.
      store.addClient({
        ...client,
        clientId: "db-app",
        scopes: [...client.scopes, "data:ns:read"],
      });

      const interaction = await beginOk(query({ client_id: "db-app", scope: "openid data:ns:read" }));

      expect(interaction.scopes).toEqual(["openid", "data:ns:read"]);
    });

    it("shouldStillRefuseAScopeTheClientRecordDoesNotAllow", async () => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ scope: "openid data:ns:read" }))));

      expectErrorRedirect(failure.redirect, "invalid_scope");
      expect(failure.issues[0]?.code).toBe("invalid_scope");
    });

    it("shouldRefuseAScopeThatIsNotAScopeTokenEvenWhenTheClientRecordListsIt", async () => {
      store.addClient({
        ...client,
        clientId: "odd-app",
        scopes: ["openid", 'say"hi', "café"],
      });

      const quote = failureOf(
        await beginAuthorization(options, getRequest(query({ client_id: "odd-app", scope: 'openid say"hi' }))),
      );
      const accent = failureOf(
        await beginAuthorization(options, getRequest(query({ client_id: "odd-app", scope: "openid café" }))),
      );

      expectErrorRedirect(quote.redirect, "invalid_scope");
      expectErrorRedirect(accent.redirect, "invalid_scope");
      expect([quote.issues[0]?.code, accent.issues[0]?.code]).toEqual(["invalid_scope", "invalid_scope"]);
    });

    it("shouldDeduplicateScopesKeepingFirstSeenOrder", async () => {
      const interaction = await beginOk(query({ scope: "profile openid profile" }));
      expect(interaction.scopes).toEqual(["profile", "openid"]);
    });

    it("shouldReturnPromptValuesWhenRequested", async () => {
      const interaction = await beginOk(query({ prompt: "login consent" }));
      expect(interaction.prompt).toEqual(["login", "consent"]);
    });

    it("shouldReturnMaxAgeInSeconds", async () => {
      const interaction = await beginOk(query({ max_age: "300" }));
      expect(interaction.maxAge).toBe(300);
    });

    it("shouldReturnLoginHintAndUiLocales", async () => {
      const interaction = await beginOk(query({ login_hint: "ana@example.test", ui_locales: "fr en" }));
      expect(interaction).toMatchObject({
        loginHint: "ana@example.test",
        uiLocales: ["fr", "en"],
      });
    });

    it("shouldDropEmptyUiLocaleEntries", async () => {
      const interaction = await beginOk(query({ ui_locales: "en  fr " }));
      expect(interaction.uiLocales).toEqual(["en", "fr"]);
    });

    it("shouldTreatUiLocalesWithNoEntriesAsAbsent", async () => {
      const interaction = await beginOk(query({ ui_locales: "  " }));
      expect(interaction.uiLocales).toBeUndefined();
    });

    it("shouldReturnAcrValuesClaimsLocalesAndDisplayWhenRequested", async () => {
      const interaction = await beginOk(
        query({
          acr_values: "urn:loa:2 urn:loa:1",
          claims_locales: "pt-BR en",
          display: "popup",
        }),
      );
      expect(interaction).toMatchObject({
        acrValues: ["urn:loa:2", "urn:loa:1"],
        claimsLocales: ["pt-BR", "en"],
        display: "popup",
      });
    });

    it("shouldSaveAcrValuesClaimsLocalesAndDisplayInTheInteractionRecord", async () => {
      const saveSpy = vi.spyOn(store, "saveInteraction");
      await beginOk(
        query({
          acr_values: "urn:loa:2",
          claims_locales: "en",
          display: "wap",
        }),
      );
      expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
        acrValues: ["urn:loa:2"],
        claimsLocales: ["en"],
        display: "wap",
      });
    });

    it("shouldKeepAcrValuesInTheOrderTheClientPreferred", async () => {
      const interaction = await beginOk(query({ acr_values: "c a b" }));
      expect(interaction.acrValues).toEqual(["c", "a", "b"]);
    });

    it.each(["acr_values", "claims_locales"] as const)("shouldDropEmptyEntriesOf%s", async (name) => {
      const interaction = await beginOk(query({ [name]: " a  b " }));
      expect(interaction[name === "acr_values" ? "acrValues" : "claimsLocales"]).toEqual(["a", "b"]);
    });

    it.each(["acr_values", "claims_locales"] as const)("shouldTreat%sWithNoEntriesAsAbsent", async (name) => {
      const interaction = await beginOk(query({ [name]: "  " }));
      expect("acrValues" in interaction).toBe(false);
      expect("claimsLocales" in interaction).toBe(false);
    });

    it.each(["page", "popup", "touch", "wap"] as const)("shouldReturnDisplay_%s", async (display) => {
      const interaction = await beginOk(query({ display }));
      expect(interaction.display).toBe(display);
    });

    it.each(["Page", "tablet", "", "page popup", " page"])("shouldIgnoreTheUnknownDisplayValue_%j", async (display) => {
      const saveSpy = vi.spyOn(store, "saveInteraction");
      const interaction = await beginOk(query({ display }));
      expect("display" in interaction).toBe(false);
      expect("display" in (saveSpy.mock.calls[0]?.[1] ?? {})).toBe(false);
    });

    it("shouldOmitAcrValuesClaimsLocalesAndDisplayWhenAbsent", async () => {
      const saveSpy = vi.spyOn(store, "saveInteraction");
      const interaction = await beginOk();
      const keys = [...Object.keys(interaction), ...Object.keys(saveSpy.mock.calls[0]?.[1] ?? {})];
      expect(keys).not.toContain("acrValues");
      expect(keys).not.toContain("claimsLocales");
      expect(keys).not.toContain("display");
    });

    it("shouldReturnAFrozenJsonSerializableInteractionWithTheNewHints", async () => {
      const interaction = await beginOk(query({ acr_values: "a b", claims_locales: "en", display: "touch" }));
      expect(Object.isFrozen(interaction)).toBe(true);
      expect(Object.isFrozen(interaction.acrValues)).toBe(true);
      expect(Object.isFrozen(interaction.claimsLocales)).toBe(true);
      expect(JSON.parse(JSON.stringify(interaction))).toEqual(interaction);
    });

    it("shouldRenderInvalidRequestForAcrValuesLongerThanTheParameterLimit", async () => {
      const failure = failureOf(
        await beginAuthorization(options, getRequest(query({ acr_values: "a".repeat(MAX_PARAMETER_LENGTH + 1) }))),
      );
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_request", params: { reason: "too_long" } }]);
    });

    it("shouldIgnoreUnknownParameters", async () => {
      const result = await beginAuthorization(
        options,
        getRequest(query({ claims: "{}", id_token_hint: "x", request_foo: "1" })),
      );
      expect(result.ok).toBe(true);
    });
  });

  describe("client and redirect URI failures render an error page", () => {
    it("shouldRenderUnknownClientWithoutRedirect", async () => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ client_id: "nobody" }))));
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "unknown_client" }]);
    });

    it("shouldRenderMissingClientIdWithPath", async () => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ client_id: null }))));
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_request", path: ["client_id"] }]);
    });

    it.each([
      ["a trailing slash", "https://app.example/cb/"],
      ["an uppercase host", "https://APP.example/cb"],
      ["an extra query parameter", "https://app.example/cb?x=1"],
      ["a fragment", "https://app.example/cb#frag"],
      ["a percent-encoded character", "https://app.example/c%62"],
      ["a different port", "https://app.example:8443/cb"],
      ["http instead of https", "http://app.example/cb"],
      ["a missing redirect_uri", ""],
    ])("shouldRenderInvalidRedirectUriFor%s", async (_name, redirectUri) => {
      const search = redirectUri === "" ? query({ redirect_uri: null }) : query({ redirect_uri: redirectUri });
      const failure = failureOf(await beginAuthorization(options, getRequest(search)));
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_redirect_uri" }]);
    });
  });

  describe("request-level failures render an error page", () => {
    it("shouldRenderInvalidRequestForDuplicateParameter", async () => {
      const failure = failureOf(await beginAuthorization(options, getRequest(`${query()}&scope=openid`)));
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_request", params: { reason: "duplicate" } }]);
    });

    it("shouldRenderInvalidRequestForTooManyParameters", async () => {
      const extra = Array.from({ length: 33 }, (_, index) => `x${index}=1`).join("&");
      const failure = failureOf(await beginAuthorization(options, getRequest(`${query()}&${extra}`)));
      expect(failure.issues).toEqual([{ code: "invalid_request", params: { reason: "too_many" } }]);
    });

    it("shouldRenderInvalidRequestForParameterLongerThanLimit", async () => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ nonce: "n".repeat(4097) }))));
      expect(failure.issues).toEqual([{ code: "invalid_request", params: { reason: "too_long" } }]);
    });

    it("shouldRenderInvalidRequestForOversizedUrl", async () => {
      const request = getRequest(`${query()}&pad=${"a".repeat(MAX_URL_LENGTH)}`);
      const failure = failureOf(await beginAuthorization(options, request));
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_request" }]);
    });

    it("shouldRenderInvalidRequestForUnsupportedMethod", async () => {
      const failure = failureOf(
        await beginAuthorization(options, new Request(`${ISSUER}/authorize?${query()}`, { method: "PUT" })),
      );
      expect(failure.redirect).toBeNull();
      expect(failure.issues).toEqual([{ code: "invalid_request" }]);
    });

    it("shouldRenderInvalidRequestForPostWithWrongContentType", async () => {
      const failure = failureOf(await beginAuthorization(options, postRequest(query(), "application/json")));
      expect(failure.issues).toEqual([{ code: "invalid_request" }]);
    });

    it("shouldRenderInvalidRequestForOversizedBody", async () => {
      const failure = failureOf(
        await beginAuthorization(options, postRequest(`${query()}&pad=${"a".repeat(MAX_FRONT_CHANNEL_BODY_BYTES)}`)),
      );
      expect(failure.issues).toEqual([{ code: "invalid_request" }]);
    });
  });

  describe("failures after the client is verified redirect with the error", () => {
    it.each([
      ["a missing PKCE challenge", { code_challenge: null }, "invalid_request", ["code_challenge"]],
      ["a malformed PKCE challenge", { code_challenge: "too-short" }, "invalid_request", ["code_challenge"]],
      ["plain PKCE", { code_challenge_method: "plain" }, "invalid_request", ["code_challenge_method"]],
      ["a missing PKCE method", { code_challenge_method: null }, "invalid_request", ["code_challenge_method"]],
      ["response_type token", { response_type: "token" }, "unsupported_response_type", undefined],
      ["a missing response_type", { response_type: null }, "invalid_request", ["response_type"]],
      ["a response_mode other than query", { response_mode: "fragment" }, "invalid_request", ["response_mode"]],
      ["a scope without openid", { scope: "profile" }, "invalid_scope", undefined],
      ["an unknown scope", { scope: "openid admin" }, "invalid_scope", undefined],
      ["a scope the client may not request", { scope: "openid phone" }, "invalid_scope", undefined],
      ["a double space in scope", { scope: "openid  profile" }, "invalid_scope", undefined],
      ["prompt none with login", { prompt: "none login" }, "invalid_request", ["prompt"]],
      ["an unknown prompt value", { prompt: "maybe" }, "invalid_request", ["prompt"]],
      ["a non-numeric max_age", { max_age: "12abc" }, "invalid_request", ["max_age"]],
      ["a negative max_age", { max_age: "-1" }, "invalid_request", ["max_age"]],
      ["a request object", { request: "eyJhbGciOiJub25lIn0." }, "request_not_supported", undefined],
      ["a request_uri", { request_uri: "https://app.example/req" }, "request_uri_not_supported", undefined],
      ["a registration parameter", { registration: "{}" }, "registration_not_supported", undefined],
    ] as const)("shouldRedirectWithErrorFor%s", async (_name, overrides, error, path) => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query(overrides))));
      expectErrorRedirect(failure.redirect, error);
      expect(failure.issues).toHaveLength(1);
      expect(failure.issues[0]?.code).toBe(error);
      expect(failure.issues[0]?.path).toEqual(path);
    });

    it("shouldOmitStateFromRedirectWhenClientSentNone", async () => {
      const failure = failureOf(
        await beginAuthorization(options, getRequest(query({ state: null, scope: "profile" }))),
      );
      const location = locationOf(failure.redirect);
      expect(location.searchParams.has("state")).toBe(false);
      expect(location.searchParams.get("error")).toBe("invalid_scope");
    });
  });

  describe("issues never hold input values", () => {
    it.each([
      [{ client_id: "intruder-client" }, ["intruder-client"]],
      [{ scope: "openid bogus-scope" }, ["bogus-scope", STATE]],
      [{ redirect_uri: "https://evil.example/cb" }, ["evil.example", STATE]],
      [{ response_type: "token-leak" }, ["token-leak", STATE]],
      [{ code_challenge_method: "plain-leak" }, ["plain-leak", STATE]],
      [{ prompt: "none login" }, [STATE]],
      [{ max_age: "zz-leak" }, ["zz-leak", STATE]],
    ] as const)("shouldKeepInputValuesOutOfIssuesFor%#", async (overrides, forbidden) => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query(overrides))));
      const serialized = JSON.stringify(failure.issues);
      for (const value of [...forbidden, REDIRECT_URI, codeChallenge]) {
        expect(serialized).not.toContain(value);
      }
    });
  });
});

/** An ID token as this provider issues it, with `overrides` applied, signed with `key`. */
function idTokenHint(overrides: Record<string, unknown> = {}, key = keyPair): Promise<string> {
  return sign({
    payload: {
      iss: ISSUER,
      sub: "user-1",
      aud: CLIENT_ID,
      iat: NOW_SECONDS - 60,
      exp: NOW_SECONDS + 540,
      ...overrides,
    },
    key: key.privateKey,
    header: { typ: "JWT" },
  });
}

describe("beginAuthorization with id_token_hint", () => {
  it("names the user and session of a verified hint, frozen", async () => {
    const interaction = await beginOk(query({ id_token_hint: await idTokenHint({ sid: "session-1" }) }));

    expect(interaction.idTokenHint).toEqual({
      subject: "user-1",
      sessionId: "session-1",
    });
    expect(Object.isFrozen(interaction.idTokenHint)).toBe(true);
  });

  it("names the user of an expired hint, which still says who the client thinks is signed in", async () => {
    const hint = await idTokenHint({
      iat: NOW_SECONDS - 1200,
      exp: NOW_SECONDS - 600,
    });

    const interaction = await beginOk(query({ id_token_hint: hint }));

    expect(interaction.idTokenHint).toEqual({ subject: "user-1" });
  });

  it("accepts a hint naming the client among several audiences as azp", async () => {
    const hint = await idTokenHint({
      aud: ["other", CLIENT_ID],
      azp: CLIENT_ID,
    });

    const interaction = await beginOk(query({ id_token_hint: hint }));

    expect(interaction.idTokenHint).toEqual({ subject: "user-1" });
  });

  it("redirects with invalid_request for a hint issued to another client", async () => {
    const hint = await idTokenHint({ aud: "other" });

    const failure = failureOf(await beginAuthorization(options, getRequest(query({ id_token_hint: hint }))));

    expectErrorRedirect(failure.redirect, "invalid_request");
    expect(failure.issues).toEqual([{ code: "invalid_request", path: ["id_token_hint"] }]);
  });

  it.each([
    ["is not a JWT", async () => "not-a-jwt"],
    ["is signed by an unknown key", async () => idTokenHint({}, await generateKeyPair({ alg: "ES256", kid: "k9" }))],
    ["is from another issuer", async () => idTokenHint({ iss: "https://evil.example" })],
  ])("ignores a hint that %s, as OpenID Connect Core §3.1.2.1 allows", async (_label, makeHint) => {
    const interaction = await beginOk(query({ id_token_hint: await makeHint() }));

    expect(Object.hasOwn(interaction, "idTokenHint")).toBe(false);
  });

  it("leaves idTokenHint out when the request sent none", async () => {
    const interaction = await beginOk();

    expect(Object.hasOwn(interaction, "idTokenHint")).toBe(false);
  });
});

describe("completeAuthorization", () => {
  it("shouldRedirectGrantWithCodeStateAndIssuer", async () => {
    const interaction = await beginOk();
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(result.ok).toBe(true);
    const location = locationOf(result.ok ? result.value : null);
    expect(`${location.origin}${location.pathname}`).toBe(REDIRECT_URI);
    expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.searchParams.get("state")).toBe(STATE);
    expect(location.searchParams.get("iss")).toBe(ISSUER);
  });

  it("shouldKeepRegisteredQueryOnCodeRedirect", async () => {
    const registered = "https://app.example/cb?a&team=a%20b&v=~1";
    store = createMemoryStore({
      clients: [{ ...client, redirectUris: [registered] }],
    });
    options = resolveOptions({
      issuer: ISSUER,
      signingKeys: [keyPair],
      store,
      claims: () => ({}),
      now: () => clockMs,
    });
    const interaction = await beginOk(query({ redirect_uri: registered }));
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(result.ok).toBe(true);
    const location = locationOf(result.ok ? result.value : null);
    expect(location.href.startsWith(`${registered}&code=`)).toBe(true);
    expect(location.searchParams.get("a")).toBe("");
    expect(location.searchParams.get("team")).toBe("a b");
    expect(location.searchParams.get("state")).toBe(STATE);
    expect(location.searchParams.get("iss")).toBe(ISSUER);
  });

  it("shouldSaveCodeUnderDigestOfCodeWithGrantFields", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    const result = await completeAuthorization(options, interaction.id, GRANT);
    const code = locationOf(result.ok ? result.value : null).searchParams.get("code") ?? "";
    expect(saveSpy).toHaveBeenCalledWith(
      await digestKey(code),
      expect.objectContaining({
        clientId: CLIENT_ID,
        redirectUri: REDIRECT_URI,
        codeChallenge,
        scopes: ["openid", "profile"],
        subject: "user-1",
        authTime: NOW_SECONDS,
        expiresAt: NOW_SECONDS + DEFAULT_CODE_TTL,
        grantId: expect.any(String),
      }),
    );
    expect(saveSpy.mock.calls[0]?.[0]).not.toBe(code);
  });

  it("shouldCarryNonceIntoCodeRecord", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk(query({ nonce: "n-0S6_WzA2Mj" }));
    await completeAuthorization(options, interaction.id, GRANT);
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({ nonce: "n-0S6_WzA2Mj" });
  });

  it("shouldCarryAmrAndAcrIntoCodeRecord", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, {
      ...GRANT,
      amr: ["pwd", "otp"],
      acr: "urn:example:loa2",
    });
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      amr: ["pwd", "otp"],
      acr: "urn:example:loa2",
    });
  });

  it("shouldOmitAmrAndAcrWhenGrantOmitsThem", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, GRANT);
    const record = saveSpy.mock.calls[0]?.[1] ?? {};
    expect("amr" in record).toBe(false);
    expect("acr" in record).toBe(false);
    expect("nonce" in record).toBe(false);
  });

  it("shouldCarrySessionIdIntoCodeRecord", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, {
      ...GRANT,
      sessionId: "session-42",
    });
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      sessionId: "session-42",
    });
  });

  it("shouldOmitSessionIdFromCodeRecordWhenGrantOmitsIt", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, GRANT);
    expect("sessionId" in (saveSpy.mock.calls[0]?.[1] ?? {})).toBe(false);
  });

  it.each([
    ["an empty string", ""],
    ["a number", 42],
    ["a string with a space", "session 42"],
    ["a string with a control character", `session${String.fromCharCode(7)}x`],
    ["a string with a non-ASCII character", "sessão"],
  ])("shouldThrowTypeErrorAndKeepInteractionForSessionIdThatIs%s", async (_name, sessionId) => {
    const interaction = await beginOk();
    const attempt = completeAuthorization(options, interaction.id, {
      ...GRANT,
      sessionId,
    } as AuthorizationGrant);
    await expect(attempt).rejects.toThrow(TypeError);
    await expect(attempt).rejects.toThrow("outcome.sessionId");
    const retry = await completeAuthorization(options, interaction.id, GRANT);
    expect(retry.ok).toBe(true);
  });

  it.each([
    ["an amr with an empty entry", { amr: ["pwd", ""] }, "outcome.amr"],
    ["an empty amr", { amr: [] }, "outcome.amr"],
    ["an amr that is a string", { amr: "pwd" }, "outcome.amr"],
    ["an empty acr", { acr: "" }, "outcome.acr"],
    ["an acr that is a number", { acr: 2 }, "outcome.acr"],
  ])("shouldThrowTypeErrorAndKeepInteractionFor%s", async (_name, members, path) => {
    const interaction = await beginOk();
    const attempt = completeAuthorization(options, interaction.id, {
      ...GRANT,
      ...members,
    } as AuthorizationGrant);
    await expect(attempt).rejects.toThrow(TypeError);
    await expect(attempt).rejects.toThrow(path);
    const retry = await completeAuthorization(options, interaction.id, GRANT);
    expect(retry.ok).toBe(true);
  });

  it("shouldGiveTheCodeTheClientsOwnLifetime", async () => {
    store.addClient({ ...client, ttl: { code: 300 } });
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, GRANT);
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      expiresAt: NOW_SECONDS + 300,
    });
  });

  it("shouldKeepTheProviderInteractionLifetimeWhateverTheClientSets", async () => {
    store.addClient({ ...client, ttl: { code: 300, accessToken: 120 } });
    const saveSpy = vi.spyOn(store, "saveInteraction");
    await beginOk();
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      expiresAt: NOW_SECONDS + DEFAULT_INTERACTION_TTL,
    });
  });

  it("shouldReturnNotFoundWhenTheClientWasRemovedDuringTheInteraction", async () => {
    const interaction = await beginOk();
    vi.spyOn(store, "findClient").mockResolvedValue(undefined);
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(!result.ok && result.error.issues).toEqual([{ code: "interaction_not_found" }]);
  });

  it("shouldThrowTypeErrorWhenTheClientRecordHasAMalformedTtlAtCompletion", async () => {
    const interaction = await beginOk();
    store.addClient({ ...client, ttl: { code: 0 } });
    await expect(completeAuthorization(options, interaction.id, GRANT)).rejects.toThrow(TypeError);
  });

  it.each([
    ["a grant", GRANT],
    ["a denial", { error: "access_denied" } as const],
  ])("shouldReturnNotFoundFor%sWhenTheRedirectUriWasRemovedDuringTheInteraction", async (_name, outcome) => {
    const interaction = await beginOk();
    store.addClient({
      ...client,
      redirectUris: ["https://app.example/other"],
    });
    const saveSpy = vi.spyOn(store, "saveCode");
    const result = await completeAuthorization(options, interaction.id, outcome);
    expect(!result.ok && result.error.issues).toEqual([{ code: "interaction_not_found" }]);
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it("shouldReturnNotFoundWhenTheClientLostTheCodeGrantDuringTheInteraction", async () => {
    const interaction = await beginOk();
    store.addClient({
      ...client,
      scopes: ["profile"],
      grantTypes: ["client_credentials"],
      auth: { method: "client_secret_basic", secretHashes: ["hash"] },
    });
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(!result.ok && result.error.issues).toEqual([{ code: "interaction_not_found" }]);
  });

  it("shouldDropFromTheCodeAScopeRemovedFromTheClientDuringTheInteraction", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk(query({ scope: "openid profile email" }));
    store.addClient({ ...client, scopes: ["openid", "email"] });
    const result = await completeAuthorization(options, interaction.id, {
      ...GRANT,
      scopes: ["openid", "profile", "email"],
    });
    expect(result.ok).toBe(true);
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      scopes: ["openid", "email"],
    });
  });

  it("shouldDropFromTheCodeAResourceRemovedFromTheClientDuringTheInteraction", async () => {
    store.addClient({
      ...client,
      resources: ["https://a.example", "https://b.example"],
    });
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk(`${query()}&resource=https%3A%2F%2Fa.example&resource=https%3A%2F%2Fb.example`);
    store.addClient({ ...client, resources: ["https://b.example"] });
    await completeAuthorization(options, interaction.id, GRANT);
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      resources: ["https://b.example"],
    });
  });

  it("shouldSaveACodeWithoutResourcesWhenEveryResourceWasRemovedDuringTheInteraction", async () => {
    store.addClient({ ...client, resources: ["https://a.example"] });
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk(`${query()}&resource=https%3A%2F%2Fa.example`);
    store.addClient(client);
    await completeAuthorization(options, interaction.id, GRANT);
    expect("resources" in (saveSpy.mock.calls[0]?.[1] ?? {})).toBe(false);
  });

  it("shouldSaveGrantedScopesDeduplicated", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, {
      ...GRANT,
      scopes: ["openid", "openid", "profile"],
    });
    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      scopes: ["openid", "profile"],
    });
  });

  it("shouldRedirectDenialWithErrorAndNoCode", async () => {
    const interaction = await beginOk();
    const result = await completeAuthorization(options, interaction.id, {
      error: "login_required",
    });
    expect(result.ok).toBe(true);
    const response = result.ok ? result.value : null;
    expectErrorRedirect(response, "login_required");
    expect(locationOf(response).searchParams.has("code")).toBe(false);
  });

  it("shouldReturnNotFoundWhenInteractionCompletedTwice", async () => {
    const interaction = await beginOk();
    await completeAuthorization(options, interaction.id, GRANT);
    const second = await completeAuthorization(options, interaction.id, GRANT);
    expect(second.ok).toBe(false);
    expect(!second.ok && second.error.issues).toEqual([{ code: "interaction_not_found" }]);
  });

  it("shouldReturnNotFoundForExpiredInteraction", async () => {
    const interaction = await beginOk();
    clockMs += (DEFAULT_INTERACTION_TTL + 1) * 1000;
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(!result.ok && result.error.issues).toEqual([{ code: "interaction_not_found" }]);
  });

  it.each([
    ["undefined", undefined],
    ["a number", 42],
    ["an empty string", ""],
    ["an object", {}],
  ])("shouldReturnNotFoundForIdThatIsNotNonEmptyString%s", async (_name, interactionId) => {
    await beginOk();
    const result = await completeAuthorization(options, interactionId, GRANT);
    expect(!result.ok && result.error.issues).toEqual([{ code: "interaction_not_found" }]);
  });

  it("shouldNotConsumeInteractionWhenOutcomeShapeIsInvalid", async () => {
    const interaction = await beginOk();
    await expect(
      completeAuthorization(options, interaction.id, {
        subject: "",
        authTime: NOW_SECONDS,
        scopes: ["openid"],
      }),
    ).rejects.toThrow(TypeError);
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(result.ok).toBe(true);
  });

  it.each([
    ["a scope that was not requested", null, { ...GRANT, scopes: ["openid", "email"] }, "outcome.scopes"],
    ["a grant without openid", null, { ...GRANT, scopes: ["profile"] }, "outcome.scopes"],
    ["an authTime in the future", null, { ...GRANT, authTime: NOW_SECONDS + 1 }, "outcome.authTime"],
    ["an authTime older than max_age", "60", { ...GRANT, authTime: NOW_SECONDS - 61 }, "outcome.authTime"],
  ] as const)("shouldThrowTypeErrorFor%s", async (_name, maxAge, outcome, member) => {
    const interaction = await beginOk(query({ max_age: maxAge }));
    const attempt = completeAuthorization(options, interaction.id, outcome);
    await expect(attempt).rejects.toThrow(TypeError);
    await expect(attempt).rejects.toThrow(member);
  });

  it("shouldMeasureMaxAgeAtTheRequestNotAtCompletion", async () => {
    const interaction = await beginOk(query({ max_age: "60" }));
    // The login was 50 s old when the request arrived; the user then spent 20 s on the consent page.
    clockMs += 20_000;
    const result = await completeAuthorization(options, interaction.id, {
      ...GRANT,
      authTime: NOW_SECONDS - 50,
    });
    expect(result.ok).toBe(true);
  });

  it("shouldAcceptMaxAgeZeroForALoginAfterTheRequest", async () => {
    const interaction = await beginOk(query({ max_age: "0" }));
    clockMs += 3_000;
    const result = await completeAuthorization(options, interaction.id, {
      ...GRANT,
      authTime: NOW_SECONDS + 2,
    });
    expect(result.ok).toBe(true);
  });

  it("shouldThrowTypeErrorForMaxAgeZeroWithALoginBeforeTheRequest", async () => {
    const interaction = await beginOk(query({ max_age: "0" }));
    await expect(
      completeAuthorization(options, interaction.id, {
        ...GRANT,
        authTime: NOW_SECONDS - 1,
      }),
    ).rejects.toThrow("outcome.authTime");
  });

  it("shouldThrowTypeErrorForOldAuthTimeUnderPromptLogin", async () => {
    const interaction = await beginOk(query({ prompt: "login" }));
    clockMs += 10_000;
    await expect(
      completeAuthorization(options, interaction.id, {
        ...GRANT,
        authTime: NOW_SECONDS - 10,
      }),
    ).rejects.toThrow("outcome.authTime");
  });

  it("shouldAcceptAuthTimeAtRequestTimeUnderPromptLogin", async () => {
    const interaction = await beginOk(query({ prompt: "login" }));
    const result = await completeAuthorization(options, interaction.id, GRANT);
    expect(result.ok).toBe(true);
  });

  it.each([
    ["a null outcome", null, "outcome"],
    ["a string outcome", "grant", "outcome"],
    ["an empty object", {}, "outcome.subject"],
    ["an unknown denial", { error: "not_a_denial" }, "outcome.error"],
    ["a denial with other members", { error: "access_denied", subject: "user-1" }, "outcome.error"],
    ["an empty subject", { ...GRANT, subject: "" }, "outcome.subject"],
    ["a subject of 256 characters", { ...GRANT, subject: "u".repeat(256) }, "outcome.subject"],
    ["a subject with a space", { ...GRANT, subject: "user 1" }, "outcome.subject"],
    ["a subject outside ASCII", { ...GRANT, subject: "usér" }, "outcome.subject"],
    ["a sparse amr", { ...GRANT, amr: Object.assign(["pwd"], { length: 2 }) }, "outcome.amr"],
    [
      "a sparse scopes list",
      {
        ...GRANT,
        scopes: Object.assign(["openid"], { length: 2 }),
      },
      "outcome.scopes",
    ],
    ["a negative authTime", { ...GRANT, authTime: -1 }, "outcome.authTime"],
    ["a fractional authTime", { ...GRANT, authTime: 1.5 }, "outcome.authTime"],
    ["scopes that are not an array", { ...GRANT, scopes: "openid" }, "outcome.scopes"],
    ["amr that is not an array", { ...GRANT, amr: "pwd" }, "outcome.amr"],
    ["a misspelled member", { ...GRANT, sessionID: "session-1" }, "outcome.sessionID is not a member"],
    ["an unknown member set to undefined", { ...GRANT, acr_values: undefined }, "outcome.acr_values is not a member"],
    ["an acr that is not a string", { ...GRANT, acr: 1 }, "outcome.acr"],
  ])("shouldThrowTypeErrorNamingMemberFor%s", async (_name, outcome, member) => {
    const interaction = await beginOk();
    await expect(
      completeAuthorization(options, interaction.id, outcome as unknown as AuthorizationGrant),
    ).rejects.toThrow(member);
  });

  it("accepts a subject of 255 visible ASCII characters", async () => {
    const interaction = await beginOk();

    const result = await completeAuthorization(options, interaction.id, {
      ...GRANT,
      subject: "~".repeat(255),
    });

    expect(result.ok).toBe(true);
  });

  it("shouldNotEchoOutcomeValueInTypeError", async () => {
    const interaction = await beginOk();
    const outcome = {
      ...GRANT,
      authTime: "leak-me-authtime",
    } as unknown as AuthorizationGrant;
    const error = await completeAuthorization(options, interaction.id, outcome).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).not.toContain("leak-me-authtime");
  });
});

describe("requirePkce", () => {
  const NONCE = "nonce-0S6_WzA2Mj";
  // The S256 challenge of RFC 7636 Appendix B, valid in shape and fixed at collection time.
  const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  const confidential = (requirePkce?: boolean): ClientRecord => ({
    clientId: "confidential",
    redirectUris: [REDIRECT_URI],
    scopes: ["openid", "profile"],
    auth: { method: "client_secret_basic", secretHashes: ["hash"] },
    ...(requirePkce === undefined ? {} : { requirePkce }),
  });
  const withoutPkce = (overrides: Readonly<Record<string, string | null>> = {}): string =>
    query({
      client_id: "confidential",
      code_challenge: null,
      code_challenge_method: null,
      nonce: NONCE,
      ...overrides,
    });

  beforeEach(() => {
    store = createMemoryStore({
      clients: [client, confidential(false), { ...confidential(), clientId: "strict" }],
    });
    options = resolveOptions({
      issuer: ISSUER,
      signingKeys: [keyPair],
      store,
      claims: () => ({}),
      now: () => clockMs,
    });
  });

  it("shouldAcceptARequestWithNoChallengeButANonceFromAClientThatTurnedPkceOff", async () => {
    const saveSpy = vi.spyOn(store, "saveInteraction");

    const interaction = await beginOk(withoutPkce());

    const [, record] = saveSpy.mock.calls[0] ?? [];
    expect(interaction.clientId).toBe("confidential");
    expect(record).toMatchObject({ nonce: NONCE });
    expect("codeChallenge" in (record ?? {})).toBe(false);
  });

  it("shouldCarryNoChallengeIntoTheCodeRecord", async () => {
    const saveSpy = vi.spyOn(store, "saveCode");
    const interaction = await beginOk(withoutPkce());

    await completeAuthorization(options, interaction.id, GRANT);

    const record = saveSpy.mock.calls[0]?.[1];
    expect(record).toMatchObject({ clientId: "confidential", nonce: NONCE });
    expect("codeChallenge" in (record ?? {})).toBe(false);
  });

  it.each([
    ["no nonce", { nonce: null }],
    ["an empty nonce", { nonce: "" }],
  ])("shouldRedirectInvalidRequestForNoChallengeAnd%s", async (_name, overrides) => {
    const failure = failureOf(await beginAuthorization(options, getRequest(withoutPkce(overrides))));

    expect(failure.issues).toEqual([{ code: "invalid_request", path: ["nonce"] }]);
    expectErrorRedirect(failure.redirect, "invalid_request");
  });

  it("shouldRefuseAChallengeMethodWithoutAChallenge", async () => {
    const failure = failureOf(
      await beginAuthorization(options, getRequest(withoutPkce({ code_challenge_method: "S256" }))),
    );

    expect(failure.issues).toEqual([{ code: "invalid_request", path: ["code_challenge"] }]);
    expectErrorRedirect(failure.redirect, "invalid_request");
  });

  it.each([
    ["a malformed challenge", { code_challenge: "too-short" }, "code_challenge"],
    ["plain PKCE", { code_challenge: RFC_CHALLENGE, code_challenge_method: "plain" }, "code_challenge_method"],
    [
      "a challenge with no method",
      { code_challenge: RFC_CHALLENGE, code_challenge_method: null },
      "code_challenge_method",
    ],
  ])("shouldStillEnforceAChallengeThatIsSentWith%s", async (_name, overrides, path) => {
    const failure = failureOf(await beginAuthorization(options, getRequest(withoutPkce(overrides))));

    expect(failure.issues).toEqual([{ code: "invalid_request", path: [path] }]);
  });

  it("shouldAcceptAValidChallengeFromAClientThatTurnedPkceOffAndKeepIt", async () => {
    const saveSpy = vi.spyOn(store, "saveInteraction");

    await beginOk(
      withoutPkce({
        code_challenge: RFC_CHALLENGE,
        code_challenge_method: "S256",
        nonce: null,
      }),
    );

    expect(saveSpy.mock.calls[0]?.[1]).toMatchObject({
      codeChallenge: RFC_CHALLENGE,
    });
  });

  it.each([
    ["a confidential client that left the default", "strict"],
    ["a public client", CLIENT_ID],
  ])("shouldStillRequireAChallengeFor%s", async (_name, clientId) => {
    const failure = failureOf(await beginAuthorization(options, getRequest(withoutPkce({ client_id: clientId }))));

    expect(failure.issues).toEqual([{ code: "invalid_request", path: ["code_challenge"] }]);
    expectErrorRedirect(failure.redirect, "invalid_request");
  });
});

/** The page of a `form_post` response, and the fields its form posts. */
async function formPostOf(response: Response | null): Promise<{ action: string; fields: Record<string, string> }> {
  if (response === null) {
    throw new Error("expected a response");
  }
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(response.headers.has("location")).toBe(false);
  const html = await response.text();
  const unescape = (value: string): string =>
    value
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&amp;", "&");
  const action = /<form method="post" action="([^"]*)">/.exec(html)?.[1];
  if (action === undefined) {
    throw new Error("expected a form");
  }
  const fields: Record<string, string> = {};
  for (const [, name = "", value = ""] of html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) {
    fields[unescape(name)] = unescape(value);
  }
  return { action: unescape(action), fields };
}

describe("response_mode", () => {
  it("answers a form_post grant with a page that posts the code, state and issuer to the redirect URI", async () => {
    const interaction = await beginOk(query({ response_mode: "form_post" }));
    const result = await completeAuthorization(options, interaction.id, GRANT);

    const page = await formPostOf(result.ok ? result.value : null);

    expect(page.action).toBe(REDIRECT_URI);
    expect(Object.keys(page.fields)).toEqual(["code", "state", "iss"]);
    expect(page.fields.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(page.fields).toMatchObject({ state: STATE, iss: ISSUER });
  });

  it("answers a form_post denial with a page that posts the error", async () => {
    const interaction = await beginOk(query({ response_mode: "form_post" }));
    const result = await completeAuthorization(options, interaction.id, {
      error: "access_denied",
    });

    const page = await formPostOf(result.ok ? result.value : null);

    expect(page.fields).toEqual({
      error: "access_denied",
      state: STATE,
      iss: ISSUER,
    });
  });

  it.each([
    ["an unknown scope", { scope: "openid admin" }, "invalid_scope"],
    ["a request object", { request: "eyJhbGciOiJub25lIn0." }, "request_not_supported"],
    ["a missing response_type", { response_type: null }, "invalid_request"],
    ["prompt none with create", { prompt: "none create" }, "invalid_request"],
  ] as const)("posts the error of %s back when the request asked for form_post", async (_name, overrides, error) => {
    const failure = failureOf(
      await beginAuthorization(options, getRequest(query({ ...overrides, response_mode: "form_post" }))),
    );

    const page = await formPostOf(failure.redirect);

    expect(page.fields).toEqual({ error, state: STATE, iss: ISSUER });
  });

  it("posts the error of a client that may not use the code flow back under form_post", async () => {
    store.addClient({
      ...client,
      grantTypes: ["client_credentials"],
      auth: { method: "client_secret_basic", secretHashes: ["hash"] },
    });

    const failure = failureOf(await beginAuthorization(options, getRequest(query({ response_mode: "form_post" }))));

    expect((await formPostOf(failure.redirect)).fields.error).toBe("unauthorized_client");
  });

  it("escapes a hostile state in the page it posts", async () => {
    const state = `"><script>alert(1)</script><input name='x' value="&amp;`;
    const interaction = await beginOk(query({ response_mode: "form_post", state }));
    const result = await completeAuthorization(options, interaction.id, GRANT);
    const response = result.ok ? result.value : null;

    const html = await response?.clone().text();

    expect(html).not.toContain("<script>alert");
    expect(html?.match(/<script\b/gi)).toHaveLength(1);
    expect((await formPostOf(response)).fields.state).toBe(state);
  });

  it.each([
    ["no response_mode", {}],
    ["response_mode query", { response_mode: "query" }],
  ] as const)("redirects with a 302 for %s", async (_name, overrides) => {
    const interaction = await beginOk(query(overrides));
    const result = await completeAuthorization(options, interaction.id, GRANT);

    expect(result.ok && result.value.status).toBe(302);
  });

  it.each([["fragment"], ["query.jwt"], ["form_post.jwt"], ["jwt"], ["FORM_POST"]])(
    "redirects to the query with invalid_request for response_mode %j",
    async (responseMode) => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ response_mode: responseMode }))));

      expectErrorRedirect(failure.redirect, "invalid_request");
      expect(failure.issues).toEqual([{ code: "invalid_request", path: ["response_mode"] }]);
    },
  );

  it("saves form_post on the interaction record, and leaves the member out for query", async () => {
    const saveSpy = vi.spyOn(store, "saveInteraction");

    await beginOk(query({ response_mode: "form_post" }));
    await beginOk(query({ response_mode: "query" }));
    await beginOk();

    expect(saveSpy.mock.calls.map(([, record]) => record.responseMode)).toEqual(["form_post", undefined, undefined]);
    expect(saveSpy.mock.calls.map(([, record]) => Object.hasOwn(record, "responseMode"))).toEqual([true, false, false]);
  });

  it("answers with a 302 for a record read back with a null responseMode, as a SQL column returns it", async () => {
    const interaction = await beginOk(query({ response_mode: "form_post" }));
    const consume = store.consumeInteraction.bind(store);
    vi.spyOn(store, "consumeInteraction").mockImplementation(async (key) => {
      const record = await consume(key);
      return record === undefined ? undefined : ({ ...record, responseMode: null } as never);
    });

    const result = await completeAuthorization(options, interaction.id, GRANT);

    expect(result.ok && result.value.status).toBe(302);
  });
});

describe("prompt=create", () => {
  it("passes create to the app", async () => {
    const interaction = await beginOk(query({ prompt: "create" }));

    expect(interaction.prompt).toEqual(["create"]);
  });

  it("passes create with consent to the app", async () => {
    const interaction = await beginOk(query({ prompt: "create consent" }));

    expect(interaction.prompt).toEqual(["create", "consent"]);
  });

  it("redirects with invalid_request for create with none", async () => {
    const failure = failureOf(await beginAuthorization(options, getRequest(query({ prompt: "create none" }))));

    expectErrorRedirect(failure.redirect, "invalid_request");
    expect(failure.issues).toEqual([{ code: "invalid_request", path: ["prompt"] }]);
  });
});

describe("prompt values the metadata option narrows", () => {
  beforeEach(() => {
    options = resolveOptions({
      issuer: ISSUER,
      signingKeys: [keyPair],
      store,
      claims: () => ({}),
      now: () => clockMs,
      metadata: { prompt_values_supported: ["none", "login", "consent"] },
    });
  });

  it.each(["create", "select_account", "login select_account"])(
    "redirects with invalid_request for prompt=%s, which the provider does not advertise",
    async (prompt) => {
      const failure = failureOf(await beginAuthorization(options, getRequest(query({ prompt }))));

      expectErrorRedirect(failure.redirect, "invalid_request");
      expect(failure.issues).toEqual([{ code: "invalid_request", path: ["prompt"] }]);
    },
  );

  it("passes an advertised prompt to the app", async () => {
    const interaction = await beginOk(query({ prompt: "login consent" }));

    expect(interaction.prompt).toEqual(["login", "consent"]);
  });
});

describe("extensions", () => {
  it("passes the parameters the provider does not recognize to the app, frozen", async () => {
    const interaction = await beginOk(query({ screen_hint: "signup", "x-tenant": "acme" }));

    expect(interaction.extensions).toEqual({
      screen_hint: "signup",
      "x-tenant": "acme",
    });
    expect(Object.isFrozen(interaction.extensions)).toBe(true);
  });

  it("leaves extensions out when every parameter is one the provider recognizes", async () => {
    store.addClient({ ...client, resources: ["https://api.example/"] });
    const hint = await idTokenHint();
    const interaction = await beginOk(
      query({
        response_mode: "query",
        nonce: "n",
        prompt: "login",
        max_age: "60",
        login_hint: "ada",
        ui_locales: "en",
        acr_values: "a",
        claims_locales: "en",
        display: "page",
        id_token_hint: hint,
        resource: "https://api.example/",
        claims: "{}",
      }),
    );

    expect(Object.hasOwn(interaction, "extensions")).toBe(false);
  });

  it("keeps a parameter named __proto__ as a plain member, without touching the prototype", async () => {
    const interaction = await beginOk(`${query()}&__proto__=polluted&constructor=x`);

    expect(Object.getPrototypeOf(interaction.extensions)).toBe(Object.prototype);
    expect(Object.hasOwn(interaction.extensions ?? {}, "__proto__")).toBe(true);
    expect(interaction.extensions?.["__proto__"]).toBe("polluted");
    expect(interaction.extensions?.["constructor"]).toBe("x");
  });

  it("saves the extensions on the interaction record, and leaves the member out when there are none", async () => {
    const saveSpy = vi.spyOn(store, "saveInteraction");

    await beginOk(query({ screen_hint: "signup" }));
    await beginOk();

    expect(saveSpy.mock.calls[0]?.[1].extensions).toEqual({
      screen_hint: "signup",
    });
    expect(Object.hasOwn(saveSpy.mock.calls[1]?.[1] ?? {}, "extensions")).toBe(false);
  });

  it("refuses an extension over the parameter length limit, as any other parameter", async () => {
    const result = await beginAuthorization(
      options,
      getRequest(query({ screen_hint: "x".repeat(MAX_PARAMETER_LENGTH + 1) })),
    );

    expect(failureOf(result).redirect).toBeNull();
  });
});

describe("denial codes", () => {
  it.each([["temporarily_unavailable"], ["server_error"], ["unmet_authentication_requirements"]] as const)(
    "redirects a %s denial to the client",
    async (error) => {
      const interaction = await beginOk();
      const result = await completeAuthorization(options, interaction.id, {
        error,
      });

      expect(result.ok).toBe(true);
      expectErrorRedirect(result.ok ? result.value : null, error);
    },
  );
});

describe("beginAuthorization with verification keys", () => {
  it("reads a hint signed by a verification key", async () => {
    const retired = await generateKeyPair({ alg: "ES256", kid: "k0" });
    options = resolveOptions({
      issuer: ISSUER,
      signingKeys: [keyPair],
      verificationKeys: [retired.publicKey],
      store,
      claims: () => ({}),
      now: () => clockMs,
    });

    const interaction = await beginOk(query({ id_token_hint: await idTokenHint({}, retired) }));

    expect(interaction.idTokenHint).toEqual({ subject: "user-1" });
  });
});
