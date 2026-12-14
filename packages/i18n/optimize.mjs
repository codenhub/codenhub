// `t()` needs an awaited `init()`, so these fixtures measure the synchronous localized path routing a
// server runs on every request.
const config = {
  locales: ["en", "pt", "es"],
  defaultLocale: "en",
  localePrefix: "except-default",
  pathnames: {
    "/about": { pt: "/sobre", es: "/acerca" },
    "/blog/:slug": { pt: "/artigos/:slug" },
  },
};

function scenario(id, names, operation, check) {
  return {
    id,
    entry: "./routing",
    names,
    budget: { frequency: "frequent" },
    prepare({ createLocaleRouting }) {
      let routing;
      return {
        run() {
          routing ??= createLocaleRouting(config);
          return operation(routing);
        },
        check,
        inspect(result) {
          check(result);
          return result ?? null;
        },
      };
    },
  };
}

function parsed(locale, pathname, alternates) {
  return (result) => {
    if (
      result?.locale !== locale ||
      result.pathname !== pathname ||
      result.alternates.map((alternate) => alternate.pathname).join(" ") !== alternates
    ) {
      throw new Error("Unexpected parsed path.");
    }
  };
}

export const fixtures = [
  scenario(
    "parse-translated",
    ["createLocaleRouting"],
    (routing) => routing.parse("/pt/artigos/ola"),
    parsed("pt", "/blog/ola", "/blog/ola /pt/artigos/ola /es/blog/ola"),
  ),
  scenario(
    "parse-default",
    ["createLocaleRouting"],
    (routing) => routing.parse("/about"),
    parsed("en", "/about", "/about /pt/sobre /es/acerca"),
  ),
  scenario(
    "parse-malformed",
    ["createLocaleRouting"],
    (routing) => routing.parse("/pt/%E0%A4%A"),
    (result) => {
      if (result !== undefined) {
        throw new Error("Expected a malformed escape to be refused.");
      }
    },
  ),
  scenario(
    "localize",
    ["createLocaleRouting"],
    (routing) => routing.localize("/blog/hello", "pt"),
    (result) => {
      if (result !== "/pt/artigos/hello") {
        throw new Error("Unexpected localized path.");
      }
    },
  ),
];
