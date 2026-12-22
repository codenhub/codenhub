// time.mjs: node bench/time.mjs <runs> <stylesheet> <folder> <dist> [<dist> ...]
//
// Times each built copy of frisket on a project gen.mjs wrote, alternating among them run by run so
// a busy machine slows each alike. Each run is a fresh Node.js process, so every figure is cold:
// - `build()`: the call alone, `build({ stylesheets: [css(stylesheet)] }, { cwd: folder, minify: false })`,
//   which reads every file in the folder and leaves Lightning CSS out;
// - the command: the whole process, start to exit, of `frisket build <stylesheet> -o <file>` run in
//   the folder, minifying as it does by default.
// The first run of each warms the disk cache and is left out; the median and range of the others
// are printed, in milliseconds, and each output's bytes, which a change that keeps output
// byte-identical leaves alike.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

if (process.argv[2] === "--once") {
  // A child: one call of `build()` from the given dist, its time on stdout, its CSS to a file.
  const [, , , dist, sheet, folder, out] = process.argv;
  const { build, css } = await import(pathToFileURL(path.join(dist, "index.js")).href);
  const start = performance.now();
  const result = await build({ stylesheets: [css(sheet)] }, { cwd: folder, minify: false });
  const ms = performance.now() - start;
  const { writeFileSync } = await import("node:fs");

  writeFileSync(out, result.css);
  process.stdout.write(String(ms));
  process.exit(0);
}

const [runs, sheet, folder, ...dists] = [Number(process.argv[2]), ...process.argv.slice(3)];

if (!(runs > 1) || sheet === undefined || folder === undefined || dists.length === 0) {
  throw new Error("usage: node bench/time.mjs <runs> <stylesheet> <folder> <dist> [<dist> ...]");
}

const out = path.join(os.tmpdir(), "frisket-bench");
const sample = () => os.cpus().map((cpu) => cpu.times);
// The share of all cores that was busy between two samples, in percent.
const busy = (before, after) => {
  let idle = 0;
  let total = 0;

  before.forEach((times, core) => {
    for (const key of Object.keys(times)) {
      const spent = after[core][key] - times[key];

      total += spent;
      if (key === "idle") {
        idle += spent;
      }
    }
  });

  return 100 * (1 - idle / total);
};
const times = new Map();
const loads = [];
const record = (name, ms) => times.set(name, [...(times.get(name) ?? []), ms]);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (let run = 0; run < runs; run++) {
  for (const [index, dist] of dists.entries()) {
    const before = sample();
    const child = spawnSync(
      process.execPath,
      [
        import.meta.filename,
        "--once",
        path.resolve(dist),
        path.resolve(sheet),
        path.resolve(folder),
        `${out}/build-${index}.css`,
      ],
      { encoding: "utf8" },
    );

    if (child.status !== 0) {
      throw new Error(`build() from ${dist} failed: ${child.stderr}`);
    }
    record(`build() ${dist}`, Number(child.stdout));

    const start = process.hrtime.bigint();
    const cli = spawnSync(
      process.execPath,
      [path.resolve(dist, "cli.js"), "build", path.resolve(sheet), "-o", `${out}/cli-${index}.css`],
      { cwd: folder, encoding: "utf8" },
    );

    if (cli.status !== 0) {
      throw new Error(`the command from ${dist} failed: ${cli.stderr}`);
    }
    record(`command ${dist}`, Number(process.hrtime.bigint() - start) / 1e6);
    loads.push(busy(before, sample()));
  }
}
for (const [name, list] of times) {
  const warm = list.slice(1).sort((a, b) => a - b);

  console.log(
    `${name}: median ${warm[Math.floor(warm.length / 2)].toFixed(0)} ms, ${warm[0].toFixed(0)} to ${warm.at(-1).toFixed(0)}`,
  );
}
for (const [index, dist] of dists.entries()) {
  const built = readFileSync(`${out}/build-${index}.css`);
  const cli = readFileSync(`${out}/cli-${index}.css`);

  console.log(`${dist}: build() ${built.length} bytes, command ${cli.length} bytes`);
}
console.log(`cores busy during runs: median ${loads.sort((a, b) => a - b)[Math.floor(loads.length / 2)].toFixed(0)}%`);
