import { generateKeyPair, type KeyPair } from "@codenhub/jwt";
import { describe, expect, it } from "vitest";

import { createMemoryStore } from "../testing/memory-store";
import { buildMetadata, createJwksDocument } from "./discovery";
import { type ResolvedOptions, resolveOptions } from "./options";
import type { ProviderOptions } from "./types";

const ISSUER = "https://op.example";
const NOW_MS = 1_800_000_000_000;

const CLAIMS_SUPPORTED = [
  "sub",
  "iss",
  "aud",
  "exp",
  "iat",
  "auth_time",
  "nonce",
  "acr",
  "amr",
  "at_hash",
  "sid",
  "name",
  "family_name",
  "given_name",
  "middle_name",
  "nickname",
  "preferred_username",
  "profile",
  "picture",
  "website",
  "gender",
  "birthdate",
  "zoneinfo",
  "locale",
  "updated_at",
  "email",
  "email_verified",
  "address",
  "phone_number",
  "phone_number_verified",
];

const resolve = (overrides: Partial<ProviderOptions>, keys: readonly KeyPair[]): ResolvedOptions =>
  resolveOptions({
    issuer: ISSUER,
    signingKeys: keys,
    store: createMemoryStore(),
    claims: () => ({}),
    now: () => NOW_MS,
    ...overrides,
  });

const keyPair = (kid: string, alg: "ES256" | "EdDSA" | "RS256" = "ES256"): Promise<KeyPair> =>
  generateKeyPair({ alg, kid });

