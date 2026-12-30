import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

import { findUnusedCalls } from "./unused-calls.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "unused-calls-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function find(source: string, names: string[], peers: string[] = []) {
  const file = join(root, "index.js");
  await writeFile(file, source);
  return findUnusedCalls(file, peers, names);
}

it("names the functions whose call stays when nothing uses the result", async () => {
  const source = `
    const make = (kind) => { registry.count++; return { kind }; };
    export function text() { return make("text"); }
    /* @__NO_SIDE_EFFECTS__ */
    export function marked() { return make("marked"); }
    const number = () => make("number");
    export { number, make as "any kind" };`;

  expect(await find(source, ["any kind", "marked", "number", "text"])).toEqual(["any kind", "number", "text"]);
});

it("leaves out exports whose result nobody keeps, and those that are not functions of this package", async () => {
  const source = `
    export { value } from "example-peer";
    export function start() { log.push(() => { return 1; }); return; }
    export async function load() { return log; }
    export function* ids() { yield log.push(1); return log; }
    export class Box { constructor() { log.push(this); } }
    export const settings = { log };`;

  expect(await find(source, ["Box", "ids", "load", "settings", "start", "value"], ["example-peer"])).toEqual([]);
});

it("needs no build for an entry without exports", async () => {
  expect(await findUnusedCalls(join(root, "missing.js"), [], [])).toEqual([]);
});
