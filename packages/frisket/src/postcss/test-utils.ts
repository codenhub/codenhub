import { readFile } from "node:fs/promises";
import path from "node:path";

import type { AcceptedPlugin, ChildNode, Container, Root } from "postcss";

/* An import inliner after frisket, as postcss-import 16 inlines: each `@import` becomes the rules
   of the file it reaches, parsed with that file as their source, after the rules of the files
   that one imports. The rules between a stylesheet's imports go inside a `@layer` or `@media`
   block for each import that reached them, with that stylesheet's root as the block's source.
   A file reached again under the same conditions is skipped, unless `skipDuplicates` is false, as
   postcss-import's option of that name. `plugins` run on each file before it is inlined, as
   postcss-import's `plugins` option runs them. A package's import reaches
   `node_modules/<name>/index.css` in the working directory, the project a test runs from. */
export function inliner(plugins: AcceptedPlugin[] = [], { skipDuplicates = true } = {}): AcceptedPlugin {
  return {
    postcssPlugin: "fixture-import",
    async Once(root, { postcss }) {
      const reached = new Set<string>();
      const statements: { nodes: ChildNode[]; conditions: string[]; source: Root["source"] }[] = [];
      const inline = async (styles: Root, file: string, conditions: string[]): Promise<void> => {
        let nodes: ChildNode[] = [];

        for (const node of styles.nodes) {
          if (node.type !== "atrule" || node.name !== "import") {
            nodes.push(node);
            continue;
          }

          const [, request = "", condition = ""] = /^["'](.+?)["']\s*(.*)$/s.exec(node.params) ?? [];
          const target = request.startsWith(".")
            ? path.resolve(path.dirname(file), request)
            : path.join(process.cwd(), "node_modules", request, "index.css");
          const under = condition === "" ? conditions : [...conditions, ...blocksOf(condition)];

          if (nodes.length > 0) {
            statements.push({ nodes, conditions, source: styles.source });
            nodes = [];
          }
          if (skipDuplicates && reached.has(`${target} ${under.join(" ")}`)) {
            continue;
          }
          reached.add(`${target} ${under.join(" ")}`);
          // oxlint-disable-next-line no-await-in-loop -- in order, as the imports come
          const imported = await postcss(plugins).process(await readFile(target, "utf8"), { from: target });
          // oxlint-disable-next-line no-await-in-loop -- as above
          await inline(imported.root, target, under);
        }
        if (nodes.length > 0) {
          statements.push({ nodes, conditions, source: styles.source });
        }
      };

      await inline(root, root.source!.input.file!, []);
      root.removeAll();
      for (const { nodes, conditions, source } of statements) {
        let into: Container = root;

        for (const condition of conditions) {
          const layer = /^layer\((.*)\)$/.exec(condition);
          const block = postcss.atRule({ name: layer ? "layer" : "media", params: layer?.[1] ?? condition, source });

          into.append(block);
          into = block;
        }
        into.append(nodes);
      }
    },
  };
}

// An import's conditions as the blocks postcss-import writes, outermost first: its media query around its layer.
function blocksOf(condition: string): string[] {
  const [, layer, media = ""] = /^(layer\([^)]*\))\s*(.*)$/s.exec(condition) ?? [];

  if (layer === undefined) {
    return [condition];
  }

  return media === "" ? [layer] : [media, layer];
}
