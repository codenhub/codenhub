import { describe, expect, it } from "vitest";

import { checkClient, checkClientRecord, findClientRecord, lifetimesOf } from "./client-record";
import type { ClientRecord } from "./types";

const PROVIDER = { publicKeys: [{ alg: "ES256" }, { alg: "RS256" }], allowInsecureLoopback: false };

const valid = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId: "client-a",
  redirectUris: ["https://app.example/callback"],
  scopes: ["openid"],
  auth: { method: "none" },
  ...overrides,
});

describe("checkClientRecord", () => {
  it("shouldAcceptAValidRecord", () => {
    const record = valid() as unknown as ClientRecord;

    expect(checkClientRecord(record, "client-a", PROVIDER)).toEqual({
      ...record,
      grantTypes: ["authorization_code"],
      requirePkce: true,
    });
  });

  it.each([[["https://api.example"]], [["urn:example:data", "https://api.example/v1?tenant=a"]], [[]]])(
    "shouldAcceptResourcesOfAbsoluteUris_%#",
    (resources) => {
      expect(() => checkClientRecord(valid({ resources }), "client-a", PROVIDER)).not.toThrow();
    },
  );

  it.each([
    ["a resource with a fragment", ["https://api.example#x"]],
    ["a resource with an empty fragment", ["https://api.example#"]],
    ["a relative resource", ["/api"]],
    ["an empty resource", [""]],
    ["a resource with a space", ["https://api.example/a b"]],
    ["a resource with a backslash", ["https://api.example\\evil"]],
    ["a non-ASCII resource", ["https://api.exämple"]],
    ["a special scheme without //", ["https:api.example"]],
    ["an empty authority", ["https:///api.example"]],
    ["an empty authority in another case", ["HTTPS:///api.example"]],
    ["a non-string resource", [42]],
    ["a string instead of a list", "https://api.example"],
  ])("shouldRejectResourcesWith_%s", (_, resources) => {
    expect(() => checkClientRecord(valid({ resources }), "client-a", PROVIDER)).toThrow(
      "OidcStore.findClient: a client record must list resources, when present, as absolute URIs of visible ASCII without a fragment or a backslash, with an authority after // for a special scheme such as https",
    );
  });

  it("shouldRejectARecordWithAnotherClientId", () => {
    expect(() => checkClientRecord(valid({ clientId: "client-b" }), "client-a", PROVIDER)).toThrow(TypeError);
  });

  it.each([undefined, null, "client-a", 42])("shouldRejectANonObjectRecord_%s", (record) => {
    expect(() => checkClientRecord(record, "client-a", PROVIDER)).toThrow(TypeError);
  });

  it("shouldRejectAnEmptyRedirectUriList", () => {
    expect(() => checkClientRecord(valid({ redirectUris: [] }), "client-a", PROVIDER)).toThrow(TypeError);
  });

  it("shouldRejectARedirectUriWithAFragment", () => {
    expect(() =>
      checkClientRecord(valid({ redirectUris: ["https://app.example/cb#x"] }), "client-a", PROVIDER),
    ).toThrow(TypeError);
  });

  it("shouldRejectAJavascriptRedirectUriAndNameTheForbiddenSchemes", () => {
    const attempt = () => checkClientRecord(valid({ redirectUris: ["javascript:alert(1)"] }), "client-a", PROVIDER);

    expect(attempt).toThrow(TypeError);
    expect(attempt).toThrow("not javascript:, data:, vbscript: or file:");
  });

  it("shouldRejectARedirectUriWithALoneSurrogate", () => {
    const attempt = () =>
      checkClientRecord(valid({ redirectUris: ["https://app.example/cb\uD800"] }), "client-a", PROVIDER);

    expect(attempt).toThrow(TypeError);
    expect(attempt).toThrow("of visible ASCII");
  });

  it("shouldRejectARecordWithoutOpenidScope", () => {
    expect(() => checkClientRecord(valid({ scopes: ["email"] }), "client-a", PROVIDER)).toThrow(TypeError);
  });

  describe("grantTypes", () => {
    const machine = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
      valid({
        redirectUris: [],
        scopes: ["orders:read"],
        auth: { method: "client_secret_basic", secretHashes: ["hash"] },
        grantTypes: ["client_credentials"],
        ...overrides,
      });

    it("shouldAcceptAClientCredentialsClientWithNoRedirectUriAndNoOpenid", () => {
      expect(checkClientRecord(machine(), "client-a", PROVIDER).grantTypes).toEqual(["client_credentials"]);
    });

    it("shouldAcceptBothGrants", () => {
      const record = valid({
        auth: { method: "client_secret_basic", secretHashes: ["hash"] },
        grantTypes: ["authorization_code", "client_credentials"],
      });

      expect(checkClientRecord(record, "client-a", PROVIDER).grantTypes).toEqual([
        "authorization_code",
        "client_credentials",
      ]);
    });

    it("shouldStillRequireARedirectUriForAuthorizationCode", () => {
      expect(() =>
        checkClientRecord(
          machine({ grantTypes: ["authorization_code", "client_credentials"], scopes: ["openid"] }),
          "client-a",
          PROVIDER,
        ),
      ).toThrow("at least one for authorization_code");
    });

    it("shouldStillRequireOpenidForAuthorizationCodeWhenRedirectUrisArePresent", () => {
      expect(() =>
        checkClientRecord(
          machine({
            grantTypes: ["authorization_code", "client_credentials"],
            redirectUris: ["https://app.example/callback"],
          }),
          "client-a",
          PROVIDER,
        ),
      ).toThrow("including openid for authorization_code");
    });

    it("shouldRejectClientCredentialsForAPublicClient", () => {
      expect(() => checkClientRecord(machine({ auth: { method: "none" } }), "client-a", PROVIDER)).toThrow(
        "must not allow client_credentials to a client whose auth.method is none",
      );
    });

    it.each([
      ["an empty list", []],
      ["an unknown grant", ["password"]],
      ["the refresh grant, which comes with authorization_code", ["authorization_code", "refresh_token"]],
      ["a repeat", ["client_credentials", "client_credentials"]],
      ["a non-array", "client_credentials"],
    ])("shouldRejectGrantTypesWith%s", (_name, grantTypes) => {
      expect(() => checkClientRecord(machine({ grantTypes }), "client-a", PROVIDER)).toThrow("grantTypes");
    });
  });

  describe("requirePkce", () => {
    const confidential = { method: "client_secret_basic", secretHashes: ["hash"] };

    it.each([
      ["a public client by default", {}, true],
      ["a confidential client by default", { auth: confidential }, true],
      ["a public client that asks for it", { requirePkce: true }, true],
      ["a confidential client that turns it off", { auth: confidential, requirePkce: false }, false],
    ])("shouldResolve%s", (_name, overrides, expected) => {
      expect(checkClientRecord(valid(overrides), "client-a", PROVIDER).requirePkce).toBe(expected);
    });

    it("shouldRejectTurningItOffForAPublicClient", () => {
      const attempt = () => checkClientRecord(valid({ requirePkce: false }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow("requirePkce");
    });

    it.each([
      ["a string", "false"],
      ["a number", 0],
      ["null", null],
    ])("shouldRejectRequirePkceAs%s", (_name, requirePkce) => {
      expect(() => checkClientRecord(valid({ auth: confidential, requirePkce }), "client-a", PROVIDER)).toThrow(
        "requirePkce",
      );
    });
  });

  describe("backchannelLogout", () => {
    const URI = "https://app.example/backchannel-logout";

    it.each([
      ["a uri alone", { uri: URI }],
      ["a uri that needs the session", { uri: URI, sessionRequired: true }],
      ["a uri that does not need it", { uri: URI, sessionRequired: false }],
      ["a uri with a port and a query", { uri: "https://app.example:8443/logout?tenant=a" }],
    ])("shouldAccept%s", (_name, backchannelLogout) => {
      expect(checkClientRecord(valid({ backchannelLogout }), "client-a", PROVIDER).backchannelLogout).toEqual(
        backchannelLogout,
      );
    });

    it("shouldAcceptARecordWithoutIt", () => {
      expect(checkClientRecord(valid(), "client-a", PROVIDER)).not.toHaveProperty("backchannelLogout");
    });

    it.each([
      ["a string", "https://app.example/logout"],
      ["null", null],
      ["an array", [URI]],
      ["a number", 1],
      ["an object without a uri", {}],
      ["an empty uri", { uri: "" }],
      ["a uri that is not a string", { uri: 42 }],
      ["a relative uri", { uri: "/logout" }],
      ["a plain http uri", { uri: "http://app.example/logout" }],
      ["a custom scheme uri", { uri: "com.example.app:/logout" }],
      ["a uri with a fragment", { uri: `${URI}#x` }],
      ["a uri with an empty fragment", { uri: `${URI}#` }],
      ["a uri with credentials", { uri: "https://user:pass@app.example/logout" }],
      ["a uri with a space", { uri: "https://app.example/log out" }],
      ["a uri with a backslash", { uri: "https://app.example\\evil.example/logout" }],
      ["a uri with a non-ASCII character", { uri: "https://app.example/saída" }],
      ["a sessionRequired string", { uri: URI, sessionRequired: "true" }],
      ["a sessionRequired null", { uri: URI, sessionRequired: null }],
      ["a sessionRequired number", { uri: URI, sessionRequired: 1 }],
    ])("shouldReject%s", (_name, backchannelLogout) => {
      const attempt = () => checkClientRecord(valid({ backchannelLogout }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow("backchannelLogout");
    });

    it.each([
      ["a misspelt sessionRequired", { uri: URI, sessionRequried: true }, "backchannelLogout.sessionRequried"],
      ["a member set to undefined", { uri: URI, extra: undefined }, "backchannelLogout.extra"],
    ])("shouldRejectAnUnknownMember_%s", (_name, backchannelLogout, path) => {
      const attempt = () => checkClientRecord(valid({ backchannelLogout }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow(path);
    });

    it("shouldNotEchoTheUriInTheError", () => {
      const attempt = () =>
        checkClientRecord(valid({ backchannelLogout: { uri: "http://secret.example/logout" } }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).not.toThrow("secret.example");
    });

    describe("with allowInsecureLoopback", () => {
      const LOOPBACK = { ...PROVIDER, allowInsecureLoopback: true };

      it.each(["http://localhost:4000/logout", "http://127.0.0.1:4000/logout", "http://[::1]:4000/logout", URI])(
        "shouldAccept %s",
        (uri) => {
          expect(
            checkClientRecord(valid({ backchannelLogout: { uri } }), "client-a", LOOPBACK).backchannelLogout,
          ).toEqual({ uri });
        },
      );

      it.each(["http://app.example/logout", "http://app.localhost:4000/logout", "http://10.0.0.1/logout"])(
        "shouldReject %s",
        (uri) => {
          expect(() => checkClientRecord(valid({ backchannelLogout: { uri } }), "client-a", LOOPBACK)).toThrow(
            "backchannelLogout",
          );
        },
      );

      it("shouldRejectALoopbackHttpUriWhenOff", () => {
        const attempt = () =>
          checkClientRecord(
            valid({ backchannelLogout: { uri: "http://localhost:4000/logout" } }),
            "client-a",
            PROVIDER,
          );

        expect(attempt).toThrow(
          "OidcStore.findClient: a client record must give backchannelLogout, when present, as an object with a uri that is an absolute https URL, or http on a loopback host with allowInsecureLoopback, of visible ASCII without fragment or credentials, and a boolean sessionRequired when given",
        );
      });
    });
  });

  describe("idTokenClaims", () => {
    it.each([true, false])("shouldAcceptABoolean_%s", (idTokenClaims) => {
      expect(checkClientRecord(valid({ idTokenClaims }), "client-a", PROVIDER).idTokenClaims).toBe(idTokenClaims);
    });

    it("shouldLeaveItAbsentWhenTheRecordHasNone", () => {
      expect(checkClientRecord(valid(), "client-a", PROVIDER)).not.toHaveProperty("idTokenClaims");
    });

    it.each([
      ["a string", "true"],
      ["a number", 1],
      ["null", null],
    ])("shouldRejectIdTokenClaimsAs%s", (_name, idTokenClaims) => {
      const attempt = () => checkClientRecord(valid({ idTokenClaims }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow("idTokenClaims");
    });
  });

  describe("idTokenSigningAlg", () => {
    it.each(["ES256", "RS256"])("shouldAcceptAnAlgorithmASigningKeyHas_%s", (idTokenSigningAlg) => {
      expect(checkClientRecord(valid({ idTokenSigningAlg }), "client-a", PROVIDER).idTokenSigningAlg).toBe(
        idTokenSigningAlg,
      );
    });

    it("shouldAcceptARecordWithoutIt", () => {
      expect(checkClientRecord(valid(), "client-a", PROVIDER).idTokenSigningAlg).toBeUndefined();
    });

    it.each([
      ["an algorithm no signing key has", "PS256"],
      ["a symmetric algorithm", "HS256"],
      ["none", "none"],
      ["a lowercase name", "rs256"],
      ["an inherited object member", "toString"],
      ["a non-string", 256],
      ["an empty string", ""],
    ])("shouldRejectAnIdTokenSigningAlgOf%s", (_name, idTokenSigningAlg) => {
      const attempt = () => checkClientRecord(valid({ idTokenSigningAlg }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow("idTokenSigningAlg");
    });
  });

  it("shouldRejectAnUnsupportedAuthMethod", () => {
    expect(() => checkClientRecord(valid({ auth: { method: "tls_client_auth" } }), "client-a", PROVIDER)).toThrow(
      TypeError,
    );
  });

  it.each([
    ["missing", undefined],
    ["an empty list", []],
    ["an empty entry", ["hash", ""]],
    ["a non-string entry", ["hash", 42]],
    ["a single string, as the old secretHash member held", "hash"],
  ])("shouldRejectClientSecretBasicWithSecretHashes%s", (_name, secretHashes) => {
    const attempt = () =>
      checkClientRecord(valid({ auth: { method: "client_secret_basic", secretHashes } }), "client-a", PROVIDER);

    expect(attempt).toThrow(TypeError);
    expect(attempt).toThrow("auth.secretHashes");
  });

  it("shouldAcceptSeveralSecretHashes", () => {
    expect(() =>
      checkClientRecord(
        valid({ auth: { method: "client_secret_basic", secretHashes: ["old", "new"] } }),
        "client-a",
        PROVIDER,
      ),
    ).not.toThrow();
  });

  it("shouldRejectClientSecretPostWithoutSecretHash", () => {
    expect(() => checkClientRecord(valid({ auth: { method: "client_secret_post" } }), "client-a", PROVIDER)).toThrow(
      TypeError,
    );
  });

  it("shouldAcceptClientSecretPostWithASecretHash", () => {
    expect(() =>
      checkClientRecord(
        valid({ auth: { method: "client_secret_post", secretHashes: ["hash"] } }),
        "client-a",
        PROVIDER,
      ),
    ).not.toThrow();
  });

  it("shouldRejectClientSecretJwtWithoutKey", () => {
    expect(() => checkClientRecord(valid({ auth: { method: "client_secret_jwt" } }), "client-a", PROVIDER)).toThrow(
      TypeError,
    );
  });

  it.each([
    ["a single key instead of a list", { key: { kind: "secret" } }],
    ["an empty list", { keys: [] }],
    ["a public key in the list", { keys: [{ kind: "secret" }, { kind: "public" }] }],
    ["a null entry", { keys: [null] }],
  ])("shouldRejectClientSecretJwtWith %s", (_name, auth) => {
    expect(() =>
      checkClientRecord(valid({ auth: { method: "client_secret_jwt", ...auth } }), "client-a", PROVIDER),
    ).toThrow(
      expect.objectContaining({
        name: "TypeError",
        message: expect.stringContaining("non-empty auth.keys list of secret keys for client_secret_jwt"),
      }),
    );
  });

  it("shouldAcceptClientSecretJwtWithSeveralSecretKeys", () => {
    expect(() =>
      checkClientRecord(
        valid({ auth: { method: "client_secret_jwt", keys: [{ kind: "secret" }, { kind: "secret" }] } }),
        "client-a",
        PROVIDER,
      ),
    ).not.toThrow();
  });

  it("shouldRejectPrivateKeyJwtWithKeysLackingSelect", () => {
    expect(() =>
      checkClientRecord(valid({ auth: { method: "private_key_jwt", keys: {} } }), "client-a", PROVIDER),
    ).toThrow(TypeError);
  });

  describe("ttl", () => {
    it("shouldAcceptEveryLifetimeAtItsBounds", () => {
      const low = { code: 1, accessToken: 60, idToken: 60, refreshToken: 60 };
      const high = { code: 600, accessToken: 86_400, idToken: 86_400, refreshToken: 31_536_000 };

      expect(() => checkClientRecord(valid({ ttl: low }), "client-a", PROVIDER)).not.toThrow();
      expect(() => checkClientRecord(valid({ ttl: high }), "client-a", PROVIDER)).not.toThrow();
    });

    it("shouldAcceptAnEmptyTtlAndKeepIt", () => {
      expect(checkClientRecord(valid({ ttl: {} }), "client-a", PROVIDER).ttl).toEqual({});
    });

    it.each([
      ["code", 0],
      ["code", 601],
      ["accessToken", 59],
      ["accessToken", 86_401],
      ["idToken", 59],
      ["idToken", 86_401],
      ["refreshToken", 59],
      ["refreshToken", 31_536_001],
      ["code", 1.5],
      ["accessToken", Number.NaN],
      ["idToken", "600"],
      ["refreshToken", null],
    ])("shouldRejectTtl_%s_of_%s", (name, value) => {
      const attempt = () => checkClientRecord(valid({ ttl: { [name as string]: value } }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow(`ttl.${name}`);
    });

    it.each([
      ["a string", "600"],
      ["null", null],
      ["an array", [60]],
      ["a number", 60],
    ])("shouldRejectTtlThatIs%s", (_name, ttl) => {
      expect(() => checkClientRecord(valid({ ttl }), "client-a", PROVIDER)).toThrow(TypeError);
    });

    it.each([
      ["a misspelt lifetime", { acessToken: 60 }, "ttl.acessToken"],
      ["a lifetime the client cannot set", { interaction: 600 }, "ttl.interaction"],
      ["a member set to undefined", { accessToken: 60, extra: undefined }, "ttl.extra"],
    ])("shouldRejectAnUnknownMember_%s", (_name, ttl, path) => {
      const attempt = () => checkClientRecord(valid({ ttl }), "client-a", PROVIDER);

      expect(attempt).toThrow(TypeError);
      expect(attempt).toThrow(path);
    });

    it("shouldCutALongUnknownMemberName", () => {
      const attempt = () => checkClientRecord(valid({ ttl: { ["x".repeat(200)]: 60 } }), "client-a", PROVIDER);

      expect(attempt).toThrow(`ttl.${"x".repeat(64)}...`);
      expect(attempt).not.toThrow("x".repeat(65));
    });

    it("shouldStillAcceptAStoreOwnMemberOnTheRecord", () => {
      expect(() =>
        checkClientRecord({ ...valid({ ttl: { accessToken: 60 } }), insertedAt: 1 }, "client-a", PROVIDER),
      ).not.toThrow();
    });

    it("shouldNotNameTheRejectedValue", () => {
      expect(() => checkClientRecord(valid({ ttl: { accessToken: 12_345_678 } }), "client-a", PROVIDER)).toThrow(
        /^(?!.*12345678)/,
      );
    });
  });
});

describe("checkClient", () => {
  const REDIRECT_URIS =
    "must list redirect URIs, at least one for authorization_code, each absolute, of visible ASCII, without fragment or credentials, and not javascript:, data:, vbscript: or file:";
  const SCOPES = "must list scopes, including openid for authorization_code";
  const GRANT_TYPES = "must list grantTypes as authorization_code or client_credentials, at least one, without repeats";
  const AUTH_METHOD = "must have an auth.method this provider supports";
  const SECRET_HASHES = "must carry a non-empty auth.secretHashes list of non-empty strings for a client secret method";
  const SECRET_KEYS = "must carry a non-empty auth.keys list of secret keys for client_secret_jwt";
  const POST_LOGOUT = "must list postLogoutRedirectUris, when present, by the rules of redirectUris";
  const RESOURCES =
    "must list resources, when present, as absolute URIs of visible ASCII without a fragment or a backslash, with an authority after // for a special scheme such as https";
  const BACKCHANNEL =
    "must give backchannelLogout, when present, as an object with a uri that is an absolute https URL, or http on a loopback host with allowInsecureLoopback, of visible ASCII without fragment or credentials, and a boolean sessionRequired when given";
  const machine = (overrides: Record<string, unknown> = {}) =>
    valid({ grantTypes: ["client_credentials"], redirectUris: [], scopes: [], ...overrides });
  const URI = "https://app.example/logout";

  // Each rule in the order it is checked: the path checkClient reports and the requirement checkClientRecord throws.
  it.each<[string, unknown, readonly (string | number)[], string]>([
    ["a record that is not an object", "client-a", [], "must be an object whose clientId is the one looked up"],
    ["null", null, [], "must be an object whose clientId is the one looked up"],
    ["grantTypes that is not a list", valid({ grantTypes: "authorization_code" }), ["grantTypes"], GRANT_TYPES],
    ["empty grantTypes", valid({ grantTypes: [] }), ["grantTypes"], GRANT_TYPES],
    ["an unknown grant", valid({ grantTypes: ["authorization_code", "password"] }), ["grantTypes", 1], GRANT_TYPES],
    [
      "a hole in grantTypes",
      valid({ grantTypes: Object.assign(["authorization_code"], { length: 2 }) }),
      ["grantTypes", 1],
      GRANT_TYPES,
    ],
    [
      "a repeated grant",
      valid({ grantTypes: ["client_credentials", "authorization_code", "client_credentials"] }),
      ["grantTypes", 2],
      GRANT_TYPES,
    ],
    [
      "redirectUris that is not a list",
      valid({ redirectUris: "https://app.example/cb" }),
      ["redirectUris"],
      REDIRECT_URIS,
    ],
    ["no redirect URI for authorization_code", valid({ redirectUris: [] }), ["redirectUris"], REDIRECT_URIS],
    [
      "a redirect URI with a fragment",
      valid({ redirectUris: ["https://app.example/cb", "https://app.example.com/cb#x"] }),
      ["redirectUris", 1],
      REDIRECT_URIS,
    ],
    ["an empty redirect URI", valid({ redirectUris: [""] }), ["redirectUris", 0], REDIRECT_URIS],
    ["a redirect URI that is not a string", valid({ redirectUris: [42] }), ["redirectUris", 0], REDIRECT_URIS],
    ["scopes that is not a list", valid({ scopes: "openid" }), ["scopes"], SCOPES],
    ["an empty scope", valid({ scopes: ["openid", ""] }), ["scopes", 1], SCOPES],
    ["no openid for authorization_code", valid({ scopes: ["profile"] }), ["scopes"], SCOPES],
    ["auth that is not an object", valid({ auth: "none" }), ["auth"], AUTH_METHOD],
    ["an unknown auth.method", valid({ auth: { method: "tls_client_auth" } }), ["auth", "method"], AUTH_METHOD],
    ["no secretHashes", machine({ auth: { method: "client_secret_basic" } }), ["auth", "secretHashes"], SECRET_HASHES],
    [
      "empty secretHashes",
      machine({ auth: { method: "client_secret_post", secretHashes: [] } }),
      ["auth", "secretHashes"],
      SECRET_HASHES,
    ],
    [
      "an empty secret hash",
      machine({ auth: { method: "client_secret_basic", secretHashes: ["h", ""] } }),
      ["auth", "secretHashes", 1],
      SECRET_HASHES,
    ],
    ["no secret keys", machine({ auth: { method: "client_secret_jwt", keys: [] } }), ["auth", "keys"], SECRET_KEYS],
    [
      "a key that is not a secret key",
      machine({ auth: { method: "client_secret_jwt", keys: [{ kind: "secret" }, { kind: "public" }] } }),
      ["auth", "keys", 1],
      SECRET_KEYS,
    ],
    [
      "a key set without select",
      machine({ auth: { method: "private_key_jwt", keys: {} } }),
      ["auth", "keys"],
      "must carry an auth.keys key set for private_key_jwt",
    ],
    [
      "postLogoutRedirectUris that is not a list",
      valid({ postLogoutRedirectUris: "https://app.example/" }),
      ["postLogoutRedirectUris"],
      POST_LOGOUT,
    ],
    [
      "a post-logout URI with a fragment",
      valid({ postLogoutRedirectUris: ["https://app.example/bye#x"] }),
      ["postLogoutRedirectUris", 0],
      POST_LOGOUT,
    ],
    [
      "client_credentials for a public client",
      valid({ grantTypes: ["authorization_code", "client_credentials"] }),
      ["grantTypes", 1],
      "must not allow client_credentials to a client whose auth.method is none",
    ],
    ["a ttl that is not an object", valid({ ttl: [] }), ["ttl"], "must give ttl, when present, as an object"],
    [
      "an unknown ttl member",
      valid({ ttl: { acessToken: 60 } }),
      ["ttl", "acessToken"],
      "must not have ttl.acessToken, which the provider does not read",
    ],
    [
      "a lifetime out of range",
      valid({ ttl: { accessToken: 0 } }),
      ["ttl", "accessToken"],
      "must give ttl.accessToken, when present, as",
    ],
    [
      "an idTokenSigningAlg without a key",
      valid({ idTokenSigningAlg: "PS256" }),
      ["idTokenSigningAlg"],
      "must name, as idTokenSigningAlg, the algorithm of one of the provider's signing keys",
    ],
    [
      "a requirePkce that is not a boolean",
      valid({ requirePkce: "false" }),
      ["requirePkce"],
      "must give requirePkce, when present, as a boolean",
    ],
    [
      "an idTokenClaims that is not a boolean",
      valid({ idTokenClaims: 1 }),
      ["idTokenClaims"],
      "must give idTokenClaims, when present, as a boolean",
    ],
    [
      "PKCE turned off for a public client",
      valid({ requirePkce: false }),
      ["requirePkce"],
      "must not turn requirePkce off for a client whose auth.method is none",
    ],
    ["resources that is not a list", valid({ resources: "https://api.example" }), ["resources"], RESOURCES],
    [
      "a resource with a fragment",
      valid({ resources: ["https://api.example", "https://api.example#x"] }),
      ["resources", 1],
      RESOURCES,
    ],
    [
      "a backchannelLogout that is not an object",
      valid({ backchannelLogout: URI }),
      ["backchannelLogout"],
      BACKCHANNEL,
    ],
    [
      "a backchannel URI that is not https",
      valid({ backchannelLogout: { uri: "http://app.example/logout" } }),
      ["backchannelLogout", "uri"],
      BACKCHANNEL,
    ],
    [
      "a sessionRequired that is not a boolean",
      valid({ backchannelLogout: { uri: URI, sessionRequired: "true" } }),
      ["backchannelLogout", "sessionRequired"],
      BACKCHANNEL,
    ],
    [
      "an unknown backchannelLogout member",
      valid({ backchannelLogout: { uri: URI, extra: 1 } }),
      ["backchannelLogout", "extra"],
      "must not have backchannelLogout.extra, which the provider does not read",
    ],
  ])("shouldAgreeWithCheckClientRecordOn_%s", (_name, record, path, requirement) => {
    expect(checkClient(record, PROVIDER)).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path }] },
    });
    expect(() => checkClientRecord(record, "client-a", PROVIDER)).toThrow(
      `OidcStore.findClient: a client record ${requirement}`,
    );
  });

  it.each([
    ["absent", undefined],
    ["empty", ""],
    ["not a string", 42],
  ])("shouldRequireANonEmptyClientId_%s", (_name, clientId) => {
    expect(checkClient(valid({ clientId }), PROVIDER)).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path: ["clientId"] }] },
    });
  });

  it("shouldReportTheFirstBrokenRuleOnly", () => {
    const record = valid({ redirectUris: ["https://app.example/cb#x"], scopes: "openid" });

    expect(checkClient(record, PROVIDER)).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path: ["redirectUris", 0] }] },
    });
  });

  it("shouldReturnTheRecordWithItsDefaultsFilledIn", () => {
    expect(checkClient(valid(), PROVIDER)).toEqual({
      ok: true,
      value: { ...valid(), grantTypes: ["authorization_code"], requirePkce: true },
    });
  });

  it("shouldKeepEveryMemberTheProviderReads", () => {
    const record = valid({
      scopes: ["openid", "profile"],
      grantTypes: ["authorization_code"],
      postLogoutRedirectUris: ["https://app.example/bye"],
      ttl: { accessToken: 60 },
      idTokenSigningAlg: "RS256",
      requirePkce: true,
      backchannelLogout: { uri: URI, sessionRequired: true },
      idTokenClaims: true,
      resources: ["https://api.example"],
    });

    expect(checkClient(record, PROVIDER)).toEqual({ ok: true, value: record });
  });

  it("shouldLeaveOutMembersTheProviderDoesNotRead", () => {
    const result = checkClient({ ...valid({ auth: { method: "none", note: "x" } }), ownerId: "u-1" }, PROVIDER);

    expect(result).toEqual({
      ok: true,
      value: { ...valid(), grantTypes: ["authorization_code"], requirePkce: true },
    });
  });

  it("shouldHoldABackchannelLogoutUriToTheProvidersLoopbackRule", () => {
    const record = valid({ backchannelLogout: { uri: "http://localhost:4000/backchannel" } });

    expect(checkClient(record, PROVIDER)).toEqual({
      ok: false,
      error: { issues: [{ code: "invalid_client_record", path: ["backchannelLogout", "uri"] }] },
    });
    expect(checkClient(record, { ...PROVIDER, allowInsecureLoopback: true }).ok).toBe(true);
  });

  it("shouldFreezeTheResultButNotTheInput", () => {
    const secretHashes = ["h"];
    const record = machine({
      auth: { method: "client_secret_basic", secretHashes },
      scopes: ["read"],
      postLogoutRedirectUris: ["https://app.example/bye"],
      ttl: { accessToken: 60 },
      backchannelLogout: { uri: URI },
      resources: ["https://api.example"],
    });

    const result = checkClient(record, PROVIDER);

    expect(result.ok && Object.isFrozen(result.value.auth)).toBe(true);
    const containers = [record, secretHashes, ...Object.values(record).filter((member) => typeof member === "object")];
    expect(containers.filter((container) => Object.isFrozen(container))).toEqual([]);
  });

  it("shouldLeaveAKeySetTheAppWroteUnfrozen", () => {
    const keys = { cache: { hits: 0 }, select: async () => [] };
    const secret = { kind: "secret", state: { uses: 0 } };

    const signed = checkClient(machine({ auth: { method: "private_key_jwt", keys } }), PROVIDER);
    const shared = checkClient(machine({ auth: { method: "client_secret_jwt", keys: [secret] } }), PROVIDER);

    expect(signed.ok && Object.isFrozen(signed.value.auth)).toBe(true);
    expect(shared.ok && Object.isFrozen(shared.value.auth)).toBe(true);
    expect([keys, keys.cache, secret, secret.state].filter((value) => Object.isFrozen(value))).toEqual([]);
  });
});

