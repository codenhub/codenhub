// Navigation is asynchronous and needs a browser, so these fixtures measure the synchronous matching and
// href building a server or link runs. The router is created once and never started.
function scenario(id, operation, check) {
  return {
    id,
    entry: ".",
    names: ["createRouter", "route"],
    budget: { frequency: "frequent" },
    prepare({ createRouter, route }) {
      let router;
      return {
        run() {
          router ??= createRouter({
            routes: [
              route("/", {
                children: (child) => [
                  child("/", {}),
                  child("/notes/:id", {
                    search: (query) => ({ mode: query.get("mode") === "edit" ? "edit" : "view" }),
                  }),
                  child("/*", { notFound: true }),
                ],
              }),
            ],
          });
          return operation(router);
        },
        check,
        inspect(result) {
          check(result);
          return typeof result === "string"
            ? result
            : result.map(({ pattern, params, search }) => ({ pattern, params, search }));
        },
      };
    },
  };
}

function matched(leaf, params, search) {
  return (chain) => {
    const last = chain.at(-1);
    if (
      chain.length !== 2 ||
      last.pattern !== leaf ||
      JSON.stringify(last.params) !== JSON.stringify(params) ||
      JSON.stringify(last.search) !== JSON.stringify(search)
    ) {
      throw new Error("Unexpected route match.");
    }
  };
}

export const fixtures = [
  scenario(
    "match",
    (router) => router.match("/notes/groceries?mode=edit"),
    matched("/notes/:id", { id: "groceries" }, { mode: "edit" }),
  ),
  scenario("match-not-found", (router) => router.match("/missing/page"), matched("/*", { "*": "missing/page" }, {})),
  scenario(
    "href",
    (router) => router.href("/notes/:id", { params: { id: "groceries" }, search: { mode: "edit" } }),
    (href) => {
      if (href !== "/notes/groceries?mode=edit") {
        throw new Error("Unexpected href.");
      }
    },
  ),
];
