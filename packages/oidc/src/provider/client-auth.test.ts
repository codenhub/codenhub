import {
  JWS_ALGORITHMS,
  type JwtPayload,
  type KeyPair,
  type SecretKey,
  type SigningKey,
  createKeySet,
  generateKeyPair,
  generateSecretKey,
  isSymmetricAlgorithm,
  sign,
} from "@codenhub/jwt";
import { describe, expect, it } from "vitest";

import { parseParameters } from "../shared/parameters";
import { createMemoryStore } from "../testing/memory-store";
import { type ClientAuthResult, authenticateClient } from "./client-auth";
import { reportRefusal } from "./diagnostics";
import { type ResolvedOptions, resolveOptions } from "./options";
import { generateClientSecret, hashClientSecret } from "./secrets";
import type { ClientRecord } from "./types";

const ISSUER = "https://op.example";
const TOKEN_ENDPOINT = `${ISSUER}/token`;
const REDIRECT_URI = "https://app.example/cb";
const NOW_MS = 1_800_000_000_000;
const NOW_SECONDS = NOW_MS / 1000;
const ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

interface Fixtures {
  readonly clients: readonly ClientRecord[];
  readonly postSecret: string;
  readonly hmacKey: SecretKey;
  readonly clientKey: KeyPair;
  readonly otherKey: KeyPair;
}

/** One client per authentication method, plus the keys the tests sign assertions with. */
async function fixtures(): Promise<Fixtures> {
  const basicSecret = generateClientSecret();
  const postSecret = generateClientSecret();
  const hmacKey = await generateSecretKey({ alg: "HS256", extractable: false });
  const clientKey = await generateKeyPair({ alg: "ES256", kid: "client-k1" });
  // Same kid as clientKey, so a signature check decides the outcome rather than key selection.
  const otherKey = await generateKeyPair({ alg: "ES256", kid: "client-k1" });
  const base = { redirectUris: [REDIRECT_URI], scopes: ["openid"] };
  const clients: ClientRecord[] = [
    { clientId: "public", ...base, auth: { method: "none" } },
    {
      clientId: "basic",
      ...base,
      auth: {
        method: "client_secret_basic",
        secretHashes: [await hashClientSecret(basicSecret)],
      },
    },
    {
      clientId: "post",
      ...base,
      auth: {
        method: "client_secret_post",
        secretHashes: [await hashClientSecret(postSecret)],
      },
    },
    {
      clientId: "hmac",
      ...base,
      auth: { method: "client_secret_jwt", keys: [hmacKey] },
    },
    {
      clientId: "keyed",
      ...base,
      auth: {
        method: "private_key_jwt",
        keys: createKeySet([clientKey.publicKey]),
      },
    },
  ];
  return { clients, postSecret, hmacKey, clientKey, otherKey };
}

/** Provider options over a memory store holding `clients`. The provider's own key plays no part in client authentication. */
async function setup(clients: readonly ClientRecord[]): Promise<ResolvedOptions> {
  const store = createMemoryStore({ clients });
  const signingKey = await generateKeyPair({
    alg: "ES256",
    kid: "provider-k1",
  });
  return resolveOptions({
    issuer: ISSUER,
    signingKeys: [signingKey],
    store,
    claims: () => ({}),
    now: () => NOW_MS,
  });
}

/** Authenticates a form body, optionally with an `authorization` header, as the token endpoint would. */
async function authenticate(
  options: ResolvedOptions,
  body: Record<string, string>,
  authorization?: string,
): Promise<ClientAuthResult> {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (authorization !== undefined) {
    headers.authorization = authorization;
  }
  const encoded = new URLSearchParams(body).toString();
  const request = new Request(TOKEN_ENDPOINT, {
    method: "POST",
    headers,
    body: encoded,
  });
  const parsed = parseParameters(encoded);
  if (!parsed.ok) {
    throw new Error("test body must parse");
  }
  return authenticateClient(options, request, parsed.parameters);
}

