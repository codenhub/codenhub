import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { build } from "esbuild";
import { afterAll, beforeAll, expect, it } from "vitest";

import { measureCode } from "./analysis.ts";
import { bundleApplication } from "./application.ts";
import { duplicates } from "./duplicates.ts";

// An npm-style tree where two packages each nest their own install of
// date-kit@2.1.0, byte for byte the same, beside the app's own date-kit@3.0.0.
const DATE_KIT_2 = {
  "package.json": JSON.stringify({
    name: "date-kit",
    version: "2.1.0",
    type: "module",
    sideEffects: false,
    exports: { ".": "./index.js" },
  }),
  "index.js":
    'export { format } from "./format.js";\nexport { parse } from "./parse.js";\nexport { locales } from "./locale.js";\n',
  "pad.js": 'export const pad = (n, width = 2) => String(n).padStart(width, "0");\n',
  "format.js": [
    'import { pad } from "./pad.js";',
    'export function format(date, pattern = "YYYY-MM-DD") {',
    "  const parts = { YYYY: pad(date.getUTCFullYear(), 4), MM: pad(date.getUTCMonth() + 1), DD: pad(date.getUTCDate()) };",
    "  return pattern.replace(/YYYY|MM|DD/g, (token) => parts[token]);",
    "}",
    "",
  ].join("\n"),
  "parse.js": [
    'import { pad } from "./pad.js";',
    "export function parse(text) {",
    "  const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(text);",
    '  if (!match) throw new RangeError("Expected YYYY-MM-DD, got " + pad(text.length) + " characters.");',
    "  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));",
    "}",
    "",
  ].join("\n"),
  "locale.js": 'export const locales = { en: ["Jan", "Feb", "Mar"], pt: ["jan", "fev", "mar"] };\n',
};

const FILES: Record<string, string> = {
  "node_modules/date-kit/package.json": JSON.stringify({
    name: "date-kit",
    version: "3.0.0",
    type: "module",
    sideEffects: false,
    exports: { ".": "./index.js" },
  }),
  "node_modules/date-kit/index.js":
    'export const format = (date) => new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(date);\n',
  "node_modules/@acme/ui-kit/package.json": JSON.stringify({
    name: "@acme/ui-kit",
    version: "1.4.0",
    type: "module",
    sideEffects: false,
    exports: { ".": "./index.js" },
  }),
  "node_modules/@acme/ui-kit/index.js":
    'export { Button } from "./button.js";\nexport { DatePicker } from "./date-picker.js";\n',
  "node_modules/@acme/ui-kit/button.js": 'export const Button = (label) => ({ tag: "button", label });\n',
  "node_modules/@acme/ui-kit/date-picker.js": [
    'import { format, parse } from "date-kit";',
    'export const DatePicker = (value) => ({ tag: "input", value: format(parse(value)) });',
    "",
  ].join("\n"),
  "node_modules/charts/package.json": JSON.stringify({
    name: "charts",
    version: "0.9.0",
    type: "module",
    sideEffects: false,
    exports: { ".": "./index.js" },
  }),
  "node_modules/charts/index.js": [
    'import { format, parse } from "date-kit";',
    'export const lineChart = (points) => points.map(([day, value]) => ({ x: format(parse(day), "DD/MM"), y: value }));',
    "",
  ].join("\n"),
  "src/main.js": [
    'import { Button } from "@acme/ui-kit";',
    'console.log(Button("Open"));',
    'export const routes = { dashboard: () => import("./dashboard.js"), settings: () => import("./settings.js") };',
    "",
  ].join("\n"),
  "src/dashboard.js": [
    'import { lineChart } from "charts";',
    'export default () => lineChart([["2026-12-01", 3], ["2026-12-02", 5]]);',
    "",
  ].join("\n"),
  "src/settings.js": [
    'import { DatePicker } from "@acme/ui-kit";',
    'import { format } from "date-kit";',
    'export default () => [DatePicker("2026-12-14"), format(new Date(0))];',
    "",
  ].join("\n"),
};
for (const owner of ["node_modules/@acme/ui-kit", "node_modules/charts"]) {
  for (const [file, text] of Object.entries(DATE_KIT_2)) {
    FILES[`${owner}/node_modules/date-kit/${file}`] = text;
  }
}

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "bundlers-"));
  await Promise.all(
    Object.entries(FILES).map(async ([path, text]) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }),
  );
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const COPIES = /node_modules\/(@acme\/ui-kit|charts)\/node_modules\/date-kit\//u;
const sum = (sizes: { minified: number; gzip: number }[]) => ({
  minified: sizes.reduce((total, size) => total + size.minified, 0),
  gzip: sizes.reduce((total, size) => total + size.gzip, 0),
});

