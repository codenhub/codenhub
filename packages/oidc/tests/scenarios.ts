import type * as jwtModule from "@codenhub/jwt";

import type * as clientModule from "../src/client";
import type * as providerModule from "../src/provider";
import type * as testingModule from "../src/testing";

/*
 * The authorization code flow, this client against this provider, through the public entrypoints only.
 * Node.js runs it on the source (`tests/integration/end-to-end.test.ts`) and workerd on the built
 * package (`tests/integration/workerd.test.ts`). The modules are passed in rather than imported, so this
 * file imports nothing at run time and each runtime loads it beside its own copy of the package.
 */

export interface Modules {
  readonly jwt: typeof jwtModule;
  readonly client: typeof clientModule;
  readonly provider: typeof providerModule;
  readonly testing: typeof testingModule;
}

type Scenario = (modules: Modules) => Promise<void>;

const ISSUER = "https://op.example";
const REDIRECT_URI = "https://app.example/callback";
const SIGNED_OUT_URI = "https://app.example/signed-out";

function check(condition: boolean, what: string): void {
  if (!condition) {
    throw new Error(what);
  }
}

type AuthMethod = "none" | "client_secret_basic" | "client_secret_post" | "client_secret_jwt" | "private_key_jwt";

/** A provider and a `fetch` that answers the client's requests from it, with no network. */
async function setUp(
  modules: Modules,
  auth: AuthMethod,
  accessToken?: providerModule.AccessTokenFormat,
  issuer = ISSUER,
) {
  const { jwt, provider, testing } = modules;
  const signingKey = await jwt.generateKeyPair({ alg: "ES256", kid: "op-1" });
  const secret = provider.generateClientSecret();
  const clientKey = await jwt.generateKeyPair({ alg: "ES256", kid: "rp-1" });
  const hmacKey = await jwt.generateSecretKey({ alg: "HS256" });
  const registered =
    auth === "none"
      ? ({ method: "none" } as const)
      : auth === "client_secret_basic"
        ? ({ method: "client_secret_basic", secretHashes: [await provider.hashClientSecret(secret)] } as const)
        : auth === "client_secret_post"
          ? ({ method: "client_secret_post", secretHashes: [await provider.hashClientSecret(secret)] } as const)
          : auth === "client_secret_jwt"
            ? ({ method: "client_secret_jwt", keys: [hmacKey] } as const)
            : ({ method: "private_key_jwt", keys: jwt.createKeySet([clientKey.publicKey]) } as const);
  const store = testing.createMemoryStore({
    clients: [
      {
        clientId: "app",
        redirectUris: [REDIRECT_URI],
        scopes: ["openid", "profile", "offline_access"],
        auth: registered,
        postLogoutRedirectUris: [SIGNED_OUT_URI],
      },
    ],
  });
  const op = provider.createProvider({
    issuer,
    allowInsecureLoopback: issuer !== ISSUER,
    signingKeys: [signingKey],
    store,
    claims: ({ subject }) => ({ name: `User ${subject}`, email: "never-released@example.com" }),
    ...(accessToken === undefined ? {} : { accessToken }),
  });
  const fetchFromProvider: typeof fetch = async (input, init) =>
    (await op.handle(new Request(input, init))) ?? new Response(null, { status: 404 });
  const clientAuth =
    auth === "none"
      ? ({ method: "none" } as const)
      : auth === "client_secret_basic"
        ? ({ method: "client_secret_basic", secret } as const)
        : auth === "client_secret_post"
          ? ({ method: "client_secret_post", secret } as const)
          : auth === "client_secret_jwt"
            ? ({ method: "client_secret_jwt", key: hmacKey } as const)
            : ({ method: "private_key_jwt", key: clientKey.privateKey } as const);
  return { op, fetchFromProvider, clientAuth, signingKey };
}

