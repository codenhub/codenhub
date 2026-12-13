/* Prints what each trimmer loses on each breakage case, as the comparison
   page's table, then each selector lost: `node src/breakage/compare.ts` from
   the package. */

import { measure, readCases } from "./measure.ts";
import { TOOLS } from "./tools.ts";

const tools = Object.entries(TOOLS);
const results = await Promise.all(
  readCases().map(async (item) => ({
    item,
    byTool: await Promise.all(tools.map(async ([, run]) => measure(item, await run(item)))),
  })),
);
const lines = [
  `| Case | ${tools.map(([tool]) => tool).join(" | ")} |`,
  `| --- | ${tools.map(() => "---").join(" | ")} |`,
];
const lost: string[] = [];

for (const { item, byTool } of results) {
  const cells = byTool.map(
    (result) => `${result.lost.length} of ${result.needed}, ${result.bytes.toLocaleString("en-US")} bytes`,
  );

  lines.push(`| ${item.stack} | ${cells.join(" | ")} |`);
  byTool.forEach((result, index) => {
    for (const key of result.lost) {
      lost.push(`${item.name}\t${tools[index]![0]}\t${key}`);
    }
  });
}

process.stdout.write(`${lines.join("\n")}\n\n${lost.join("\n")}\n`);
