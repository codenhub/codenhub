/**
 * Writes `dist/compose.json`, the table the package's `frisket` source answers
 * `@compose` from (`docs/internal/compose.md`): for each `@utility` in `tw/`
 * outside the aesthetics, the rules Tailwind writes for a project's utility
 * that `@apply`s it, with `&` for the project's class.
 *
 * Each class is compiled on its own, as `@utility zz-probe { @apply btn; }`
 * against `tw/index.css`, and the rules of the `utilities` layer that name the
 * probe are kept, in their nested layers and at-rules, so the table holds what
 * Tailwind's `@apply` holds and nothing a rule outside the utility adds.
 * Tailwind also writes the theme variables the class uses, which the table
 * leaves to the stylesheet a project imports. The build fails when the probe
 * adds CSS anywhere else or a variable `dist/index.css` does not define, when
 * a kept selector list names anything but the probe, or when a class gives no
 * rule.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { compile, optimize, Polyfills } from "@tailwindcss/node";
import { parse, serialize, splitTop } from "frisket/preset";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const PROBE = "zz-probe";
// The probe's class where it is a whole class name, not the start of a longer one.
const PROBE_CLASS = new RegExp(String.raw`\.${PROBE}(?![\w-])`, "g");
const UTILITY = /^@utility\s+([a-z][a-z0-9-]*)$/;
/* `@import "tailwindcss"` in `tw/` resolves from this package, which the
   Tailwind workflow moves to another release, so it is pointed at the release
   `@tailwindcss/node` compiles with, as `build-utilities.mjs` does. */
const tailwindRoot = path.dirname(
  createRequire(createRequire(import.meta.url).resolve("@tailwindcss/node")).resolve("tailwindcss/package.json"),
);

const fail = (reason) => {
  throw new Error(`build-compose: ${reason}`);
};

// Every `@utility` name in the stylesheets of `tw/`, the aesthetics left out, as frisket parses them.
function utilityNames() {
  const names = new Set();
  const walk = (nodes, file) => {
    for (const node of nodes) {
      if (node.kind !== "rule" && node.kind !== "group" && node.kind !== "at-rule") {
        continue;
      }

      const prelude = node.prelude.trim();

      if (prelude.startsWith("@utility")) {
        const name = UTILITY.exec(prelude)?.[1] ?? fail(`${file}: "${prelude}" is not a utility this table can name`);

        names.add(name);
      } else if (node.kind === "group") {
        walk(node.children, file);
      }
    }
  };

  for (const file of readdirSync(path.join(packageRoot, "tw"), {
    recursive: true,
  })) {
    if (file.endsWith(".css") && !file.split(path.sep).includes("aesthetics")) {
      walk(parse(readFileSync(path.join(packageRoot, "tw", file), "utf8")), `tw/${file}`);
    }
  }

  return [...names].sort();
}

const isLayer = (node, name) => node.kind === "group" && node.prelude.trim() === `@layer ${name}`;

// The custom properties declared in the `theme` layer of `tree`.
function themeVariables(tree) {
  const theme = serialize(tree.filter((node) => isLayer(node, "theme")));

  return new Set(theme.match(/--[\w-]+(?=:)/g) ?? []);
}

const shipped = themeVariables(parse(readFileSync(path.join(packageRoot, "dist/index.css"), "utf8")));

// The nodes of `nodes` that name the probe, a group kept with only those of its children.
function probeNodes(nodes, name) {
  return nodes.flatMap((node) => {
    if (node.kind === "group") {
      const children = probeNodes(node.children, name);

      return children.length === 0 ? [] : [{ ...node, children }];
    }
    if ((node.kind !== "rule" && node.kind !== "at-rule") || !serialize([node]).match(PROBE_CLASS)) {
      return [];
    }
    if (node.kind !== "rule") {
      fail(`${name}: Tailwind names the probe in "${node.prelude.trim()}", which is not a rule`);
    }
    if (!splitTop(node.prelude, ",").every((selector) => selector.match(PROBE_CLASS))) {
      fail(
        `${name}: "${node.prelude.trim()}" names other selectors beside the probe's, which the table cannot keep apart`,
      );
    }

    return [node];
  });
}

async function rulesOf(name) {
  const tw = pathToFileURL(path.join(packageRoot, "tw", "index.css")).href;
  const compiler = await compile(`@import ${JSON.stringify(tw)};\n@utility ${PROBE} { @apply ${name}; }`, {
    base: packageRoot,
    from: path.join(packageRoot, "compose.css"),
    polyfills: Polyfills.None,
    onDependency() {},
    customCssResolver: async (id) => {
      if (id === "tailwindcss") {
        return path.join(tailwindRoot, "index.css");
      }

      return id.startsWith("tailwindcss/") ? path.join(tailwindRoot, id.slice("tailwindcss/".length)) : undefined;
    },
  });
  // The compiler keeps every candidate it was given, so the build without the probe comes first.
  const without = parse(optimize(compiler.build([]), { minify: true }).code);
  const withProbe = parse(optimize(compiler.build([PROBE]), { minify: true }).code);
  const outside = (tree) => serialize(tree.filter((node) => !isLayer(node, "utilities") && !isLayer(node, "theme")));

  if (outside(without) !== outside(withProbe)) {
    fail(`${name}: @apply adds CSS outside the utilities and theme layers, which @compose does not write`);
  }

  const before = themeVariables(without);
  const missing = [...themeVariables(withProbe)].filter((variable) => !before.has(variable) && !shipped.has(variable));

  if (missing.length > 0) {
    fail(`${name}: @apply uses ${missing.join(", ")}, which dist/index.css does not define`);
  }

  const utilities = withProbe.find((node) => isLayer(node, "utilities")) ?? fail(`${name}: no utilities layer`);
  const kept = probeNodes(utilities.children, name);

  if (kept.length === 0) {
    fail(`${name}: @apply ${name} writes no rule`);
  }

  return serialize([{ ...utilities, prelude: "@layer utilities", children: kept }]).replace(PROBE_CLASS, "&");
}

const names = utilityNames();
const table = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await rulesOf(name)])));

writeFileSync(path.join(packageRoot, "dist/compose.json"), `${JSON.stringify(table)}\n`);
