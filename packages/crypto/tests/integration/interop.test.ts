import { argon2Sync } from "node:crypto";

import { describe, expect, it } from "vitest";

import { decodeBase64 } from "../../src/phc";
import { runScenario, scenarios } from "../scenarios";
import { importEntry, unwrap } from "./support";

/*
 * The `node` entry derives with Node.js's own Argon2id and the default entry with the WebAssembly core.
 * An app can move between them, as when a server and a script that shares its database resolve
 * different conditions, so each must verify what the other wrote.
 */

const wasm = await importEntry("index");
const native = await importEntry("node");
const ENTRIES = { "default (WebAssembly)": wasm, "node (native)": native };

describe.each(Object.entries(ENTRIES))("the %s entry", (_, module) => {
  it.each(Object.keys(scenarios))("%s", async (name) => {
    expect(await runScenario(module, name)).toBe("ok");
  });
});

describe("between entries", () => {
  const passwords = ["hunter2", "pässwörd", "\u{1f511} key", "a".repeat(1024)];

  it.each([
    ["the WebAssembly entry", wasm, "the native entry", native],
    ["the native entry", native, "the WebAssembly entry", wasm],
  ])("%s verifies what %s wrote", async (_, verifier, __, writer) => {
    const stored = await Promise.all(passwords.map(async (p) => unwrap(await writer.createPasswordHasher().hash(p))));
    const checks = await Promise.all(passwords.map((p, i) => verifier.createPasswordHasher().verify(p, stored[i]!)));
    expect(checks).toEqual(passwords.map(() => ({ ok: true, value: { isMatch: true, needsRehash: false } })));
  });

  it("writes the key Node.js derives from the same password and salt", async () => {
    const [, , , , salt, hash] = unwrap(await wasm.createPasswordHasher().hash("hunter2")).split("$");
    const expected = argon2Sync("argon2id", {
      message: "hunter2",
      nonce: decodeBase64(salt!)!,
      memory: 19_456,
      passes: 2,
      parallelism: 1,
      tagLength: 32,
    });
    expect(decodeBase64(hash!)).toEqual(new Uint8Array(expected));
  });
});
