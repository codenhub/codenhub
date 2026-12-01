import { argon2Sync, randomBytes } from "node:crypto";

import { describe, expect, expectTypeOf, it, vi } from "vitest";

import type { Argon2id, DeriveRequest } from "./engine";
import { constantTimeEqual, createHasher } from "./hasher";
import { formatHash } from "./phc";
import type { CryptoFailure, CryptoIssue, PasswordHasher } from "./types";

const nodeArgon2id: Argon2id = async (request) =>
  new Uint8Array(
    argon2Sync("argon2id", {
      message: request.password,
      nonce: request.salt,
      memory: request.memory,
      passes: request.passes,
      parallelism: request.parallelism,
      tagLength: request.tagLength,
    }),
  );

interface StoredCost {
  memory?: number;
  passes?: number;
  parallelism?: number;
  saltBytes?: number;
  hashBytes?: number;
}

/** A stored hash of `password` at any cost, made outside the hasher, as an older release would have. */
function storedHash(password: string, cost: StoredCost = {}): string {
  const { memory = 19_456, passes = 2, parallelism = 1, saltBytes = 16, hashBytes = 32 } = cost;
  const salt = new Uint8Array(randomBytes(saltBytes));
  const hash = new Uint8Array(
    argon2Sync("argon2id", { message: password, nonce: salt, memory, passes, parallelism, tagLength: hashBytes }),
  );
  return formatHash({ memory, passes, parallelism, salt, hash });
}

const hasher = createHasher(nodeArgon2id, undefined);

describe("hash", () => {
  it("writes an Argon2id PHC string at the hasher's cost with a 16-byte salt and a 32-byte hash", async () => {
    expect(await hasher.hash("correct horse battery staple")).toEqual({
      ok: true,
      value: expect.stringMatching(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/),
    });
  });

  it("derives the hash from the salt the random source gives", async () => {
    const salt = new Uint8Array(16).fill(7);
    const fixed = createHasher(nodeArgon2id, undefined, (bytes) => bytes.set(salt));
    const expected = argon2Sync("argon2id", {
      message: "hunter2",
      nonce: salt,
      memory: 19_456,
      passes: 2,
      parallelism: 1,
      tagLength: 32,
    });
    const result = await fixed.hash("hunter2");
    expect(result).toEqual({
      ok: true,
      value: formatHash({ memory: 19_456, passes: 2, parallelism: 1, salt, hash: new Uint8Array(expected) }),
    });
  });

  it("gives a different string each time for the same password", async () => {
    const [first, second] = await Promise.all([hasher.hash("same"), hasher.hash("same")]);
    expect(first.ok && second.ok && first.value !== second.value).toBe(true);
  });

  it("zeroes its copy of the password once the derivation ends, even when it fails", async () => {
    const seen: Uint8Array[] = [];
    const failing = createHasher(async (request: DeriveRequest) => {
      seen.push(request.password);
      throw new Error("engine down");
    }, undefined);
    await expect(failing.hash("secret")).rejects.toThrow("engine down");
    expect(seen[0]).toEqual(new Uint8Array(6));
  });

  it("accepts a password of exactly the byte limit and refuses one byte more", async () => {
    expect((await hasher.hash("a".repeat(1024))).ok).toBe(true);
    expect(await hasher.hash("a".repeat(1025))).toEqual({
      ok: false,
      error: {
        issues: [
          {
            code: "password_too_long",
            message: "The password is longer than 1024 UTF-8 bytes.",
            params: { maximum: 1024 },
          },
        ],
      },
    });
  });

  it("counts the limit in UTF-8 bytes after NFKC", async () => {
    // 513 characters, 1026 bytes: under the limit in characters, over it in bytes.
    const result = await hasher.hash("é".repeat(513));
    expect(result.ok ? undefined : result.error.issues[0]?.code).toBe("password_too_long");
  });

  it("refuses a huge password without normalizing or deriving", async () => {
    const engine = vi.fn(nodeArgon2id);
    const normalize = vi.spyOn(String.prototype, "normalize");
    try {
      const result = await createHasher(engine, undefined).hash("x".repeat(10_000_000));
      expect(result.ok).toBe(false);
      expect(normalize).not.toHaveBeenCalled();
      expect(engine).not.toHaveBeenCalled();
    } finally {
      normalize.mockRestore();
    }
  });

  it("follows a raised password limit", async () => {
    const roomy = createHasher(nodeArgon2id, { limits: { maxPasswordBytes: 4096 } });
    expect((await roomy.hash("a".repeat(4096))).ok).toBe(true);
  });

  it("throws a TypeError for a password that is not a string", async () => {
    await expect(hasher.hash(new Uint8Array(4) as unknown as string)).rejects.toThrow(
      new TypeError("password must be a string"),
    );
  });
});