/** Which output each nested date-kit@2.1.0 lands in: the `entry`, a `lazy` route, or a `shared` split chunk. */
type Placement = Record<string, string>;

async function withRolldown() {
  const chunks = await bundleApplication(join(dir, "src", "main.js"), { name: "app", entries: {} });
  const placement: Placement = {};
  for (const chunk of chunks) {
    for (const id of Object.keys(chunk.modules)) {
      const owner = COPIES.exec(id.replaceAll("\\", "/"))?.[1];
      if (owner) {
        placement[owner] = chunk.isEntry ? "entry" : chunk.isDynamicEntry ? "lazy" : "shared";
      }
    }
  }
  return {
    outputs: chunks.length,
    ...sum(chunks.map((chunk) => measureCode(chunk.code))),
    placement,
    duplicates: duplicates(chunks, { name: "app", entries: {} }),
  };
}

async function withEsbuild() {
  const result = await build({
    absWorkingDir: dir,
    entryPoints: ["src/main.js"],
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    minify: true,
    write: false,
    outdir: "out",
    metafile: true,
    logLevel: "silent",
  });
  const placement: Placement = {};
  const retained: Record<string, number> = {};
  for (const output of Object.values(result.metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const owner = COPIES.exec(input)?.[1];
      if (owner && bytesInOutput > 0) {
        // esbuild records a dynamic import's target as an entry point too.
        placement[owner] = !output.entryPoint ? "shared" : output.entryPoint === "src/main.js" ? "entry" : "lazy";
        retained[owner] = (retained[owner] ?? 0) + bytesInOutput;
      }
    }
  }
  return {
    outputs: result.outputFiles.length,
    ...sum(result.outputFiles.map((file) => measureCode(file.text))),
    placement,
    retained,
  };
}

// Reproduce with `pnpm hub test optimizer src/bundlers.test.ts`. Byte counts
// hold for the versions the lockfile pins; a bundler upgrade that moves them
// shows here as a snapshot diff to review, not as a regression by itself.
it("keeps both installs of one dependency version in Rolldown and esbuild, and only Rolldown's output names them", async () => {
  const rolldown = await withRolldown();
  const esbuild = await withEsbuild();

  // Neither bundler merges byte-identical modules from distinct installs.
  expect(Object.keys(rolldown.placement).sort()).toEqual(["@acme/ui-kit", "charts"]);
  expect(Object.keys(esbuild.placement).sort()).toEqual(["@acme/ui-kit", "charts"]);
  expect(esbuild.retained["@acme/ui-kit"]).toBe(esbuild.retained.charts);

  // Rolldown's chunks carry per-module code, so the duplication is detectable from them alone.
  expect(rolldown.duplicates.groups).toHaveLength(1);
  const [group] = rolldown.duplicates.groups;
  expect(group.copies.map((copy) => `${copy.package}@${copy.version}`)).toEqual(["date-kit@2.1.0", "date-kit@2.1.0"]);
  // pad, format and parse; the re-exporting index renders nothing and locale is unused.
  expect(group.modules).toBe(3);
  expect(JSON.stringify(rolldown.duplicates)).not.toContain(dir.replaceAll("\\", "/").split("/").pop());

  // gzip lengths can vary with zlib and CPU even for identical inputs.
  for (const sizes of [rolldown, esbuild]) {
    expect(sizes.gzip).toBeGreaterThan(0);
    expect(sizes.gzip).toBeLessThan(sizes.minified);
  }
  expect({
    rolldown: {
      ...rolldown,
      gzip: undefined,
      duplicates: { extra: rolldown.duplicates.extra, modules: group.modules },
    },
    esbuild: { ...esbuild, gzip: undefined },
  }).toMatchInlineSnapshot(`
    {
      "esbuild": {
        "gzip": undefined,
        "minified": 1377,
        "outputs": 4,
        "placement": {
          "@acme/ui-kit": "shared",
          "charts": "lazy",
        },
        "retained": {
          "@acme/ui-kit": 399,
          "charts": 399,
        },
      },
      "rolldown": {
        "duplicates": {
          "extra": 416,
          "modules": 3,
        },
        "gzip": undefined,
        "minified": 1256,
        "outputs": 3,
        "placement": {
          "@acme/ui-kit": "lazy",
          "charts": "lazy",
        },
      },
    }
  `);
  // The first esbuild run after an install took 5.1 s on Windows, later runs 0.3 s.
}, 30_000);
