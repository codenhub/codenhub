import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { dirname, resolve } from "node:path";

import { rolldown, VERSION, type OutputChunk, type Plugin } from "rolldown";

/** The bundler as `size.json` names it. */
export const BUNDLER = `rolldown@${VERSION}`;

export function isExternal(id: string, peers: readonly string[]): boolean {
  return isBuiltin(id) || peers.some((peer) => id === peer || id.startsWith(`${peer}/`));
}

export const resolution = { conditionNames: ["import", "default"], mainFields: ["module", "main"] };

const VIRTUAL_ENTRY = "\0codenhub-size-export";
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$‌‍]*$/u;

/** Hands rolldown the source map a built file has beside it, so its output map reaches the sources. */
const readSourceMaps: Plugin = {
  async load(id) {
    if (id.startsWith("\0")) {
      return null;
    }
    try {
      const [code, map] = await Promise.all([readFile(id, "utf8"), readFile(`${id}.map`, "utf8")]);
      return { code, map };
    } catch {
      return null;
    }
  },
  name: "codenhub-size-source-maps",
};

export interface BundleOptions {
  stripAnnotations?: boolean;
  /** Only to read what tree shaking keeps: every measured size is minified. */
  minify?: false;
}

/** Bundles one entry the way every measurement does, and returns the single chunk. */
async function bundleChunk(
  input: string,
  peers: readonly string[],
  plugins: Plugin[],
  options?: BundleOptions,
): Promise<OutputChunk> {
  const bundle = await rolldown({
    external: (id) => isExternal(id, peers),
    input,
    onLog: (level, log, handler) => {
      if (log.code === "UNRESOLVED_IMPORT") {
        handler("error", log);
        return;
      }
      if (level !== "debug" && level !== "info") {
        handler(level, log);
      }
    },
    platform: "neutral",
    plugins,
    resolve: resolution,
  });
  try {
    // A hidden map adds no comment to the code, so the measured bytes are the
    // ones a build without a map produces.
    const { output } = await bundle.generate({
      codeSplitting: false,
      ...(options?.stripAnnotations ? { comments: { annotation: false } } : {}),
      format: "esm",
      minify: options?.minify ?? true,
      sourcemap: "hidden",
      // Absolute sources, so attribution never depends on the working
      // directory rolldown would otherwise make them relative to.
      sourcemapPathTransform: (source, sourcemapPath) => resolve(dirname(sourcemapPath), source),
    });
    return output[0];
  } finally {
    await bundle.close();
  }
}

/** Bundle a complete entry or a re-export of the requested names, with the same minifier and maps. */
export async function bundleConsumer(
  file: string,
  peers: readonly string[],
  names?: readonly string[],
  plugins: Plugin[] = [],
  options?: BundleOptions,
): Promise<OutputChunk> {
  if (names === undefined) {
    return bundleChunk(file, peers, [...plugins, readSourceMaps], options);
  }
  return bundleVirtual(`export { ${specifiers(names)} } from ${JSON.stringify(file)};`, peers, plugins, options);
}

function specifiers(names: readonly string[], local = (name: string, _index: number) => name): string {
  return names
    .map((name, index) => {
      const imported = IDENTIFIER.test(name) ? name : JSON.stringify(name);
      const alias = local(name, index);
      return alias === name ? imported : `${imported} as ${alias}`;
    })
    .join(", ");
}

/**
 * Bundles a module that calls each export and drops the result, tree shaken but readable. A call that stays carries
 * `marker` and the index of its export's name as its argument, whatever the bundler renamed the function to.
 */
export async function bundleCalls(file: string, peers: readonly string[], names: readonly string[]) {
  const marker = "codenhub-unused-call-";
  const imports = specifiers(names, (_name, index) => `call${index}`);
  const calls = names.map((_name, index) => `call${index}("${marker}${index}");`).join("\n");
  const { code } = await bundleVirtual(`import { ${imports} } from ${JSON.stringify(file)};\n${calls}`, peers, [], {
    minify: false,
  });
  return { code, marker };
}

function bundleVirtual(
  source: string,
  peers: readonly string[],
  plugins: Plugin[],
  options?: BundleOptions,
): Promise<OutputChunk> {
  return bundleChunk(
    VIRTUAL_ENTRY,
    peers,
    [
      {
        load: (id) => (id === VIRTUAL_ENTRY ? source : null),
        name: "codenhub-size-export",
        resolveId: (id) => (id === VIRTUAL_ENTRY ? id : null),
      },
      ...plugins,
      readSourceMaps,
    ],
    options,
  );
}
