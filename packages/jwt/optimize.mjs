// Construct an inert header fixture at module load, outside the timed operation.
const encode = (text) => btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
const token = [
  encode(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "tenant-a:1" })),
  encode("{}"),
  encode(String.fromCharCode(0).repeat(64)),
].join(".");
const bytes = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

function scenario(id, names, prepare, check) {
  return {
    id,
    entry: ".",
    names,
    budget: { frequency: "frequent" },
    prepare(module) {
      return {
        run: prepare(module),
        check,
        inspect(result) {
          check(result);
          return result;
        },
      };
    },
  };
}

export const fixtures = [
  scenario(
    "read-header",
    ["readHeader"],
    ({ readHeader }) =>
      () =>
        readHeader(token),
    (result) => {
      if (!result.ok || result.value.alg !== "ES256" || result.value.kid !== "tenant-a:1") {
        throw new Error("Unexpected header.");
      }
    },
  ),
  scenario(
    "read-header-malformed",
    ["readHeader"],
    ({ readHeader }) =>
      () =>
        readHeader("not.a.token"),
    (result) => {
      if (result.ok || result.error.issues[0].code !== "malformed") {
        throw new Error("Expected a malformed token.");
      }
    },
  ),
  scenario(
    "base64url-round-trip",
    ["decodeBase64Url", "encodeBase64Url"],
    ({ decodeBase64Url, encodeBase64Url }) =>
      () =>
        encodeBase64Url(decodeBase64Url(bytes)),
    (result) => {
      if (result !== bytes) {
        throw new Error("Unexpected base64url round trip.");
      }
    },
  ),
];
