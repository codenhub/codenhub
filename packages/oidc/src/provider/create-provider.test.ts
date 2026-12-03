import { generateKeyPair, type KeyPair } from "@codenhub/jwt";
import { describe, expect, it } from "vitest";

import { createMemoryStore, type MemoryStore } from "../testing/memory-store";
import { createProvider } from "./create-provider";
import type { ProviderOptions } from "./types";

const ISSUER = "https://op.example";
const DISCOVERY = `${ISSUER}/.well-known/openid-configuration`;
const JWKS = `${ISSUER}/jwks`;

const keyPair = (kid: string): Promise<KeyPair> => generateKeyPair({ alg: "ES256", kid });

const optionsWith = async (overrides: Partial<ProviderOptions> = {}): Promise<ProviderOptions> => ({
  issuer: ISSUER,
  signingKeys: [await keyPair("2026-10")],
  store: createMemoryStore(),
  claims: () => ({}),
  ...overrides,
});

describe("createProvider", () => {
  it("shouldThrowTypeErrorWhenIssuerIsNotHttps", async () => {
    const options = await optionsWith({ issuer: "http://op.example" });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldThrowTypeErrorWhenStoreLacksAMethod", async () => {
    const store: Partial<MemoryStore> = createMemoryStore();
    delete store.findClient;
    const options = await optionsWith({
      store: store as unknown as ProviderOptions["store"],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldThrowTypeErrorWhenTwoSigningKeysShareAKid", async () => {
    const options = await optionsWith({
      signingKeys: [await keyPair("same"), await keyPair("same")],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldThrowTypeErrorWhenCodeLifetimeIsOutOfRange", async () => {
    const options = await optionsWith({ ttl: { code: 0 } });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldThrowTypeErrorWhenTtlIsExplicitlyNull", async () => {
    const options = await optionsWith({
      ttl: { code: null } as unknown as ProviderOptions["ttl"],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldThrowTypeErrorWhenScopesIsAnArray", async () => {
    const options = await optionsWith({
      scopes: [["email"]] as unknown as ProviderOptions["scopes"],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it.each([
    ["sparse", Object.assign(["a"], { 2: "b" })],
    ["holding sub", ["a", "sub"]],
    ["holding an empty name", ["a", ""]],
    ["not an array", "a"],
  ])("shouldThrowTypeErrorWhenAScopesClaimListIs %s", async (_name, claims) => {
    const options = await optionsWith({
      scopes: { custom: claims } as unknown as ProviderOptions["scopes"],
    });

    expect(() => createProvider(options)).toThrow(
      expect.objectContaining({
        name: "TypeError",
        message: expect.stringContaining("scopes.custom"),
      }),
    );
  });

  it("shouldThrowTypeErrorWhenOnRefreshIsNotAFunction", async () => {
    const options = await optionsWith({
      onRefresh: true as unknown as ProviderOptions["onRefresh"],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });

  it("shouldAcceptAnOnRefreshFunction", async () => {
    const options = await optionsWith({ onRefresh: () => true });

    expect(() => createProvider(options)).not.toThrow();
  });

  it.each([
    ["empty", []],
    ["not an array", "pairwise"],
    ["an unknown type", ["public", "ephemeral"]],
    ["a repeated type", ["pairwise", "pairwise"]],
    ["sparse", Object.assign([] as string[], { 1: "public" })],
    ["null", null],
  ])("shouldThrowTypeErrorWhenSubjectTypesIs %s", async (_name, subjectTypes) => {
    const options = await optionsWith({
      subjectTypes: subjectTypes as ProviderOptions["subjectTypes"],
    });

    expect(() => createProvider(options)).toThrow(
      expect.objectContaining({
        name: "TypeError",
        message: expect.stringContaining("subjectTypes"),
      }),
    );
  });

  it("shouldNotRepeatTheSubjectTypesInItsMessage", async () => {
    const options = await optionsWith({
      subjectTypes: ["secret-type"] as unknown as ProviderOptions["subjectTypes"],
    });

    expect(() => createProvider(options)).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining("secret-type"),
      }),
    );
  });

  it("shouldThrowTypeErrorWhenAnEndpointIsExplicitlyNull", async () => {
    const options = await optionsWith({
      endpoints: { token: null } as unknown as ProviderOptions["endpoints"],
    });

    expect(() => createProvider(options)).toThrow(TypeError);
  });
});

describe("provider.handle", () => {
  it("shouldAnswerDiscoveryWithMetadataAsJsonWithCorsAndPublicCaching", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(DISCOVERY));

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/json");
    expect(response?.headers.get("access-control-allow-origin")).toBe("*");
    expect(response?.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await response?.json()).toMatchObject({
      issuer: ISSUER,
      jwks_uri: JWKS,
    });
  });

  it("shouldRespond405ToPostOnDiscovery", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(DISCOVERY, { method: "POST" }));

    expect(response?.status).toBe(405);
    expect(response?.headers.get("allow")).toBe("GET, OPTIONS");
  });

  it("shouldRespond204ToPreflightOnDiscovery", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(DISCOVERY, { method: "OPTIONS" }));

    expect(response?.status).toBe(204);
    expect(response?.headers.get("access-control-allow-methods")).toBe("GET");
  });

  it("shouldReturnNullForAnUnknownPath", async () => {
    const provider = createProvider(await optionsWith());

    expect(await provider.handle(new Request(`${ISSUER}/unknown`))).toBeNull();
  });

  it("shouldReturnNullForTheAuthorizationEndpoint", async () => {
    const provider = createProvider(await optionsWith());

    expect(await provider.handle(new Request(`${ISSUER}/authorize?client_id=client-1`))).toBeNull();
  });

  it("shouldMatchDiscoveryWhenTheQueryStringIsPresent", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(`${DISCOVERY}?cache=1`));

    expect(response?.status).toBe(200);
  });

  it("shouldReturnNullForTheSamePathOnAnotherOrigin", async () => {
    const provider = createProvider(await optionsWith());

    expect(await provider.handle(new Request("https://evil.example/.well-known/openid-configuration"))).toBeNull();
  });

  it("shouldAnswerJwksWithOneKeyPerSigningKey", async () => {
    const provider = createProvider(
      await optionsWith({
        signingKeys: [await keyPair("2026-10"), await keyPair("2026-11")],
      }),
    );

    const response = await provider.handle(new Request(JWKS));
    const body = (await response?.json()) as { keys: { kid?: string }[] };

    expect(response?.status).toBe(200);
    expect(body.keys.map((key) => key.kid)).toEqual(["2026-10", "2026-11"]);
  });

  it("shouldRouteTokenRequestsToTheTokenHandler", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(`${ISSUER}/token`));

    expect(response?.status).toBe(405);
    expect(response?.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("shouldRouteUserinfoRequestsToTheUserinfoHandler", async () => {
    const provider = createProvider(await optionsWith());

    const response = await provider.handle(new Request(`${ISSUER}/userinfo`));

    expect(response?.status).toBe(401);
    expect(response?.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("shouldServeEndpointsUnderTheIssuerPath", async () => {
    const provider = createProvider(await optionsWith({ issuer: "https://op.example/tenant" }));

    const response = await provider.handle(new Request("https://op.example/tenant/.well-known/openid-configuration"));

    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      token_endpoint: "https://op.example/tenant/token",
    });
  });

  it("shouldHandleTokenJwksAndUserinfoUnderTheIssuerPath", async () => {
    const provider = createProvider(await optionsWith({ issuer: "https://op.example/tenant" }));

    const token = await provider.handle(new Request("https://op.example/tenant/token", { method: "POST" }));
    const jwks = await provider.handle(new Request("https://op.example/tenant/jwks"));
    const userinfo = await provider.handle(new Request("https://op.example/tenant/userinfo"));

    // A POST without a form body reaches the token endpoint and is refused there as `invalid_request`.
    expect(token?.status).toBe(400);
    expect(await token?.json()).toEqual({ error: "invalid_request" });
    expect(jwks?.status).toBe(200);
    expect(userinfo?.status).toBe(401);
  });

  it("shouldReturnNullForTheDiscoveryPathOutsideTheIssuerPath", async () => {
    const provider = createProvider(await optionsWith({ issuer: "https://op.example/tenant" }));

    expect(await provider.handle(new Request(DISCOVERY))).toBeNull();
  });
});

describe("createProvider result", () => {
  it("shouldExposeTheMetadataItPublishes", async () => {
    const provider = createProvider(await optionsWith());

    expect(provider.metadata.issuer).toBe(ISSUER);
  });

  it("shouldReturnAFrozenProvider", async () => {
    const provider = createProvider(await optionsWith());

    expect(Object.isFrozen(provider)).toBe(true);
  });
});

/** The `TypeError` `createProvider` throws for `options`, or `undefined` when it throws none. */
function thrownBy(options: ProviderOptions): TypeError | undefined {
  try {
    createProvider(options);
    return undefined;
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
    return error;
  }
}

describe("createProvider verificationKeys", () => {
  it("publishes each verification key after the signing keys' public halves", async () => {
    const incoming = await keyPair("2026-11");
    const provider = createProvider(await optionsWith({ verificationKeys: [incoming.publicKey] }));

    const body = (await (await provider.handle(new Request(JWKS)))?.json()) as {
      keys: { kid?: string }[];
    };

    expect(body.keys.map((key) => key.kid)).toEqual(["2026-10", "2026-11"]);
  });

  it("does not advertise a verification key's algorithm for ID tokens, since it never signs", async () => {
    const incoming = await generateKeyPair({ alg: "EdDSA", kid: "2026-11" });
    const provider = createProvider(await optionsWith({ verificationKeys: [incoming.publicKey] }));

    expect(provider.metadata.id_token_signing_alg_values_supported).toEqual(["ES256"]);
  });

  it.each([
    ["not an array", "key"],
    ["a private key", "private"],
    ["a key pair", "pair"],
    ["a key without kid", "no-kid"],
    ["sparse", "sparse"],
  ])("throws TypeError naming verificationKeys for %s", async (_label, shape) => {
    const pair = await keyPair("2026-11");
    const unkeyed = await generateKeyPair({ alg: "ES256" });
    const value =
      shape === "key"
        ? pair.publicKey
        : shape === "private"
          ? [pair.privateKey]
          : shape === "pair"
            ? [pair]
            : shape === "no-kid"
              ? [unkeyed.publicKey]
              : Object.assign([], { 1: pair.publicKey });
    const thrown = thrownBy(
      await optionsWith({
        verificationKeys: value as unknown as ProviderOptions["verificationKeys"],
      }),
    );

    expect(thrown?.message).toContain("verificationKeys");
  });

  it("throws TypeError for two verification keys with one kid", async () => {
    const first = await keyPair("2026-11");
    const second = await keyPair("2026-11");

    expect(
      thrownBy(
        await optionsWith({
          verificationKeys: [first.publicKey, second.publicKey],
        }),
      )?.message,
    ).toContain("verificationKeys");
  });

  it("throws TypeError for a verification key with a signing key's kid", async () => {
    const twin = await keyPair("2026-10");

    expect(thrownBy(await optionsWith({ verificationKeys: [twin.publicKey] }))?.message).toContain("verificationKeys");
  });
});

describe("createProvider unknown options", () => {
  it.each([
    ["a top-level option", { issuers: ISSUER }, "createProvider: issuers is not an option"],
    [
      "an endpoint",
      { endpoints: { authorize: `${ISSUER}/auth` } },
      "createProvider: endpoints.authorize is not an option",
    ],
    ["a lifetime", { ttl: { accessTokens: 600 } }, "createProvider: ttl.accessTokens is not an option"],
    [
      "an access token member",
      {
        accessToken: {
          format: "jwt",
          audience: "https://api.example",
          aud: "x",
        },
      },
      "createProvider: accessToken.aud is not an option",
    ],
    [
      "an opaque token's audience",
      { accessToken: { format: "opaque", audience: "https://api.example" } },
      "createProvider: accessToken.audience is not an option",
    ],
    ["an undefined member", { onDiagnostics: undefined }, "createProvider: onDiagnostics is not an option"],
  ])("throws TypeError naming %s", async (_label, extra, message) => {
    const thrown = thrownBy({
      ...(await optionsWith()),
      ...(extra as Partial<ProviderOptions>),
    });

    expect(thrown?.message).toBe(message);
  });

  it("cuts a long unknown name in its message", async () => {
    const name = "x".repeat(200);
    const thrown = thrownBy({
      ...(await optionsWith()),
      [name]: true,
    } as ProviderOptions);

    expect(thrown?.message).toBe(`createProvider: ${"x".repeat(64)}... is not an option`);
  });

  it("accepts every documented option", async () => {
    const options = await optionsWith({
      scopes: { "read:orders": ["order_count"] },
      ttl: {
        code: 60,
        interaction: 1800,
        accessToken: 600,
        idToken: 600,
        refreshToken: 86400,
      },
      accessToken: { format: "jwt", audience: "https://api.example" },
      accessTokenClaims: () => ({}),
      endpoints: {
        authorization: `${ISSUER}/a`,
        token: `${ISSUER}/t`,
        userinfo: `${ISSUER}/u`,
        jwks: `${ISSUER}/j`,
        revocation: `${ISSUER}/r`,
        endSession: `${ISSUER}/l`,
      },
      now: Date.now,
      onDiagnostic: () => undefined,
      onRefresh: () => true,
      subjectTypes: ["public"],
      verificationKeys: [],
      metadata: {},
    });

    expect(thrownBy(options)).toBeUndefined();
  });
});

describe("createProvider canonical URLs", () => {
  it.each(["https://op.example", "https://op.example/", "https://op.example/tenant", "https://op.example/a%20b"])(
    "accepts the canonical issuer %s",
    async (issuer) => {
      expect(thrownBy(await optionsWith({ issuer }))).toBeUndefined();
    },
  );

  it.each([
    "https://OP.example",
    "HTTPS://op.example",
    "https://op.example:443",
    "https://op.example:443/",
    "https://op.example/a/../b",
    "https://op.example/./tenant",
    "https://op.example/{tenant}",
    "https://op.example/%2e%2e/b",
    "https://0x7f.0.0.1",
  ])("throws TypeError for the non-canonical issuer %s", async (issuer) => {
    const thrown = thrownBy(await optionsWith({ issuer }));

    expect(thrown?.message).toMatch(/^createProvider: issuer /);
    expect(thrown?.message).not.toContain(issuer);
  });

  it("explains the canonical form in the message", async () => {
    expect(thrownBy(await optionsWith({ issuer: "https://OP.example" }))?.message).toBe(
      "createProvider: issuer must be written as the URL parser serializes it: a lowercase scheme and host, no default port, no dot segments, and percent-encoding as the parser writes it",
    );
  });

  it.each(["https://OP.example/token", "https://op.example:443/token", "https://op.example/x/../token"])(
    "throws TypeError for the non-canonical endpoint %s",
    async (token) => {
      expect(thrownBy(await optionsWith({ endpoints: { token } }))?.message).toMatch(
        /^createProvider: endpoints\.token must be written as the URL parser serializes it/,
      );
    },
  );

  it("accepts an endpoint on its own origin with an empty path", async () => {
    expect(thrownBy(await optionsWith({ endpoints: { token: "https://token.example" } }))).toBeUndefined();
  });
});

describe("createProvider allowInsecureLoopback", () => {
  const LOOPBACK_ISSUER = "http://localhost:3000";

  it("throws TypeError for an http loopback issuer by default", async () => {
    expect(thrownBy(await optionsWith({ issuer: LOOPBACK_ISSUER }))?.message).toBe(
      "createProvider: issuer must be an https URL, or http on a loopback host with allowInsecureLoopback, without query, fragment, or credentials",
    );
  });

  it("throws TypeError for an http loopback endpoint by default", async () => {
    expect(thrownBy(await optionsWith({ endpoints: { token: "http://localhost:3000/token" } }))?.message).toBe(
      "createProvider: endpoints.token must be an https URL, or http on a loopback host under an http loopback issuer with allowInsecureLoopback, without fragment or credentials",
    );
  });

  it.each(["http://localhost:3000", "http://localhost:3000/", "http://127.0.0.1:8787/tenant", "http://[::1]:3000"])(
    "accepts the http loopback issuer %s when on",
    async (issuer) => {
      expect(thrownBy(await optionsWith({ issuer, allowInsecureLoopback: true }))).toBeUndefined();
    },
  );

  it("serves http endpoints under an http loopback issuer when on", async () => {
    const provider = createProvider(await optionsWith({ issuer: LOOPBACK_ISSUER, allowInsecureLoopback: true }));

    const response = await provider.handle(new Request(`${LOOPBACK_ISSUER}/.well-known/openid-configuration`));

    expect(await response?.json()).toMatchObject({
      issuer: LOOPBACK_ISSUER,
      authorization_endpoint: `${LOOPBACK_ISSUER}/authorize`,
      token_endpoint: `${LOOPBACK_ISSUER}/token`,
      jwks_uri: `${LOOPBACK_ISSUER}/jwks`,
    });
  });

  // The client refuses an http endpoint under an https issuer, so such a document would fail every sign-in.
  it.each(["authorization", "token", "userinfo", "jwks", "revocation", "endSession"])(
    "throws TypeError for an http loopback endpoints.%s under an https issuer even when on",
    async (name) => {
      const options = await optionsWith({
        allowInsecureLoopback: true,
        endpoints: { [name]: `http://127.0.0.1:3000/${name}` },
      });

      expect(thrownBy(options)?.message).toBe(
        `createProvider: endpoints.${name} must be an https URL, or http on a loopback host under an http loopback issuer with allowInsecureLoopback, without fragment or credentials`,
      );
    },
  );

  it("accepts an https endpoint under an http loopback issuer when on", async () => {
    const options = await optionsWith({
      issuer: LOOPBACK_ISSUER,
      allowInsecureLoopback: true,
      endpoints: { token: "https://token.example/token" },
    });

    expect(thrownBy(options)).toBeUndefined();
  });

  it.each([
    "http://op.example",
    "http://10.0.0.1:3000",
    "http://app.localhost:3000",
    "http://0.0.0.0:3000",
    "http://user@localhost:3000",
  ])("throws TypeError for the issuer %s even when on", async (issuer) => {
    expect(thrownBy(await optionsWith({ issuer, allowInsecureLoopback: true }))?.message).toMatch(
      /^createProvider: issuer must be an https URL, or http on a loopback host/,
    );
  });

  it("throws TypeError for an http endpoint off the loopback host even when on", async () => {
    const options = await optionsWith({
      issuer: LOOPBACK_ISSUER,
      allowInsecureLoopback: true,
      endpoints: { token: "http://op.example/token" },
    });

    expect(thrownBy(options)?.message).toMatch(/^createProvider: endpoints\.token must be an https URL/);
  });

  it.each(["http://127.1:3000", "http://LOCALHOST:3000", "http://localhost:80"])(
    "throws TypeError for the loopback issuer %s, which the URL parser rewrites",
    async (issuer) => {
      expect(thrownBy(await optionsWith({ issuer, allowInsecureLoopback: true }))?.message).toMatch(
        /^createProvider: issuer /,
      );
    },
  );

  it.each([["true"], [1], [null]])("throws TypeError when allowInsecureLoopback is %j", async (value) => {
    const options = await optionsWith({ allowInsecureLoopback: value as unknown as boolean });

    expect(thrownBy(options)?.message).toBe("createProvider: allowInsecureLoopback must be a boolean");
  });

  it("accepts false as the default", async () => {
    expect(thrownBy(await optionsWith({ allowInsecureLoopback: false }))).toBeUndefined();
  });
});

describe("createProvider metadata", () => {
  it("merges extra members into discovery after the computed ones", async () => {
    const extra = {
      acr_values_supported: ["urn:example:loa:1", "urn:example:loa:2"],
      ui_locales_supported: ["en", "pt-BR"],
      op_policy_uri: "https://sso.example/policy",
      service_documentation: "https://sso.example/docs",
    };
    const provider = createProvider(await optionsWith({ metadata: extra }));

    const body = (await (await provider.handle(new Request(DISCOVERY)))?.json()) as Record<string, unknown>;

    expect(body).toMatchObject({ issuer: ISSUER, ...extra });
    expect(Object.keys(body).slice(-4)).toEqual(Object.keys(extra));
  });

  it("keeps a deep-frozen copy, so a later change to the option does not reach discovery", async () => {
    const locales = ["en"];
    const nested = { region: { name: "eu" } };
    const provider = createProvider(
      await optionsWith({
        metadata: { ui_locales_supported: locales, nested },
      }),
    );
    locales.push("fr");
    nested.region.name = "us";

    expect(provider.metadata.ui_locales_supported).toEqual(["en"]);
    expect(provider.metadata.nested).toEqual({ region: { name: "eu" } });
    expect(Object.isFrozen(provider.metadata.ui_locales_supported)).toBe(true);
  });

  it("keeps a member named __proto__ as a plain member", async () => {
    const metadata = JSON.parse('{"__proto__": {"polluted": true}}') as Record<string, unknown>;
    const provider = createProvider(await optionsWith({ metadata }));

    expect(Object.hasOwn(provider.metadata, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    "issuer",
    "response_modes_supported",
    "response_types_supported",
    "claims_supported",
    "token_endpoint_auth_signing_alg_values_supported",
    "jwks_uri",
    "claims_parameter_supported",
  ])("throws TypeError for %s, which the provider computes", async (member) => {
    expect(thrownBy(await optionsWith({ metadata: { [member]: "x" } }))?.message).toBe(
      `createProvider: metadata.${member} is a member the provider computes`,
    );
  });

  it.each([
    "token_endpoint_auth_signing_alg_values_supported",
    "revocation_endpoint_auth_signing_alg_values_supported",
  ])("throws TypeError for %s even when narrowed auth methods leave it out", async (member) => {
    const metadata = {
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
      revocation_endpoint_auth_methods_supported: ["client_secret_basic"],
      [member]: ["HS256"],
    };

    expect(thrownBy(await optionsWith({ metadata }))?.message).toBe(
      `createProvider: metadata.${member} is a member the provider computes`,
    );
  });

  const NARROWABLE = [
    "grant_types_supported",
    "token_endpoint_auth_methods_supported",
    "revocation_endpoint_auth_methods_supported",
    "scopes_supported",
    "prompt_values_supported",
  ];

  it.each(
    NARROWABLE.flatMap((member) =>
      [
        ["a string", "x"],
        ["an object", { a: "x" }],
        ["an empty array", []],
        ["a non-string entry", [1]],
        ["a repeated entry", ["openid", "openid"]],
      ].map(([label, value]) => [member, label, value] as const),
    ),
  )("throws TypeError for %s as %s", async (member, _label, value) => {
    expect(thrownBy(await optionsWith({ metadata: { [member]: value } }))?.message).toBe(
      `createProvider: metadata.${member} must be a non-empty array of distinct strings`,
    );
  });

  it.each([
    ["grant_types_supported", ["authorization_code", "implicit"]],
    ["token_endpoint_auth_methods_supported", ["tls_client_auth"]],
    ["revocation_endpoint_auth_methods_supported", ["none", "self_signed_tls_client_auth"]],
    ["scopes_supported", ["openid", "read:orders"]],
    ["prompt_values_supported", ["login", "unknown"]],
  ])("throws TypeError for %s naming a value the provider does not compute", async (member, value) => {
    expect(thrownBy(await optionsWith({ metadata: { [member]: value } }))?.message).toBe(
      `createProvider: metadata.${member} must list only values the provider computes for it`,
    );
  });

  it("accepts a scope the scopes option adds", async () => {
    const options = await optionsWith({
      scopes: { "read:orders": [] },
      metadata: { scopes_supported: ["openid", "read:orders"] },
    });

    expect(createProvider(options).metadata.scopes_supported).toEqual(["openid", "read:orders"]);
  });

  it.each([
    ["grant_types_supported", ["refresh_token"], "authorization_code"],
    ["scopes_supported", ["profile"], "openid"],
  ])("throws TypeError for %s leaving out its required value", async (member, value, required) => {
    expect(thrownBy(await optionsWith({ metadata: { [member]: value } }))?.message).toBe(
      `createProvider: metadata.${member} must include ${required}`,
    );
  });

  class Policy {
    readonly uri = "https://sso.example/policy";
  }

  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;

  it.each([
    ["not an object", "x"],
    ["an array", []],
    ["undefined", { a: undefined }],
    ["a function", { a: () => 1 }],
    ["NaN", { a: Number.NaN }],
    ["Infinity", { a: [Infinity] }],
    ["a bigint", { a: 1n }],
    ["a Date", { a: new Date(0) }],
    ["a class instance", { a: new Policy() }],
    ["a lone surrogate", { a: "\uD800" }],
    ["a lone surrogate in a member name", { "a\uD800": "x" }],
    ["a lone surrogate in a nested member name", { a: { "\uDC00": "x" } }],
    ["a sparse array", { a: Object.assign([], { 1: "x" }) }],
    ["an empty name", { "": "x" }],
    ["a cycle", { a: cyclic }],
    ["too deep a value", { a: JSON.parse(`${"[".repeat(40)}${"]".repeat(40)}`) as unknown }],
    ["too large a value", { a: "x".repeat(20_000) }],
  ])("throws TypeError naming metadata for %s", async (_label, metadata) => {
    const thrown = thrownBy(await optionsWith({ metadata: metadata as ProviderOptions["metadata"] }));

    expect(thrown?.message).toMatch(/^createProvider: metadata/);
  });

  it("accepts null, booleans, numbers, strings, arrays and plain objects", async () => {
    const metadata = {
      a: null,
      b: true,
      c: 1.5,
      d: "text",
      e: [1, "two", { three: [null] }],
      f: Object.create(null),
    };

    expect(thrownBy(await optionsWith({ metadata }))).toBeUndefined();
  });
});

describe("provider.checkClient", () => {
  const form = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    clientId: "dashboard-app",
    redirectUris: ["https://app.example.com/cb"],
    scopes: ["openid"],
    auth: { method: "none" },
    ...overrides,
  });

  it("shouldAcceptARecordAndFillInItsDefaults", async () => {
    const provider = createProvider(await optionsWith());

    expect(provider.checkClient(form({ idTokenSigningAlg: "ES256" }))).toEqual({
      ok: true,
      value: { ...form({ idTokenSigningAlg: "ES256" }), grantTypes: ["authorization_code"], requirePkce: true },
    });
  });

  it("shouldPointAtARedirectUriWithAFragment", async () => {
    const provider = createProvider(await optionsWith());

    expect(provider.checkClient(form({ redirectUris: ["https://app.example.com/cb#x"] }))).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path: ["redirectUris", 0] }] },
    });
  });

  it("shouldRefuseAnIdTokenSigningAlgTheProviderHasNoKeyFor", async () => {
    const provider = createProvider(await optionsWith());

    expect(provider.checkClient(form({ idTokenSigningAlg: "RS256" }))).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path: ["idTokenSigningAlg"] }] },
    });
  });

  it("shouldNotFreezeTheInput", async () => {
    const provider = createProvider(await optionsWith());
    const record = form();

    provider.checkClient(record);

    expect([record, record.redirectUris, record.scopes, record.auth].some((value) => Object.isFrozen(value))).toBe(
      false,
    );
  });
});
