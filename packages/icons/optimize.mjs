// A small synthetic family keeps the bundled data out of the measurement.
const family = {
  prefix: "example",
  info: {
    name: "Example",
    total: 2,
    author: { name: "Example", url: "https://example.com" },
    license: { title: "MIT", spdx: "MIT", url: "https://example.com/license" },
    attribution: "none",
    tier: "core",
    upstream: { package: "example", version: "1.0.0" },
    strokeWidth: 2,
  },
  width: 24,
  height: 24,
  icons: {
    check: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M5 12l5 5L20 7"/>' },
    plus: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/>' },
  },
  aliases: { tick: { parent: "check" } },
};

function scenario(id, names, operation, check) {
  return {
    id,
    entry: ".",
    names,
    budget: { frequency: "frequent" },
    prepare(module) {
      let registry;
      return {
        run() {
          if (!registry) {
            registry = new module.IconRegistry({ defaultPrefix: "example" });
            registry.registerFamily(family);
          }
          return operation(module, registry);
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

export const fixtures = [
  scenario(
    "render-alias",
    ["IconRegistry", "renderSvg"],
    ({ renderSvg }, registry) => renderSvg(registry.resolve("example:tick"), { strokeWidth: 1.5 }),
    (svg) => {
      if (
        typeof svg !== "string" ||
        !svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"') ||
        !svg.includes('stroke-width="1.5" d="M5 12l5 5L20 7"')
      ) {
        throw new Error("Unexpected rendered icon.");
      }
    },
  ),
  scenario(
    "css-props",
    ["IconRegistry", "getIconCssProps"],
    ({ getIconCssProps }, registry) => getIconCssProps("example:plus", registry),
    (props) => {
      if (props?.["--ic-mask"] !== "var(--ic-uri)" || !props["--ic-uri"]?.startsWith('url("data:image/svg+xml;')) {
        throw new Error("Unexpected icon CSS properties.");
      }
    },
  ),
  scenario(
    "resolve-missing",
    ["IconRegistry"],
    (_, registry) => registry.resolve("example:missing"),
    (icon) => {
      if (icon !== undefined) {
        throw new Error("Expected no icon.");
      }
    },
  ),
];
