import * as nodeCrypto from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { embeddedArgon2id } from "./embedded";
import type { Argon2id, DeriveRequest } from "./engine";
import { createNativeOrFallback } from "./native";

const REQUEST: DeriveRequest = {
  password: new TextEncoder().encode("hunter2"),
  salt: new Uint8Array(16).fill(9),
  memory: 64,
  passes: 2,
  parallelism: 2,
  tagLength: 32,
};

const FALLBACK_KEY = new Uint8Array(32).fill(0xfa);
const fallback = () => vi.fn<Argon2id>(async () => FALLBACK_KEY);

/** A stand-in for `node:crypto`'s `argon2` that answers every request with `key`. */
const answering =
  (key: Uint8Array) =>
  (_: string, __: unknown, callback: (error: Error | null, key: Uint8Array) => void): void => {
    callback(null, key);
  };

describe("createNativeOrFallback", () => {
  it("uses the runtime's Argon2id when it answers the probe, and gives the same bytes as the core", async () => {
    const native = vi.fn(nodeCrypto.argon2);
    const backup = fallback();
    const argon2id = createNativeOrFallback(backup, () => native);
    expect(await argon2id(REQUEST)).toEqual(await embeddedArgon2id(REQUEST));
    expect(native).toHaveBeenCalledTimes(2); // the probe, then the request
    expect(backup).not.toHaveBeenCalled();
  });

  it.each([
    ["no argon2 at all", () => undefined],
    ["something that is not a function", () => ({ argon2: true })],
    ["a function that answers wrong", () => answering(new Uint8Array(32))],
    ["a function that answers with the wrong length", () => answering(new Uint8Array(16))],
    [
      "a function that reports an error",
      () => (_: string, __: unknown, callback: (error: Error | null) => void) => callback(new Error("no")),
    ],
    [
      "a function that throws",
      () => () => {
        throw new Error("not implemented");
      },
    ],
  ])("falls back to the core when the runtime has %s", async (_, find) => {
    const backup = fallback();
    expect(await createNativeOrFallback(backup, find)(REQUEST)).toBe(FALLBACK_KEY);
    expect(backup).toHaveBeenCalledWith(REQUEST);
  });

  it("chooses once, on first use, even across concurrent calls", async () => {
    const find = vi.fn(() => undefined);
    const backup = fallback();
    const argon2id = createNativeOrFallback(backup, find);
    expect(find).not.toHaveBeenCalled();
    await Promise.all([argon2id(REQUEST), argon2id(REQUEST), argon2id(REQUEST)]);
    expect(find).toHaveBeenCalledTimes(1);
    expect(backup).toHaveBeenCalledTimes(3);
  });

  it("finds the runtime's own argon2 by default", async () => {
    const backup = fallback();
    await createNativeOrFallback(backup)(REQUEST);
    expect(backup).not.toHaveBeenCalled();
  });
});
