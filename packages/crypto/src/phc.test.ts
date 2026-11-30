import { describe, expect, it } from "vitest";

import { REFERENCE } from "../tests/vectors";
import { DEFAULT_LIMITS } from "./options";
import { decodeBase64, encodeBase64, formatHash, parseHash } from "./phc";

const SALT = "c29tZXNhbHQ"; // "somesalt"
const HASH = "CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
const hashWith = (cost: string, salt = SALT, hash = HASH) => `$argon2id$v=19$${cost}$${salt}$${hash}`;
const issueOf = (stored: unknown) => {
  const result = parseHash(stored, DEFAULT_LIMITS);
  return result.ok ? undefined : result.error.issues[0];
};
const ENCODED = REFERENCE.flatMap((vector) => ("encoded" in vector ? [{ ...vector, encoded: vector.encoded }] : []));

describe("base64", () => {
  it("round-trips every length", () => {
    for (let length = 0; length < 70; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
      expect(decodeBase64(encodeBase64(bytes))).toEqual(bytes);
    }
  });

  it("writes standard base64 without padding", () => {
    const bytes = Uint8Array.from([251, 255, 191, 0, 1]);
    expect(encodeBase64(bytes)).toBe(btoa(String.fromCharCode(...bytes)).replace(/=+$/, ""));
  });

  it.each([
    ["padding", "c29tZXNhbHQ="],
    ["the URL-safe alphabet", "-_-_"],
    ["whitespace", "c29t ZXNh"],
    ["a length no byte string has", "c29tZ"],
    ["bits set past the last byte", "c29tZXNhbHR"],
  ])("refuses %s", (_, text) => {
    expect(decodeBase64(text)).toBeUndefined();
  });
});

describe("parseHash", () => {
  it.each(ENCODED)("reads and rewrites the reference implementation's $encoded", (vector) => {
    const result = parseHash(vector.encoded, DEFAULT_LIMITS);
    expect(result).toMatchObject({
      ok: true,
      value: { memory: vector.memory, passes: vector.passes, parallelism: vector.parallelism },
    });
    expect(result.ok && formatHash(result.value)).toBe(vector.encoded);
  });

  it.each([
    ["a value that is not a string", null, "type"],
    ["an empty string", "", "format"],
    ["a string far longer than any hash", hashWith("m=19456,t=2,p=1", "A".repeat(300)), "length"],
    ["no leading $", hashWith("m=19456,t=2,p=1").slice(1), "format"],
    ["an algorithm name with other characters", "$Argon2id!$v=19$m=1,t=1,p=1$x$y", "algorithm"],
    ["a version field that is not v=<number>", "$argon2id$version=19$m=19456,t=2,p=1$x$y", "version"],
    ["a version with a leading zero", "$argon2id$v=019$m=19456,t=2,p=1$x$y", "version"],
    ["a missing hash", `$argon2id$v=19$m=19456,t=2,p=1$${SALT}`, "format"],
    ["an extra field", `${hashWith("m=19456,t=2,p=1")}$more`, "format"],
    ["parameters out of order", hashWith("t=2,m=19456,p=1"), "parameters"],
    ["an unknown parameter", hashWith("m=19456,t=2,p=1,keyid=abc"), "parameters"],
    ["a leading zero", hashWith("m=019456,t=2,p=1"), "parameters"],
    ["zero passes", hashWith("m=19456,t=0,p=1"), "parameters"],
    ["zero lanes", hashWith("m=19456,t=2,p=0"), "parameters"],
    ["less than 8 KiB per lane", hashWith("m=15,t=2,p=2"), "parameters"],
    ["a number past 32 bits", hashWith("m=4294967296,t=2,p=1"), "parameters"],
    ["a number with eleven digits", hashWith("m=10000000000,t=2,p=1"), "parameters"],
    ["more lanes than RFC 9106 allows", hashWith("m=4294967295,t=2,p=16777216"), "parameters"],
    ["padded base64 in the salt", hashWith("m=19456,t=2,p=1", `${SALT}=`), "salt"],
    ["a salt shorter than 8 bytes", hashWith("m=19456,t=2,p=1", "c29tZQ"), "salt"],
    ["non-canonical base64 in the hash", hashWith("m=19456,t=2,p=1", SALT, `${HASH.slice(0, -1)}d`), "hash"],
    ["an empty hash", hashWith("m=19456,t=2,p=1", SALT, ""), "hash"],
  ])("refuses %s as malformed_hash", (_, stored, check) => {
    expect(issueOf(stored)).toMatchObject({ code: "malformed_hash", params: { check } });
  });

  it.each([
    ["bcrypt", "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy", "algorithm"],
    ["PBKDF2", `$pbkdf2-sha256$i=600000$${SALT}$${HASH}`, "algorithm"],
    ["Argon2i", `$argon2i$v=19$m=19456,t=2,p=1$${SALT}$${HASH}`, "algorithm"],
    ["Argon2id version 16", `$argon2id$v=16$m=19456,t=2,p=1$${SALT}$${HASH}`, "version"],
    ["Argon2id without a version, which means 16", `$argon2id$m=19456,t=2,p=1$${SALT}$${HASH}`, "version"],
    ["a 12-byte hash", hashWith("m=19456,t=2,p=1", SALT, "AAAAAAAAAAAAAAAA"), "hash"],
  ])("refuses %s as unsupported_hash", (_, stored, check) => {
    expect(issueOf(stored)).toMatchObject({ code: "unsupported_hash", params: { check } });
  });

  it.each([
    ["memory", hashWith("m=4194304,t=2,p=1"), 65_536],
    ["passes", hashWith("m=19456,t=4294967295,p=1"), 10],
    ["parallelism", hashWith("m=19456,t=2,p=17"), 16],
    ["salt", hashWith("m=19456,t=2,p=1", "A".repeat(88)), 64],
    ["hash", hashWith("m=19456,t=2,p=1", SALT, "A".repeat(88)), 64],
  ])("refuses a stored %s past its bound as hash_over_limit, naming the bound", (check, stored, maximum) => {
    expect(issueOf(stored)).toEqual({
      code: "hash_over_limit",
      message: `The stored hash's ${check} is above the limit of ${maximum}.`,
      params: { check, maximum },
    });
  });

  it("accepts a cost exactly at each limit", () => {
    expect(parseHash(hashWith("m=65536,t=10,p=16"), DEFAULT_LIMITS).ok).toBe(true);
  });

  it("reads hashes against the limits it is given", () => {
    const limits = { ...DEFAULT_LIMITS, maxMemory: 262_144 };
    expect(parseHash(hashWith("m=262144,t=2,p=1"), limits).ok).toBe(true);
  });
});