describe("buildMetadata", () => {
  it("shouldPublishTheExpectedMetadataForDefaultOptions", async () => {
    const options = resolve({}, [await keyPair("2026-10")]);

    expect(buildMetadata(options)).toEqual({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/authorize`,
      token_endpoint: `${ISSUER}/token`,
      userinfo_endpoint: `${ISSUER}/userinfo`,
      jwks_uri: `${ISSUER}/jwks`,
      scopes_supported: ["openid", "offline_access", "profile", "email", "address", "phone"],
      response_types_supported: ["code"],
      response_modes_supported: ["query", "form_post"],
      grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["ES256"],
      token_endpoint_auth_methods_supported: [
        "client_secret_basic",
        "client_secret_post",
        "client_secret_jwt",
        "private_key_jwt",
        "none",
      ],
      token_endpoint_auth_signing_alg_values_supported: [
        "ES256",
        "ES384",
        "ES512",
        "EdDSA",
        "Ed25519",
        "RS256",
        "RS384",
        "RS512",
        "PS256",
        "PS384",
        "PS512",
        "HS256",
        "HS384",
        "HS512",
      ],
      claims_supported: CLAIMS_SUPPORTED,
      code_challenge_methods_supported: ["S256"],
      revocation_endpoint: `${ISSUER}/revoke`,
      end_session_endpoint: `${ISSUER}/logout`,
      revocation_endpoint_auth_methods_supported: [
        "client_secret_basic",
        "client_secret_post",
        "client_secret_jwt",
        "private_key_jwt",
        "none",
      ],
      revocation_endpoint_auth_signing_alg_values_supported: [
        "ES256",
        "ES384",
        "ES512",
        "EdDSA",
        "Ed25519",
        "RS256",
        "RS384",
        "RS512",
        "PS256",
        "PS384",
        "PS512",
        "HS256",
        "HS384",
        "HS512",
      ],
      authorization_response_iss_parameter_supported: true,
      backchannel_logout_supported: true,
      backchannel_logout_session_supported: true,
      claims_parameter_supported: false,
      request_parameter_supported: false,
      request_uri_parameter_supported: false,
      prompt_values_supported: ["none", "login", "consent", "select_account", "create"],
    });
  });

  it("shouldReturnADeepFrozenMetadataDocument", async () => {
    const metadata = buildMetadata(resolve({}, [await keyPair("2026-10")]));

    expect(Object.isFrozen(metadata)).toBe(true);
    expect(Object.isFrozen(metadata.scopes_supported)).toBe(true);
  });

  it.each([[["pairwise"]], [["pairwise", "public"]], [["public", "pairwise"]]] as const)(
    "shouldPublishSubjectTypes %j As Given",
    async (subjectTypes) => {
      const options = resolve({ subjectTypes }, [await keyPair("2026-10")]);

      expect(buildMetadata(options).subject_types_supported).toEqual(subjectTypes);
    },
  );

  it("shouldNotSeeALaterChangeToTheSubjectTypesArray", async () => {
    const subjectTypes: ("public" | "pairwise")[] = ["pairwise"];
    const options = resolve({ subjectTypes }, [await keyPair("2026-10")]);
    subjectTypes.push("public");

    expect(buildMetadata(options).subject_types_supported).toEqual(["pairwise"]);
  });

  it("shouldAddCustomScopeToScopesSupported", async () => {
    const options = resolve({ scopes: { "read:orders": ["order_count"] } }, [await keyPair("2026-10")]);

    expect(buildMetadata(options).scopes_supported).toContain("read:orders");
  });

  it("shouldAddCustomScopeClaimsToClaimsSupported", async () => {
    const options = resolve({ scopes: { "read:orders": ["order_count"] } }, [await keyPair("2026-10")]);

    expect(buildMetadata(options).claims_supported).toContain("order_count");
  });

  it("shouldListSidInClaimsSupported", async () => {
    const options = resolve({}, [await keyPair("2026-10")]);

    expect(buildMetadata(options).claims_supported).toContain("sid");
  });

  it("shouldListEachClaimOnceWhenScopesShareIt", async () => {
    const options = resolve({ scopes: { work: ["email"] } }, [await keyPair("2026-10")]);
    const claims = buildMetadata(options).claims_supported ?? [];

    expect(claims.filter((claim) => claim === "email")).toHaveLength(1);
  });

  it("shouldListEachSigningAlgorithmOnceInKeyOrder", async () => {
    const options = resolve({}, [
      await keyPair("a", "EdDSA"),
      await keyPair("b", "ES256"),
      await keyPair("c", "EdDSA"),
    ]);

    expect(buildMetadata(options).id_token_signing_alg_values_supported).toEqual(["EdDSA", "ES256"]);
  });
});

describe("buildMetadata and per-client ID token algorithms", () => {
  it("shouldAdvertiseEveryKeysAlgorithmWhicheverOneAClientIsSignedWith", async () => {
    const options = resolve({}, [await keyPair("a"), await keyPair("b", "RS256")]);

    expect(buildMetadata(options).id_token_signing_alg_values_supported).toEqual(["ES256", "RS256"]);
  });
});

describe("buildMetadata with narrowed members", () => {
  const narrowed = async (metadata: Record<string, unknown>) =>
    buildMetadata(resolve({ metadata }, [await keyPair("2026-10")]));

  it("replaces each narrowed member in its usual position", async () => {
    const defaults = buildMetadata(resolve({}, [await keyPair("2026-10")]));
    const metadata = await narrowed({
      prompt_values_supported: ["login", "none"],
      grant_types_supported: ["refresh_token", "authorization_code"],
      scopes_supported: ["openid", "email"],
      token_endpoint_auth_methods_supported: ["private_key_jwt"],
      revocation_endpoint_auth_methods_supported: ["private_key_jwt"],
    });

    expect(Object.keys(metadata)).toEqual(Object.keys(defaults));
    expect(metadata).toMatchObject({
      grant_types_supported: ["refresh_token", "authorization_code"],
      scopes_supported: ["openid", "email"],
      token_endpoint_auth_methods_supported: ["private_key_jwt"],
      revocation_endpoint_auth_methods_supported: ["private_key_jwt"],
      prompt_values_supported: ["login", "none"],
    });
  });

  it("narrows the revocation auth methods to the token ones when only those are given", async () => {
    const metadata = await narrowed({
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
    });

    expect(metadata.revocation_endpoint_auth_methods_supported).toEqual(["client_secret_basic"]);
  });

  it("narrows the token auth methods to the revocation ones when only those are given", async () => {
    const metadata = await narrowed({
      revocation_endpoint_auth_methods_supported: ["none"],
    });

    expect(metadata.token_endpoint_auth_methods_supported).toEqual(["none"]);
  });

  it("keeps the token and revocation auth methods apart when both are given", async () => {
    const metadata = await narrowed({
      token_endpoint_auth_methods_supported: ["client_secret_basic", "none"],
      revocation_endpoint_auth_methods_supported: ["client_secret_basic"],
    });

    expect(metadata.token_endpoint_auth_methods_supported).toEqual(["client_secret_basic", "none"]);
    expect(metadata.revocation_endpoint_auth_methods_supported).toEqual(["client_secret_basic"]);
  });

  it("omits a signing algorithm list whose auth methods sign nothing", async () => {
    const metadata = await narrowed({
      token_endpoint_auth_methods_supported: ["client_secret_basic", "none"],
      revocation_endpoint_auth_methods_supported: ["client_secret_jwt"],
    });

    expect(Object.hasOwn(metadata, "token_endpoint_auth_signing_alg_values_supported")).toBe(false);
    expect(metadata.revocation_endpoint_auth_signing_alg_values_supported).toContain("HS256");
  });

  it.each(["client_secret_jwt", "private_key_jwt"])("keeps the signing algorithm list for %s", async (method) => {
    const metadata = await narrowed({
      token_endpoint_auth_methods_supported: ["client_secret_basic", method],
    });

    expect(metadata.token_endpoint_auth_signing_alg_values_supported).toContain("ES256");
    expect(metadata.revocation_endpoint_auth_signing_alg_values_supported).toContain("ES256");
  });

  it("deep-freezes a narrowed member", async () => {
    const scopes = ["openid", "profile"];
    const metadata = await narrowed({ scopes_supported: scopes });
    scopes.push("email");

    expect(metadata.scopes_supported).toEqual(["openid", "profile"]);
    expect(Object.isFrozen(metadata.scopes_supported)).toBe(true);
  });
});

describe("buildMetadata with verification keys", () => {
  it("leaves a verification key's algorithm out of id_token_signing_alg_values_supported", async () => {
    const incoming = await keyPair("next", "RS256");
    const options = resolve({ verificationKeys: [incoming.publicKey] }, [await keyPair("current")]);

    expect(buildMetadata(options).id_token_signing_alg_values_supported).toEqual(["ES256"]);
  });
});

describe("createJwksDocument", () => {
  it("shouldPublishVerificationKeysAfterTheSigningKeys", async () => {
    const incoming = await keyPair("next", "EdDSA");
    const retiring = await keyPair("previous");
    const options = resolve({ verificationKeys: [incoming.publicKey, retiring.publicKey] }, [await keyPair("current")]);

    const document = await createJwksDocument(options)();

    expect(document.keys.map((key) => key.kid)).toEqual(["current", "next", "previous"]);
  });

  it("shouldExportOneEntryPerKeyWithItsKidAndAlg", async () => {
    const options = resolve({}, [await keyPair("first"), await keyPair("second", "EdDSA")]);

    const document = await createJwksDocument(options)();

    expect(document.keys.map((key) => [key.kid, key.alg])).toEqual([
      ["first", "ES256"],
      ["second", "EdDSA"],
    ]);
  });

  it("shouldOmitPrivateMembersFromEveryKey", async () => {
    const options = resolve({}, [await keyPair("2026-10")]);

    const document = await createJwksDocument(options)();

    for (const key of document.keys) {
      expect(key).not.toHaveProperty("d");
    }
  });

  it("shouldReturnTheSameDocumentOnEveryCall", async () => {
    const jwks = createJwksDocument(resolve({}, [await keyPair("2026-10")]));

    expect(await jwks()).toBe(await jwks());
  });

  it("shouldRetryTheExportWhenThePreviousOneRejected", async () => {
    const good = await keyPair("2026-10");
    const bad = {
      kind: "public",
      alg: "ES256",
      kid: "2026-10",
    } as unknown as KeyPair["publicKey"];
    // Mutating the array between calls simulates a key that becomes valid after a transient failure.
    const publishedKeys = [bad];
    const options = {
      ...resolve({}, [good]),
      publishedKeys,
    } as ResolvedOptions;
    const jwks = createJwksDocument(options);

    await expect(jwks()).rejects.toThrow(TypeError);
    publishedKeys.splice(0, 1, good.publicKey);

    expect(await jwks()).toEqual({
      keys: [expect.objectContaining({ kid: "2026-10" })],
    });
  });
});