describe("findClientRecord", () => {
  // A store whose lookup ignores case, as a SQL collation might, answers `APP` with the record of `app`.
  const caseInsensitiveStore = {
    findClient: async (id: string) => ({ ...valid(), clientId: id.toLowerCase() }) as unknown as ClientRecord,
  };

  it("returns the checked record of the client asked for", async () => {
    expect(await findClientRecord(caseInsensitiveStore, "client-a", PROVIDER)).toMatchObject({ clientId: "client-a" });
  });

  it("treats a record of another identifier as no client", async () => {
    expect(await findClientRecord(caseInsensitiveStore, "CLIENT-A", PROVIDER)).toBeUndefined();
  });

  it("returns undefined when the store finds no client", async () => {
    expect(await findClientRecord({ findClient: async () => undefined }, "client-a", PROVIDER)).toBeUndefined();
  });

  it("throws TypeError for a malformed record of the client asked for", async () => {
    await expect(
      findClientRecord({ findClient: async () => valid({ scopes: "openid" }) as never }, "client-a", PROVIDER),
    ).rejects.toThrow(TypeError);
  });

  it("refuses a sparse list of grant types", async () => {
    const grantTypes = Object.assign(["authorization_code"], { length: 2 });

    expect(() => checkClientRecord(valid({ grantTypes }), "client-a", PROVIDER)).toThrow(TypeError);
  });

  it("refuses a sparse list of redirect URIs", async () => {
    const redirectUris = Object.assign(["https://app.example/callback"], { length: 2 });

    expect(() => checkClientRecord(valid({ redirectUris }), "client-a", PROVIDER)).toThrow(TypeError);
  });
});

describe("lifetimesOf", () => {
  const provider = { code: 60, interaction: 1800, accessToken: 600, idToken: 600, refreshToken: 2_592_000 };
  const client = (ttl?: Record<string, number>) => checkClientRecord(valid({ ttl }), "client-a", PROVIDER);

  it("shouldReturnTheProviderLifetimesForAClientWithoutTtl", () => {
    expect(lifetimesOf(provider, client())).toEqual(provider);
  });

  it("shouldReplaceOnlyTheLifetimesTheClientSets", () => {
    expect(lifetimesOf(provider, client({ accessToken: 120, refreshToken: 3600 }))).toEqual({
      ...provider,
      accessToken: 120,
      refreshToken: 3600,
    });
  });

  it("shouldKeepTheProviderInteractionLifetime", () => {
    expect(lifetimesOf(provider, client({ code: 5 })).interaction).toBe(1800);
  });
});
