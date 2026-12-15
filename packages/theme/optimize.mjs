// The manager is created without `init()`, so nothing touches the document. These fixtures measure the
// option checks at creation and the pre-paint script a server inlines in `<head>`.
const options = {
  themes: {
    light: { colorScheme: "light", tokens: { accent: "#2563eb" } },
    dark: { colorScheme: "dark", tokens: { accent: "#60a5fa" }, pairedTheme: "light" },
    dim: { colorScheme: "dark", tokens: { accent: "#93c5fd" } },
  },
  defaultTheme: "light",
  systemTheme: { light: "light", dark: "dark" },
  tokenSchema: { accent: "--accent" },
};

function scenario(id, operation, check) {
  return {
    id,
    entry: ".",
    names: ["createTheme"],
    budget: { frequency: "frequent" },
    prepare({ createTheme }) {
      return {
        run: () => operation(createTheme),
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
    "create-active",
    (createTheme) => createTheme(options).get(),
    (theme) => {
      if (theme.name !== "light" || theme.colorScheme !== "light" || theme.tokens.accent !== "#2563eb") {
        throw new Error("Unexpected active theme.");
      }
    },
  ),
  scenario(
    "pre-paint-script",
    (createTheme) => createTheme(options).getPrePaintScript(),
    (script) => {
      if (typeof script !== "string" || !script.startsWith("!(function(){") || !script.includes("dim")) {
        throw new Error("Unexpected pre-paint script.");
      }
    },
  ),
];