/** The Basic header for an id and secret, each form-urlencoded as RFC 6749 §2.3.1 requires. */
const basicHeader = (clientId: string, secret: string): string =>
  `Basic ${btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`)}`;

/** A client assertion (RFC 7523) with valid defaults, which a test overrides for one claim. */
function assertion(key: SigningKey, claims: JwtPayload): Promise<string> {
  return sign({
    payload: {
      iss: "keyed",
      sub: "keyed",
      aud: ISSUER,
      exp: NOW_SECONDS + 300,
      jti: "jti-1",
      ...claims,
    },
    key,
  });
}

/** The status and JSON body of a failed client authentication. */
async function errorOf(result: ClientAuthResult): Promise<{ readonly status: number; readonly body: unknown }> {
  if (result.ok) {
    throw new Error("expected a failure");
  }
  return {
    status: result.response.status,
    body: await result.response.clone().json(),
  };
}

/** The WWW-Authenticate challenge of a failed client authentication, or null when it sends none. */
function challengeOf(result: ClientAuthResult): string | null {
  if (result.ok) {
    throw new Error("expected a failure");
  }
  return result.response.headers.get("www-authenticate");
}

describe("authenticateClient: successful methods", () => {
  it("authenticates a public client by client_id alone", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "public" });

    expect(result.ok && result.client.clientId).toBe("public");
  });

  it("authenticates client_secret_basic, with a form-encoded secret containing ':' and '+'", async () => {
    const secret = "pa:ss+w rd";
    const { clients } = await fixtures();
    const withSecret = await Promise.all(
      clients.map(async (client) =>
        client.clientId === "basic"
          ? {
              ...client,
              auth: {
                method: "client_secret_basic" as const,
                secretHashes: [await hashClientSecret(secret)],
              },
            }
          : client,
      ),
    );
    const options = await setup(withSecret);

    const result = await authenticate(options, {}, basicHeader("basic", secret));

    expect(result.ok && result.client.clientId).toBe("basic");
  });

  it("authenticates with either secret while a client is being rotated, and with neither once one is removed", async () => {
    const [oldSecret, newSecret] = [generateClientSecret(), generateClientSecret()];
    const { clients } = await fixtures();
    const rotating = async (secrets: readonly string[]): Promise<ResolvedOptions> =>
      setup(
        await Promise.all(
          clients.map(async (client) =>
            client.clientId === "basic"
              ? {
                  ...client,
                  auth: {
                    method: "client_secret_basic" as const,
                    secretHashes: await Promise.all(secrets.map(hashClientSecret)),
                  },
                }
              : client,
          ),
        ),
      );
    const both = await rotating([oldSecret, newSecret]);
    const retired = await rotating([newSecret]);

    expect((await authenticate(both, {}, basicHeader("basic", oldSecret))).ok).toBe(true);
    expect((await authenticate(both, {}, basicHeader("basic", newSecret))).ok).toBe(true);
    expect((await authenticate(retired, {}, basicHeader("basic", newSecret))).ok).toBe(true);
    expect((await authenticate(retired, {}, basicHeader("basic", oldSecret))).ok).toBe(false);
  });

  it("decodes a plus sign in a Basic credential as a space", async () => {
    const { clients } = await fixtures();
    const withSecret = await Promise.all(
      clients.map(async (client) =>
        client.clientId === "basic"
          ? {
              ...client,
              auth: {
                method: "client_secret_basic" as const,
                secretHashes: [await hashClientSecret("a b")],
              },
            }
          : client,
      ),
    );
    const options = await setup(withSecret);

    const result = await authenticate(options, {}, `Basic ${btoa("basic:a+b")}`);

    expect(result.ok).toBe(true);
  });

  it("authenticates client_secret_post", async () => {
    const { clients, postSecret } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_id: "post",
      client_secret: postSecret,
    });

    expect(result.ok && result.client.clientId).toBe("post");
  });

  it("authenticates client_secret_jwt with an HS256 assertion", async () => {
    const { clients, hmacKey } = await fixtures();
    const options = await setup(clients);
    const token = await sign({
      payload: {
        iss: "hmac",
        sub: "hmac",
        aud: ISSUER,
        exp: NOW_SECONDS + 300,
        jti: "jti-1",
      },
      key: hmacKey,
    });

    const result = await authenticate(options, {
      client_id: "hmac",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(result.ok && result.client.clientId).toBe("hmac");
  });

  // Discovery advertises JWS_ALGORITHMS as token_endpoint_auth_signing_alg_values_supported, so each must work.
  it.each(JWS_ALGORITHMS)("authenticates an assertion signed with %s, which discovery advertises", async (alg) => {
    const base = { redirectUris: [REDIRECT_URI], scopes: ["openid"] };
    let client: ClientRecord;
    let key: SigningKey;
    if (isSymmetricAlgorithm(alg)) {
      const secret = await generateSecretKey({ alg, extractable: false });
      client = {
        clientId: "keyed",
        ...base,
        auth: { method: "client_secret_jwt", keys: [secret] },
      };
      key = secret;
    } else {
      const pair = await generateKeyPair({ alg, kid: "client-k1" });
      client = {
        clientId: "keyed",
        ...base,
        auth: {
          method: "private_key_jwt",
          keys: createKeySet([pair.publicKey]),
        },
      };
      key = pair.privateKey;
    }
    const options = await setup([client]);

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(key, {}),
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
  });

  it("authenticates client_secret_jwt with any key of a client whose secret is being rotated", async () => {
    const { clients } = await fixtures();
    const [current, next, retired] = await Promise.all([
      generateSecretKey({ alg: "HS256", extractable: false }),
      generateSecretKey({ alg: "HS256", extractable: false }),
      generateSecretKey({ alg: "HS256", extractable: false }),
    ]);
    const rotating: ClientRecord = {
      clientId: "rotating",
      redirectUris: [REDIRECT_URI],
      scopes: ["openid"],
      auth: { method: "client_secret_jwt", keys: [current, next] },
    };
    const options = await setup([...clients, rotating]);
    const signedWith = (key: SecretKey, jti: string): Promise<string> =>
      sign({
        payload: {
          iss: "rotating",
          sub: "rotating",
          aud: ISSUER,
          exp: NOW_SECONDS + 300,
          jti,
        },
        key,
      });
    const present = async (token: string): Promise<ClientAuthResult> =>
      authenticate(options, {
        client_id: "rotating",
        client_assertion_type: ASSERTION_TYPE,
        client_assertion: token,
      });

    const byCurrent = await present(await signedWith(current, "jti-current"));
    const byNext = await present(await signedWith(next, "jti-next"));
    const byRetired = await present(await signedWith(retired, "jti-retired"));

    expect(byCurrent.ok && byCurrent.client.clientId).toBe("rotating");
    expect(byNext.ok && byNext.client.clientId).toBe("rotating");
    expect(await errorOf(byRetired)).toMatchObject({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("throws a TypeError for a client_secret_jwt record with an empty key list", async () => {
    const { clients } = await fixtures();
    const options = await setup([
      ...clients,
      {
        clientId: "keyless",
        redirectUris: [REDIRECT_URI],
        scopes: ["openid"],
        auth: { method: "client_secret_jwt", keys: [] },
      },
    ]);
    const token = await sign({
      payload: {
        iss: "keyless",
        sub: "keyless",
        aud: ISSUER,
        exp: NOW_SECONDS + 300,
        jti: "jti-1",
      },
      key: await generateSecretKey({ alg: "HS256" }),
    });

    await expect(
      authenticate(options, {
        client_id: "keyless",
        client_assertion_type: ASSERTION_TYPE,
        client_assertion: token,
      }),
    ).rejects.toThrow(TypeError);
  });

  it("authenticates private_key_jwt with an assertion addressed to the issuer", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {});

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
  });

  it("accepts an assertion issued 30 seconds in the future, within clock tolerance", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      iat: NOW_SECONDS + 30,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
  });

  it("accepts an assertion whose exp is 30 seconds in the past, within clock tolerance", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      exp: NOW_SECONDS - 30,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
  });

  it("accepts an assertion whose exp is exactly 300 seconds ahead", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      exp: NOW_SECONDS + 300,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
  });

  // scope.md decision 66: draft-ietf-oauth-rfc7523bis makes the issuer the only audience, so an assertion
  // addressed to the token endpoint, or to the issuer among others, is refused.
  it.each([
    ["the token endpoint", TOKEN_ENDPOINT],
    ["an array holding the issuer", [ISSUER]],
    ["the issuer and another audience", [ISSUER, "https://other.example"]],
  ])("refuses a private_key_jwt assertion addressed to %s", async (_label, aud) => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, { aud });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });
});

describe("authenticateClient: invalid_client failures", () => {
  it("rejects a wrong client secret", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {
      client_id: "post",
      client_secret: "wrong",
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects a client secret presented for a public client", async () => {
    const { clients, postSecret } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_id: "public",
      client_secret: postSecret,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects no secret for a client that registered one", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "post" });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an unknown client", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "nobody" });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects a wrong Basic secret and sends a WWW-Authenticate challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {}, basicHeader("basic", "wrong"));

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("rejects Basic credentials for a client registered for post, with a challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {}, basicHeader("post", "anything"));

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("rejects an authorization header with another scheme, with a Basic challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "public" }, "Bearer abc");

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("rejects an empty authorization header, with a Basic challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "public" }, "");

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("rejects a bare Basic scheme with nothing after it, with a Basic challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "public" }, "Basic");

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("accepts the Basic scheme in lowercase", async () => {
    const secret = "pa ss";
    const { clients } = await fixtures();
    const withSecret = await Promise.all(
      clients.map(async (client) =>
        client.clientId === "basic"
          ? {
              ...client,
              auth: {
                method: "client_secret_basic" as const,
                secretHashes: [await hashClientSecret(secret)],
              },
            }
          : client,
      ),
    );
    const options = await setup(withSecret);

    const result = await authenticate(options, {}, basicHeader("basic", secret).replace("Basic ", "basic "));

    expect(result.ok && result.client.clientId).toBe("basic");
  });

  it("accepts Basic with more than one space after the scheme", async () => {
    const secret = "pa ss";
    const { clients } = await fixtures();
    const withSecret = await Promise.all(
      clients.map(async (client) =>
        client.clientId === "basic"
          ? {
              ...client,
              auth: {
                method: "client_secret_basic" as const,
                secretHashes: [await hashClientSecret(secret)],
              },
            }
          : client,
      ),
    );
    const options = await setup(withSecret);

    const result = await authenticate(options, {}, basicHeader("basic", secret).replace("Basic ", "Basic  "));

    expect(result.ok && result.client.clientId).toBe("basic");
  });

  it("rejects Basic credentials with an empty client id, with a challenge", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {}, `Basic ${btoa(":secret")}`);

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
    expect(await challengeOf(result)).toBe('Basic realm="token"');
  });

  it("rejects Basic credentials with no colon", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {}, `Basic ${btoa("basic")}`);

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects Basic credentials that are not strict base64", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {}, "Basic !!!!");

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion with the wrong audience", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      aud: "https://elsewhere.example",
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion with the wrong issuer", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      iss: "someone-else",
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an expired assertion", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      exp: NOW_SECONDS - 90,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion issued 90 seconds in the future", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      iat: NOW_SECONDS + 90,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion whose exp is past the 300-second lifetime plus clock tolerance", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      exp: NOW_SECONDS + 361,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion whose exp is ten years ahead", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      exp: NOW_SECONDS + 10 * 365 * 24 * 3600,
    });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion signed by another key with the same kid", async () => {
    const { clients, otherKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(otherKey.privateKey, {});

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects an assertion whose subject is not the client", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, { sub: "someone" });

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });

  it("rejects a private_key_jwt assertion presented for a client_secret_jwt client", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {
      iss: "hmac",
      sub: "hmac",
    });

    const result = await authenticate(options, {
      client_id: "hmac",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 401,
      body: { error: "invalid_client" },
    });
  });
});

describe("authenticateClient: invalid_request failures", () => {
  it("rejects two credential methods at once", async () => {
    const { clients, postSecret } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(
      options,
      { client_id: "post", client_secret: postSecret },
      basicHeader("basic", "anything"),
    );

    expect(await errorOf(result)).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });
  });

  it("rejects a body client_id that differs from the Basic one", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, { client_id: "other" }, basicHeader("basic", "anything"));

    expect(await errorOf(result)).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });
  });

  it("rejects an assertion with another client_assertion_type", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const token = await assertion(clientKey.privateKey, {});

    const result = await authenticate(options, {
      client_id: "keyed",
      client_assertion_type: "urn:example:other",
      client_assertion: token,
    });

    expect(await errorOf(result)).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });
  });

  it("rejects a request with no credentials and no client_id", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {});

    expect(await errorOf(result)).toEqual({
      status: 400,
      body: { error: "invalid_request" },
    });
  });
});

/** The diagnostic reason a failed client authentication reports to `onDiagnostic`. */
async function reasonOf(result: ClientAuthResult): Promise<string | undefined> {
  if (result.ok) {
    throw new Error("expected a failure");
  }
  let reason: string | undefined;
  await reportRefusal(
    (diagnostic) => {
      reason = diagnostic.reason;
    },
    "token",
    new Request(TOKEN_ENDPOINT),
    result.response,
  );
  return reason;
}

/** Records each client id the provider asks the store for. */
function watchFindClient(options: ResolvedOptions): readonly string[] {
  const asked: string[] = [];
  const findClient = options.store.findClient.bind(options.store);
  options.store.findClient = async (clientId) => {
    asked.push(clientId);
    return findClient(clientId);
  };
  return asked;
}

/** A token with the given payload whose signature is never checked, because the request is refused before that. */
function unsignedToken(payload: string): string {
  const encode = (text: string): string => Buffer.from(text, "utf8").toString("base64url");
  return `${encode(JSON.stringify({ alg: "ES256", kid: "client-k1" }))}.${encode(payload)}.${encode("signature")}`;
}

describe("authenticateClient: an assertion without client_id", () => {
  it("authenticates private_key_jwt by the assertion's iss", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);
    const asked = watchFindClient(options);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(clientKey.privateKey, {}),
    });

    expect(result.ok && result.client.clientId).toBe("keyed");
    expect(asked).toEqual(["keyed"]);
  });

  it("authenticates client_secret_jwt by the assertion's iss", async () => {
    const { clients, hmacKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(hmacKey, { iss: "hmac", sub: "hmac" }),
    });

    expect(result.ok && result.client.clientId).toBe("hmac");
  });

  it("authenticates client_secret_jwt with the second key of a client whose secret is being rotated", async () => {
    const { clients } = await fixtures();
    const [current, next] = await Promise.all([
      generateSecretKey({ alg: "HS256", extractable: false }),
      generateSecretKey({ alg: "HS256", extractable: false }),
    ]);
    const options = await setup([
      ...clients,
      {
        clientId: "rotating",
        redirectUris: [REDIRECT_URI],
        scopes: ["openid"],
        auth: { method: "client_secret_jwt", keys: [current, next] },
      },
    ]);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(next, { iss: "rotating", sub: "rotating" }),
    });

    expect(result.ok && result.client.clientId).toBe("rotating");
  });

  it("rejects an assertion whose sub is not its iss", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(clientKey.privateKey, { sub: "someone" }),
    });

    expect(await errorOf(result)).toEqual({ status: 401, body: { error: "invalid_client" } });
    expect(await reasonOf(result)).toBe("client_credentials_wrong");
  });

  it("rejects an assertion whose iss names no client", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(clientKey.privateKey, { iss: "nobody", sub: "nobody" }),
    });

    expect(await errorOf(result)).toEqual({ status: 401, body: { error: "invalid_client" } });
    expect(await reasonOf(result)).toBe("client_unknown");
  });

  it("rejects an assertion whose iss names a client_secret_basic client", async () => {
    const { clients, hmacKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(hmacKey, { iss: "basic", sub: "basic" }),
    });

    expect(await errorOf(result)).toEqual({ status: 401, body: { error: "invalid_client" } });
    expect(await reasonOf(result)).toBe("client_method_mismatch");
  });

  it("rejects an assertion whose iss differs from the client_id the request names", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_id: "hmac",
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: await assertion(clientKey.privateKey, {}),
    });

    expect(await errorOf(result)).toEqual({ status: 401, body: { error: "invalid_client" } });
  });

  it.each([
    ["an empty iss", JSON.stringify({ iss: "", sub: "", aud: ISSUER })],
    ["an iss with a lone surrogate", JSON.stringify({ iss: "a\uD800", sub: "a\uD800", aud: ISSUER })],
    ["no iss", JSON.stringify({ sub: "keyed", aud: ISSUER })],
    ["a numeric iss", JSON.stringify({ iss: 1, sub: "keyed", aud: ISSUER })],
    ["a payload that is not JSON", "not json"],
  ])("refuses an assertion with %s as missing credentials, without asking the store", async (_name, payload) => {
    const options = await setup((await fixtures()).clients);
    const asked = watchFindClient(options);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: unsignedToken(payload),
    });

    expect(await errorOf(result)).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await reasonOf(result)).toBe("client_credentials_missing");
    expect(asked).toEqual([]);
  });

  it("refuses a client_assertion that is not a JWT as missing credentials", async () => {
    const options = await setup((await fixtures()).clients);

    const result = await authenticate(options, {
      client_assertion_type: ASSERTION_TYPE,
      client_assertion: "not-a-jwt",
    });

    expect(await errorOf(result)).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await reasonOf(result)).toBe("client_credentials_missing");
  });

  it("checks client_assertion_type before reading the assertion", async () => {
    const { clients, clientKey } = await fixtures();
    const options = await setup(clients);

    const result = await authenticate(options, {
      client_assertion_type: "urn:example:other",
      client_assertion: await assertion(clientKey.privateKey, {}),
    });

    expect(await errorOf(result)).toEqual({ status: 400, body: { error: "invalid_request" } });
    expect(await reasonOf(result)).toBe("client_credentials_malformed");
  });
});
