import { build, type Preset } from "frisket";

// The public writer receives exactly the classes Frisket claims for the preset.
export async function claimed(preset: Preset, text: string): Promise<ReadonlySet<string>> {
  let classes: ReadonlySet<string> = new Set();
  await build(
    {
      presets: [
        {
          ...preset,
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
