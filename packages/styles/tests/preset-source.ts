import { build, type Preset } from "frisket";
import frisket from "frisket/postcss";
import postcss from "postcss";

const REPLACED = "fix" + "ture";

// Observe the names Frisket passes to a writer without changing how it claims them.
export async function claimed(preset: Preset, text: string): Promise<ReadonlySet<string>> {
  // A preset can supply either stylesheets or a whole-sheet writer.
  const rules = { ...preset };
  delete rules.stylesheets;
  let classes: ReadonlySet<string> = new Set();

  await build(
    {
      presets: [
        {
          ...rules,
          css(found) {
            classes = found;
            return "";
          },
        },
      ],
    },
    { files: [{ path: "page.txt", text }] },
  );
  return classes;
}

// PostCSS preserves the preset's bytes. Supply the exact names through a reader
// and keep every selector the preset emitted through Frisket's second trim.
async function render(preset: Preset, classes: Iterable<string>, text: string, entry?: string): Promise<string> {
  const plugin = frisket({
    presets: [{ ...preset, delivery: { replaces: [REPLACED] }, stylesheets: () => preset.stylesheets!(entry) }],
    scan: false,
    content: [import.meta.filename],
    languages: { ".ts": () => ({ classes: [...classes], elements: [], attributes: [], ids: [] }) },
    keep: [/.*/],
    dropUnreferenced: false,
  });

  const result = await postcss([plugin]).process(text, { from: "app.css" });

  return result.css;
}

export function written(preset: Preset, classes: Iterable<string>, entry?: string): Promise<string> {
  return render(preset, classes, `@import "${REPLACED}";`, entry);
}

export async function composed(preset: Preset, name: string): Promise<string> {
  const css = await render(preset, [], `.${REPLACED}{@compose ${name};}`);

  // The 0.7 fixtures record the rule before the caller's class replaces &.
  return css.replaceAll(".fixture", "&");
}