describe("verify", () => {
  it("matches the password a stored hash was made from, and nothing else", async () => {
    const stored = storedHash("hunter2");
    expect(await hasher.verify("hunter2", stored)).toEqual({ ok: true, value: { isMatch: true, needsRehash: false } });
    expect(await hasher.verify("hunter3", stored)).toEqual({
      ok: true,
      value: { isMatch: false, needsRehash: false },
    });
  });

  it("verifies its own hashes", async () => {
    const result = await hasher.hash("round trip");
    expect(result.ok && (await hasher.verify("round trip", result.value))).toEqual({
      ok: true,
      value: { isMatch: true, needsRehash: false },
    });
  });

  it.each([
    ["the composed and decomposed forms of a letter", "ä", "ä"],
    ["a ligature and its letters", "ﬁ", "fi"],
    ["full-width and ASCII digits", "１２３", "123"],
  ])("treats %s as the same password", async (_, typed, stored) => {
    expect(await hasher.verify(typed, storedHash(stored.normalize("NFKC")))).toMatchObject({
      value: { isMatch: true },
    });
  });

  it.each<[string, StoredCost, boolean]>([
    ["the hasher's own cost", {}, false],
    ["more memory and more passes", { memory: 20_480, passes: 3 }, false],
    ["more lanes", { parallelism: 4 }, false],
    ["a longer salt and hash", { saltBytes: 32, hashBytes: 64 }, false],
    ["less memory", { memory: 12_288, passes: 3 }, true],
    ["fewer passes, though with more memory", { memory: 47_104, passes: 1 }, true],
    ["a salt shorter than 16 bytes", { saltBytes: 8 }, true],
    ["a hash shorter than 32 bytes", { hashBytes: 16 }, true],
  ])("asks for a rehash of a matching hash with %s: %s", async (_, cost, expected) => {
    expect(await hasher.verify("pw", storedHash("pw", cost))).toEqual({
      ok: true,
      value: { isMatch: true, needsRehash: expected },
    });
  });

  it("never asks for a rehash when the password does not match", async () => {
    expect(await hasher.verify("wrong", storedHash("pw", { memory: 8, passes: 1 }))).toEqual({
      ok: true,
      value: { isMatch: false, needsRehash: false },
    });
  });

  it.each([
    ["an unsupported", "$2b$10$abc", "unsupported_hash"],
    ["a malformed", "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHQ", "malformed_hash"],
    [
      "an over-limit",
      "$argon2id$v=19$m=4194304,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      "hash_over_limit",
    ],
    ["a null", null, "malformed_hash"],
    ["an undefined", undefined, "malformed_hash"],
  ])("returns %s stored hash as a failure, without deriving", async (_, stored, code) => {
    const engine = vi.fn(nodeArgon2id);
    const result = await createHasher(engine, undefined).verify("pw", stored);
    expect(result.ok ? undefined : result.error.issues[0]?.code).toBe(code);
    expect(engine).not.toHaveBeenCalled();
  });

  it("answers a password over the limit with no match, without deriving", async () => {
    const engine = vi.fn(nodeArgon2id);
    const result = await createHasher(engine, undefined).verify("a".repeat(1025), storedHash("pw"));
    expect(result).toEqual({ ok: true, value: { isMatch: false, needsRehash: false } });
    expect(engine).not.toHaveBeenCalled();
  });

  it("reads the stored hash before the password, so a bad hash wins over a long password", async () => {
    const result = await hasher.verify("a".repeat(2000), "not a hash");
    expect(result.ok ? undefined : result.error.issues[0]?.code).toBe("malformed_hash");
  });

  it("throws a TypeError for a password that is not a string", async () => {
    await expect(hasher.verify(undefined as unknown as string, storedHash("pw"))).rejects.toThrow(
      new TypeError("password must be a string"),
    );
  });
});

describe("results", () => {
  it("are frozen, and so is the hasher", async () => {
    const stored = storedHash("pw");
    for (const result of [await hasher.hash("pw"), await hasher.verify("pw", stored), await hasher.verify("pw", "")]) {
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.ok ? result.value : result.error)).toBe(true);
    }
    expect(Object.isFrozen(hasher)).toBe(true);
  });
});

describe("types", () => {
  it("promise at least one issue in every failure", () => {
    expectTypeOf<CryptoFailure["issues"]>().toEqualTypeOf<readonly [CryptoIssue, ...CryptoIssue[]]>();
  });

  it("take a stored hash from a nullable column without a cast", () => {
    expectTypeOf<PasswordHasher["verify"]>().parameter(1).toEqualTypeOf<string | null | undefined>();
  });
});

describe("constantTimeEqual", () => {
  it.each([
    [[1, 2, 3], [1, 2, 3], true],
    [[1, 2, 3], [1, 2, 4], false],
    [[1, 2, 3], [1, 2], false],
    [[], [], true],
  ])("compares %j and %j as %s", (left, right, expected) => {
    expect(constantTimeEqual(Uint8Array.from(left), Uint8Array.from(right))).toBe(expected);
  });
});