/** Runs a sign-in through the provider's authorization step, as the app's login page would. */
async function signIn(
  modules: Modules,
  auth: AuthMethod,
  maxAge = 300,
  accessToken?: providerModule.AccessTokenFormat,
  issuer = ISSUER,
) {
  const { op, fetchFromProvider, clientAuth, signingKey } = await setUp(modules, auth, accessToken, issuer);
  const discovered = await modules.client.discover(issuer, { fetch: fetchFromProvider });
  check(discovered.ok, "discovery failed");
  if (!discovered.ok) {
    throw new Error("unreachable");
  }
  const rp = modules.client.createClient({
    metadata: discovered.value,
    clientId: "app",
    redirectUri: REDIRECT_URI,
    auth: clientAuth,
    fetch: fetchFromProvider,
  });
  const { url, pending } = await rp.authorize({
    scope: ["openid", "profile", "offline_access"],
    prompt: ["consent"],
    maxAge,
  });
  const begun = await op.beginAuthorization(new Request(url));
  check(begun.ok, "beginAuthorization failed");
  if (!begun.ok) {
    throw new Error("unreachable");
  }
  const completed = await op.completeAuthorization(begun.value.id, {
    subject: "user-1",
    authTime: Math.floor(Date.now() / 1000),
    scopes: begun.value.scopes,
    amr: ["pwd"],
  });
  check(completed.ok && completed.value.status === 302, "completeAuthorization failed");
  if (!completed.ok) {
    throw new Error("unreachable");
  }
  const location = completed.value.headers.get("location") ?? "";
  const signedIn = await rp.callback(location, JSON.parse(JSON.stringify(pending)));
  check(signedIn.ok, `callback failed: ${JSON.stringify(signedIn)}`);
  if (!signedIn.ok) {
    throw new Error("unreachable");
  }
  return { rp, signedIn: signedIn.value, signingKey };
}

const signInWith =
  (auth: AuthMethod): Scenario =>
  async (modules) => {
    const { signedIn } = await signIn(modules, auth);
    check(signedIn.claims.sub === "user-1", "wrong sub");
    check(signedIn.claims.iss === ISSUER, "wrong iss");
    check(signedIn.claims.aud === "app", "wrong aud");
    check(typeof signedIn.claims.auth_time === "number", "no auth_time");
    check(typeof signedIn.tokens.refreshToken === "string", "no refresh token");
  };

