import { argon2Sync, randomBytes, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { REFERENCE, RFC_9106, toHex } from "../tests/vectors";
import { CORE_BASE64 } from "./core-base64";
import { embeddedArgon2id } from "./embedded";
import { bytesFromBase64, createWasmArgon2id } from "./engine";

const encoder = new TextEncoder();

describe("the WebAssembly core", () => {
  it("matches RFC 9106's Argon2id vector, which uses a secret and associated data", async () => {
    const { expected, ...request } = RFC_9106;
    expect(toHex(await embeddedArgon2id(request))).toBe(expected);
  });

  it.each(REFERENCE)("matches the reference implementation at m=$memory, t=$passes, p=$parallelism", async (vector) => {
    const key = await embeddedArgon2id({
      password: encoder.encode(vector.password),
      salt: encoder.encode(vector.salt),
      memory: vector.memory,
      passes: vector.passes,
      parallelism: vector.parallelism,
      tagLength: 32,
    });
    expect(toHex(key)).toBe(vector.expected);
  });

  // About 0.2 s alone, but it took 6.7 s beside every other package's tests, past Vitest's
  // default 5 s. Its own limit leaves a failure to the bytes, catching only a hang.
  it("gives node:crypto's bytes for random passwords, salts, costs and key lengths", async () => {
    const requests = Array.from({ length: 40 }, () => {
      const parallelism = randomInt(1, 5);
      return {
        password: randomBytes(randomInt(0, 300)),
        salt: randomBytes(randomInt(8, 65)),
        memory: 8 * parallelism + randomInt(0, 700),
        passes: randomInt(1, 4),
        parallelism,
        tagLength: randomInt(4, 1100),
      };
    });
    const cost = ({ memory, passes, parallelism, tagLength }: (typeof requests)[number]) =>
      JSON.stringify({ memory, passes, parallelism, tagLength });
    const keys = await Promise.all(
      requests.map(async (request) => `${cost(request)} ${toHex(await embeddedArgon2id(request))}`),
    );
    expect(keys).toEqual(
      requests.map((request) => {
        const native = argon2Sync("argon2id", { ...request, message: request.password, nonce: request.salt });
        return `${cost(request)} ${native.toString("hex")}`;
      }),
    );
  }, 60_000);

  it("carries the same bytes as the committed argon2.wasm", () => {
    const file = readFileSync(new URL("./argon2.wasm", import.meta.url));
    expect(Buffer.from(bytesFromBase64(CORE_BASE64)).equals(file)).toBe(true);
  });

  it("imports nothing, so it runs in every runtime unchanged", () => {
    const module = new WebAssembly.Module(bytesFromBase64(CORE_BASE64));
    expect(WebAssembly.Module.imports(module)).toEqual([]);
  });

  it("rejects parameters the core refuses, and still works afterwards", async () => {
    const request = {
      password: new Uint8Array(1),
      salt: new Uint8Array(4),
      memory: 8,
      passes: 1,
      parallelism: 1,
      tagLength: 32,
    };
    await expect(embeddedArgon2id(request)).rejects.toThrow("refused the Argon2id parameters");
    const { expected, ...vector } = RFC_9106;
    expect(toHex(await embeddedArgon2id(vector))).toBe(expected);
  });

  it("zeroes the password, salt and key it was given once a call returns", async () => {
    let memory: WebAssembly.Memory | undefined;
    const argon2id = createWasmArgon2id(async () => {
      const { instance } = await WebAssembly.instantiate(bytesFromBase64(CORE_BASE64), {});
      memory = instance.exports.memory as WebAssembly.Memory;
      return instance;
    });
    const password = encoder.encode("a-password-that-must-not-linger");
    const key = await argon2id({
      password,
      salt: encoder.encode("somesalt"),
      memory: 64,
      passes: 1,
      parallelism: 1,
      tagLength: 32,
    });
    const contents = new Uint8Array(memory!.buffer);
    const contains = (needle: Uint8Array) =>
      contents.some((_, i) => needle.every((byte, k) => contents[i + k] === byte));
    expect(contains(password)).toBe(false);
    expect(contains(key)).toBe(false);
  });

  it("refuses 2 GiB of blocks or more before growing its memory, where wasm32 offsets overflow", async () => {
    const { exports } = (await WebAssembly.instantiate(bytesFromBase64(CORE_BASE64), {})).instance;
    const { memory, reserve } = exports as { memory: WebAssembly.Memory; reserve: (...args: number[]) => number };
    const before = memory.buffer.byteLength;
    expect(reserve(64, 2_097_152, 1)).toBe(0);
    expect(reserve(64, 4_294_967_295, 16)).toBe(0);
    expect(memory.buffer.byteLength).toBe(before);
  });

  it("gives a call waiting on the core the right key when a call before it fails and drops the core", async () => {
    const argon2id = createWasmArgon2id(
      async () => (await WebAssembly.instantiate(bytesFromBase64(CORE_BASE64), {})).instance,
    );
    const refused = {
      password: new Uint8Array(1),
      salt: new Uint8Array(4),
      memory: 8,
      passes: 1,
      parallelism: 1,
      tagLength: 32,
    };
    const { expected, ...vector } = RFC_9106;
    const [failed, waiting] = await Promise.allSettled([argon2id(refused), argon2id(vector)]);
    expect(failed.status).toBe("rejected");
    expect(waiting.status === "fulfilled" ? toHex(waiting.value) : waiting.reason).toBe(expected);
  });

  it("retries instantiation after it fails, as under a policy that later allows WebAssembly", async () => {
    let attempts = 0;
    const argon2id = createWasmArgon2id(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("blocked");
      }
      return (await WebAssembly.instantiate(bytesFromBase64(CORE_BASE64), {})).instance;
    });
    const { expected, ...vector } = RFC_9106;
    await expect(argon2id(vector)).rejects.toThrow("blocked");
    expect(toHex(await argon2id(vector))).toBe(expected);
  });
});
