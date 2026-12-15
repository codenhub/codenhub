// Every exchange with a provider is asynchronous, so these fixtures measure the synchronous option checks
// `createClient` runs when an app configures its relying party. The provider metadata is synthetic and no
// request is sent.
const issuer = "https://login.example.com";
const metadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/jwks`,
  response_types_supported: ["code"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["ES256"],
  code_challenge_methods_supported: ["S256"],
};

function scenario(id, redirectUri, check) {
  return {
    id,
    entry: "./client",
    names: ["createClient"],
    budget: { frequency: "frequent" },
    prepare({ createClient }) {
      return {
        run() {
          try {
            return createClient({ metadata, clientId: "example-app", redirectUri, auth: { method: "none" } });
          } catch (error) {
            return error;
          }
        },
        check,
        inspect(result) {
          check(result);
          return result instanceof Error ? [result.name, result.message] : Object.keys(result);
        },
      };
    },
  };
}

export const fixtures = [
  scenario("create-client", "https://app.example.com/callback", (client) => {
    if (!Object.isFrozen(client) || client.metadata.issuer !== issuer || typeof client.authorize !== "function") {
      throw new Error("Expected a frozen client for the issuer.");
    }
  }),
  scenario("create-client-rejected", "https://app.example.com/callback#fragment", (error) => {
    if (!(error instanceof TypeError)) {
      throw new Error("Expected a TypeError for a redirect URI with a fragment.");
    }
  }),
];
