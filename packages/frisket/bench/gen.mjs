// gen.mjs: node gen.mjs <stylesheet> <folder> <pages>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const [sheet, folder, pages] = [process.argv[2], process.argv[3], Number(process.argv[4])];
let seed = 42;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const css = readFileSync(sheet, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const names = new Set();

for (const match of css.matchAll(/\.((?:\\.|[\w-])+)/g)) {
  const name = match[1].replace(/\\(.)/g, "$1");

  if (!/^\d/.test(name)) {
    names.add(name);
  }
}
// A site uses some of a framework: 15% of its classes, picked the same way on every run.
const used = [...names].filter(() => random() < 0.15);
const pick = () => used[Math.floor(random() * used.length)];
const tags = ["div", "section", "span", "a", "button", "ul", "li", "p", "h2", "table", "input", "nav"];

rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (let page = 0; page < pages; page++) {
  let body = "";

  for (let element = 0; element < 40; element++) {
    const tag = tags[Math.floor(random() * tags.length)];
    const classes = Array.from({ length: 1 + Math.floor(random() * 4) }, pick).join(" ");

    body += `<${tag} class="${classes}">Lorem ipsum ${page}-${element}</${tag}>\n`;
  }
  // One script for every ten pages, naming ten classes in strings.
  if (page % 10 === 0) {
    const strings = Array.from({ length: 10 }, () => JSON.stringify(pick())).join(", ");

    writeFileSync(`${folder}/c${page}.js`, `export const classes = [${strings}];\n`);
  }
  writeFileSync(
    `${folder}/p${page}.html`,
    `<!doctype html><html><head><title>p${page}</title></head><body>\n${body}</body></html>\n`,
  );
}
