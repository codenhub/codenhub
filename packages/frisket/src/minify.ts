/** The line a build reports when the project has not installed `lightningcss`. */
export const NOT_MINIFIED =
  "the stylesheet is not minified, since lightningcss is not installed; add it to the project's dev dependencies to minify it.";

type Transform = (options: { filename: string; code: Uint8Array; minify: boolean }) => { code: Uint8Array };

/**
 * Minifies `css` with the project's `lightningcss`, an optional peer. Without it, returns `css` as
 * given, with the notice a build reports. Fails on CSS that Lightning CSS cannot parse, rather than
 * writing a stylesheet it recovered from by dropping rules.
 */
export async function minify(
  css: string,
  load: () => Promise<{ transform: Transform }> = () => import("lightningcss"),
): Promise<{ css: string; notice: string | undefined }> {
  let transform: Transform;

  try {
    ({ transform } = await load());
  } catch (error) {
    if (isMissing(error)) {
      return { css, notice: NOT_MINIFIED };
    }
    throw new Error(`cannot load lightningcss: ${messageOf(error)}`, { cause: error });
  }

  try {
    const { code } = transform({ filename: "frisket.css", code: new TextEncoder().encode(css), minify: true });

    return { css: new TextDecoder().decode(code), notice: undefined };
  } catch (error) {
    throw new Error(`lightningcss cannot minify the stylesheet: ${messageOf(error)}`, { cause: error });
  }
}

// Only `lightningcss` itself missing: a module it fails to load, such as its native binary, is an error.
function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND" &&
    /['"]lightningcss['"]/.test(error.message)
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
