import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/* The host-free layer, as docs/internal/architecture.md draws it: the
   stylesheet's syntax, the modules beside `src/core/` that read and judge
   text, and the core, which may import them. Only `src/core/` imports the
   core, and nothing here imports a host module. A type-only import names no
   module at run time, so it may reach anywhere. */
const SRC = path.dirname(fileURLToPath(import.meta.url));
const TEXT = ["trim.ts", "check.ts", "classes.ts", "readers.ts", "modules.ts", "unreferenced.ts", "write.ts"];

function sourcesIn(folder: string): string[] {
  return readdirSync(path.join(SRC, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => path.join(folder, file).replaceAll("\\", "/"));
}

function resolved(file: string, specifier: string): string {
  return specifier.startsWith(".") ? path.join(path.dirname(file), specifier).replaceAll("\\", "/") : specifier;
}

// What `file` imports at run time, each resolved from `src/`, or a bare specifier as written.
function runtimeImports(file: string): string[] {
  const text = readFileSync(path.join(SRC, file), "utf8");
  const found: string[] = [];

  for (const [, isType, names = "", specifier] of text.matchAll(
    /^(?:import|export)\s+(type\s+)?(?:([^"]*?)\s+from\s+)?"([^"]+)";?$/gms,
  )) {
    const braced = /\{([^}]*)\}/.exec(names)?.[1];
    const isTypeOnly =
      isType !== undefined ||
      (braced !== undefined &&
        !/^\s*\w/.test(names.replace(/\{[^}]*\}/, "")) &&
        braced
          .split(",")
          .map((name) => name.trim())
          .filter(Boolean)
          .every((name) => name.startsWith("type ")));

    if (!isTypeOnly) {
      found.push(resolved(file, specifier!));
    }
  }
  // A dynamic import, as `await import("node:fs")`, loads its module at run time too.
  for (const [, specifier] of text.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)) {
    found.push(resolved(file, specifier!));
  }

  return found;
}

const CORE = sourcesIn("core");
const LAYER = new Set([...sourcesIn("syntax"), ...TEXT, ...CORE]);

describe("the host-free layer", () => {
  it.each([...LAYER])("%s imports nothing from Node.js or a host module", (file) => {
    const outside = runtimeImports(file).filter(
      (imported) => imported.startsWith("node:") || (imported.endsWith(".ts") && !LAYER.has(imported)),
    );

    expect(outside).toStrictEqual([]);
  });

  it.each([...sourcesIn("syntax"), ...TEXT])("%s does not import the core", (file) => {
    expect(runtimeImports(file).filter((imported) => imported.startsWith("core/"))).toStrictEqual([]);
  });
});