export const scenarios: Readonly<Record<string, Scenario>> = {
  "signs in a public client": signInWith("none"),
  "signs in with client_secret_basic": signInWith("client_secret_basic"),
  "signs in with client_secret_post": signInWith("client_secret_post"),
  "signs in with client_secret_jwt": signInWith("client_secret_jwt"),
  "signs in with private_key_jwt": signInWith("private_key_jwt"),

  // max_age=0 asks for a login after the request, which the app reports as now.
  // A provider in local development, on http://localhost with allowInsecureLoopback, and a client that discovers it.
  "signs in on an http loopback issuer": async (modules) => {
    const issuer = "http://localhost:3000";
    const { rp, signedIn } = await signIn(modules, "client_secret_basic", 300, undefined, issuer);
    check(signedIn.claims.iss === issuer, "wrong iss");
    check(rp.metadata.token_endpoint === `${issuer}/token`, "wrong token endpoint");
    const info = await rp.userinfo({ accessToken: signedIn.tokens.accessToken, subject: signedIn.claims.sub });
    check(info.ok, `userinfo failed: ${JSON.stringify(info)}`);
  },

  "signs in under max_age=0": async (modules) => {
    const { signedIn } = await signIn(modules, "none", 0);
    check(signedIn.claims.sub === "user-1", "wrong sub");
  },

  "issues JWT access tokens a resource server verifies": async (modules) => {
    const audience = "https://api.example";
    const { rp, signedIn, signingKey } = await signIn(modules, "none", 300, { format: "jwt", audience });
    const verify = modules.jwt.createVerifier({
      keys: modules.jwt.createKeySet([signingKey.publicKey]),
      issuer: ISSUER,
      audience,
      type: "at+jwt",
    });
    const verified = await verify(signedIn.tokens.accessToken);
    check(verified.ok && verified.value.payload.sub === "user-1", "access token did not verify as at+jwt");
    const claims = await rp.userinfo({ accessToken: signedIn.tokens.accessToken, subject: "user-1" });
    check(claims.ok, "userinfo refused a JWT access token");
  },

  "fetches userinfo for the granted scopes": async (modules) => {
    const { rp, signedIn } = await signIn(modules, "none");
    const claims = await rp.userinfo({ accessToken: signedIn.tokens.accessToken, subject: signedIn.claims.sub });
    check(claims.ok, "userinfo failed");
    check(claims.ok && claims.value.name === "User user-1", "missing profile claim");
    check(claims.ok && !("email" in claims.value), "released a claim outside the scopes");
  },

  "rotates refresh tokens and revokes the family on reuse": async (modules) => {
    const { rp, signedIn } = await signIn(modules, "none");
    const refreshToken = signedIn.tokens.refreshToken as string;
    const first = await rp.refresh({ refreshToken, previous: signedIn.claims });
    check(first.ok, "refresh failed");
    if (!first.ok) {
      throw new Error("unreachable");
    }
    check(first.value.tokens.refreshToken !== refreshToken, "refresh token not rotated");
    const reused = await rp.refresh({ refreshToken, previous: signedIn.claims });
    check(!reused.ok && reused.error.issues[0].code === "provider_error", "reuse not refused");
    const rotated = await rp.refresh({
      refreshToken: first.value.tokens.refreshToken as string,
      previous: signedIn.claims,
    });
    check(!rotated.ok, "family not revoked after reuse");
    const claims = await rp.userinfo({ accessToken: first.value.tokens.accessToken, subject: "user-1" });
    check(!claims.ok, "access token not revoked after reuse");
  },

  "logs out at the provider and returns to the app": async (modules) => {
    const { rp, signedIn } = await signIn(modules, "none");
    const url = rp.endSessionUrl({
      idTokenHint: signedIn.tokens.idToken,
      postLogoutRedirectUri: SIGNED_OUT_URI,
      state: "bye",
    });
    const { op } = await setUp(modules, "none");
    // A second provider with other keys cannot verify the hint, so it names no user but still redirects.
    const foreign = await op.endSession(new Request(url));
    check(foreign.ok && foreign.value.subject === undefined, "a hint from other keys named a user");
    check(
      foreign.ok && foreign.value.redirect?.headers.get("location") === `${SIGNED_OUT_URI}?state=bye`,
      "no redirect to the registered URI",
    );
  },

  "revokes a sign-in from the client": async (modules) => {
    const { rp, signedIn } = await signIn(modules, "client_secret_basic");
    const revoked = await rp.revoke({ token: signedIn.tokens.refreshToken as string, tokenTypeHint: "refresh_token" });
    check(revoked.ok, `revoke failed: ${JSON.stringify(revoked)}`);
    const claims = await rp.userinfo({ accessToken: signedIn.tokens.accessToken, subject: "user-1" });
    check(!claims.ok, "access token not revoked with its refresh token");
    const again = await rp.revoke({ token: signedIn.tokens.accessToken });
    check(again.ok, "revoking a revoked token was not answered 200");
  },

  "gets a client_credentials token and revokes it": async (modules) => {
    const { jwt, provider, testing, client } = modules;
    const secret = provider.generateClientSecret();
    const store = testing.createMemoryStore({
      clients: [
        {
          clientId: "service",
          redirectUris: [],
          scopes: ["orders:read"],
          auth: { method: "client_secret_post", secretHashes: [await provider.hashClientSecret(secret)] },
          grantTypes: ["client_credentials"],
        },
      ],
    });
    const op = provider.createProvider({
      issuer: ISSUER,
      signingKeys: [await jwt.generateKeyPair({ alg: "ES256", kid: "op-1" })],
      store,
      claims: () => ({}),
      scopes: { "orders:read": [] },
    });
    const fetchFromProvider: typeof fetch = async (input, init) =>
      (await op.handle(new Request(input, init))) ?? new Response(null, { status: 404 });
    const service = client.createClient({
      metadata: op.metadata,
      clientId: "service",
      auth: { method: "client_secret_post", secret },
      fetch: fetchFromProvider,
    });
    const tokens = await service.clientCredentials();
    check(tokens.ok, `client_credentials failed: ${JSON.stringify(tokens)}`);
    if (!tokens.ok) {
      throw new Error("unreachable");
    }
    check(tokens.value.scope?.join(" ") === "orders:read", "wrong scope");
    check(tokens.value.refreshToken === undefined && tokens.value.idToken === undefined, "unexpected tokens");
    const revoked = await service.revoke({ token: tokens.value.accessToken });
    check(revoked.ok, "revoke failed");
  },

  "tells the client a session ended over the back channel": async (modules) => {
    const { jwt, testing, client, provider } = modules;
    const store = testing.createMemoryStore({
      clients: [
        {
          clientId: "app",
          redirectUris: [REDIRECT_URI],
          scopes: ["openid"],
          auth: { method: "none" },
          backchannelLogout: { uri: "https://app.example/backchannel-logout", sessionRequired: true },
        },
      ],
    });
    const op = provider.createProvider({
      issuer: ISSUER,
      signingKeys: [await jwt.generateKeyPair({ alg: "ES256", kid: "op-1" })],
      store,
      claims: () => ({}),
    });
    const fetchFromProvider: typeof fetch = async (input, init) =>
      (await op.handle(new Request(input, init))) ?? new Response(null, { status: 404 });
    const rp = client.createClient({
      metadata: op.metadata,
      clientId: "app",
      redirectUri: REDIRECT_URI,
      auth: { method: "none" },
      fetch: fetchFromProvider,
      backchannelLogout: { sessionRequired: true },
    });
    const request = await op.backchannelLogout({ clientId: "app", subject: "user-1", sessionId: "session-1" });
    check(request !== null, "no logout request built");
    const received = await rp.readBackchannelLogout(request as Request);
    check(
      received.ok && received.value.subject === "user-1" && received.value.sessionId === "session-1",
      `logout request refused: ${JSON.stringify(received)}`,
    );
  },

  "restricts a JWT access token to a resource server, which authenticates it": async (modules) => {
    const { client, jwt, provider, testing } = modules;
    const api = "https://api.example";
    const signingKey = await jwt.generateKeyPair({ alg: "ES256", kid: "op-1" });
    const store = testing.createMemoryStore({
      clients: [
        {
          clientId: "app",
          redirectUris: [REDIRECT_URI],
          scopes: ["openid", "offline_access"],
          auth: { method: "none" },
          resources: [api],
        },
      ],
    });
    const op = provider.createProvider({
      issuer: ISSUER,
      signingKeys: [signingKey],
      store,
      claims: () => ({}),
      accessToken: { format: "jwt", audience: "https://default.example" },
      accessTokenClaims: ({ audience }) => ({ roles: audience.some((entry) => entry === api) ? ["editor"] : [] }),
    });
    const fetchFromProvider: typeof fetch = async (input, init) =>
      (await op.handle(new Request(input, init))) ?? new Response(null, { status: 404 });
    const rp = client.createClient({
      metadata: op.metadata,
      clientId: "app",
      redirectUri: REDIRECT_URI,
      auth: { method: "none" },
      fetch: fetchFromProvider,
    });
    const { url, pending } = await rp.authorize({ scope: ["openid", "offline_access"], resource: [api] });
    const begun = await op.beginAuthorization(new Request(url));
    check(begun.ok && begun.value.resources?.join(" ") === api, `beginAuthorization failed: ${JSON.stringify(begun)}`);
    if (!begun.ok) {
      throw new Error("unreachable");
    }
    const completed = await op.completeAuthorization(begun.value.id, {
      subject: "user-1",
      authTime: Math.floor(Date.now() / 1000),
      scopes: begun.value.scopes,
    });
    check(completed.ok, "completeAuthorization failed");
    if (!completed.ok) {
      throw new Error("unreachable");
    }
    const signedIn = await rp.callback(completed.value.headers.get("location") ?? "", pending);
    check(signedIn.ok, `callback failed: ${JSON.stringify(signedIn)}`);
    if (!signedIn.ok) {
      throw new Error("unreachable");
    }
    const { accessToken } = signedIn.value.tokens;
    const verified = await jwt.createVerifier({
      keys: jwt.createKeySet([signingKey.publicKey]),
      issuer: ISSUER,
      audience: api,
      type: "at+jwt",
    })(accessToken);
    check(verified.ok, `access token did not verify for the API: ${JSON.stringify(verified)}`);
    if (!verified.ok) {
      throw new Error("unreachable");
    }
    check(JSON.stringify(verified.value.payload.roles) === '["editor"]', "the app's claims are missing");
    const request = new Request(`${api}/items`, { headers: { authorization: `Bearer ${accessToken}` } });
    const authenticated = await op.authenticate(request, { audience: api, scopes: ["openid"] });
    check(
      authenticated.ok && authenticated.value.subject === "user-1" && Object.isFrozen(authenticated.value),
      `authenticate failed: ${JSON.stringify(authenticated)}`,
    );
    const elsewhere = await op.authenticate(request, { audience: "https://other.example" });
    check(
      !elsewhere.ok &&
        elsewhere.error.response.status === 401 &&
        elsewhere.error.reason === "access_token_audience_mismatch",
      "a token for another API authenticated",
    );
    const lacking = await op.authenticate(request, { audience: api, scopes: ["data:write"] });
    check(
      !lacking.ok &&
        lacking.error.response.headers.get("www-authenticate") ===
          'Bearer error="insufficient_scope", scope="data:write"',
      "a missing scope was not refused",
    );
    const refreshed = await rp.refresh({
      refreshToken: signedIn.value.tokens.refreshToken ?? "",
      previous: signedIn.value.claims,
      resource: [api],
    });
    check(refreshed.ok, `refresh failed: ${JSON.stringify(refreshed)}`);
    if (!refreshed.ok) {
      throw new Error("unreachable");
    }
    const again = await op.authenticate(
      new Request(`${api}/items`, { headers: { authorization: `Bearer ${refreshed.value.tokens.accessToken}` } }),
      { audience: api },
    );
    check(again.ok && again.value.audience?.join(" ") === api, `refreshed token refused: ${JSON.stringify(again)}`);
    const widened = await rp.refresh({
      refreshToken: refreshed.value.tokens.refreshToken ?? "",
      previous: signedIn.value.claims,
      resource: ["https://default.example"],
    });
    check(
      !widened.ok && widened.error.issues[0]?.params?.error === "invalid_target",
      `a refresh widened the resources: ${JSON.stringify(widened)}`,
    );
  },

  "authenticates a client assertion that names its client only by iss": async (modules) => {
    const { op, clientAuth } = await setUp(modules, "private_key_jwt");
    if (clientAuth.method !== "private_key_jwt") {
      throw new Error("unreachable");
    }
    const revoke = async (sub: string): Promise<number> => {
      const assertion = await modules.jwt.sign({
        payload: { iss: "app", sub, aud: ISSUER, exp: Math.floor(Date.now() / 1000) + 60, jti: crypto.randomUUID() },
        key: clientAuth.key,
      });
      const response = await op.handle(
        new Request(`${ISSUER}/revoke`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: "unknown",
            client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
            client_assertion: assertion,
          }).toString(),
        }),
      );
      return response?.status ?? 0;
    };
    const named = await revoke("app");
    check(named === 200, `an assertion without client_id was refused: ${named}`);
    const misnamed = await revoke("someone");
    check(misnamed === 401, `an assertion whose sub is not its iss was answered ${misnamed}`);
  },

  // Run here as well as on Node.js because a bundler once dropped the check as dead code.
  "refuses invalid UTF-8 escapes": async (modules) => {
    const { op } = await setUp(modules, "none");
    const begun = await op.beginAuthorization(new Request(`${ISSUER}/authorize?client_id=app&login_hint=%E9`));
    check(
      !begun.ok && begun.error.redirect === null && begun.error.issues[0]?.params?.reason === "malformed",
      `invalid escape accepted: ${JSON.stringify(begun)}`,
    );
  },

  // The page's CSP allows its script by hash, so the hash must match the script the built package writes.
  "answers response_mode=form_post with a page whose script its CSP allows": async (modules) => {
    const { op } = await setUp(modules, "none");
    const state = `"><script>alert(1)</script>`;
    const search = new URLSearchParams({
      client_id: "app",
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      response_mode: "form_post",
      scope: "openid",
      state,
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    const begun = await op.beginAuthorization(new Request(`${ISSUER}/authorize?${search.toString()}`));
    check(begun.ok, `beginAuthorization failed: ${JSON.stringify(begun)}`);
    if (!begun.ok) {
      throw new Error("unreachable");
    }
    const completed = await op.completeAuthorization(begun.value.id, {
      subject: "user-1",
      authTime: Math.floor(Date.now() / 1000),
      scopes: ["openid"],
    });
    check(completed.ok && completed.value.status === 200, "form_post was not answered with a page");
    if (!completed.ok) {
      throw new Error("unreachable");
    }
    const html = await completed.value.text();
    const scriptStart = html.indexOf("<script>") + "<script>".length;
    const script = html.slice(scriptStart, html.indexOf("</script>", scriptStart));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    const policy = completed.value.headers.get("content-security-policy") ?? "";
    check(policy.includes(`script-src 'sha256-${hash}'`), `the CSP does not allow the page's script: ${policy}`);
    check(policy.includes("form-action https://app.example"), `the CSP does not limit the form: ${policy}`);
    check(html.match(/<script\b/gi)?.length === 1, "the state added a script to the page");
    check(/<input type="hidden" name="code" value="[A-Za-z0-9_-]{43}">/.test(html), "the page posts no code");
    check(html.includes('action="https://app.example/callback"'), "the page posts somewhere else");
  },
};

/** Runs one scenario by name and reports `ok` or the failure, for runtimes that can only return text. */
export async function runScenario(modules: Modules, name: string): Promise<string> {
  const scenario = scenarios[name];
  if (scenario === undefined) {
    return `unknown scenario ${name}`;
  }
  try {
    await scenario(modules);
    return "ok";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
