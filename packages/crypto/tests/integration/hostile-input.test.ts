import { performance } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import { importEntry, unwrap } from "./support";

/*
 * A stored hash comes from a database an attacker may have written to, so `verify` must refuse every
 * hash it cannot read, or that would cost more than its limits allow, without deriving anything. Each
 * case asserts the exact failure, and the whole set must take less time than one real derivation.
 */

const SALT = "c29tZXNhbHQ";
const KEY = "CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
const at = (cost: string) => `$argon2id$v=19$${cost}$${SALT}$${KEY}`;

const malformed = (check: string) => ({
  code: "malformed_hash",
  message: `The stored hash is not a well-formed Argon2id PHC string (check: ${check}).`,
  params: { check },
});
const unsupported = (check: string) => expect.objectContaining({ code: "unsupported_hash", params: { check } });
const overLimit = (check: string, maximum: number) => ({
  code: "hash_over_limit",
  message: `The stored hash's ${check} is above the limit of ${maximum}.`,
  params: { check, maximum },
});

const CASES: [string, unknown, unknown][] = [
  ["4 GiB of memory", at("m=4194304,t=2,p=1"), overLimit("memory", 65_536)],
  ["the largest memory a 32-bit field holds", at("m=4294967295,t=1,p=1"), overLimit("memory", 65_536)],
  ["four billion passes", at("m=19456,t=4294967295,p=1"), overLimit("passes", 10)],
  ["the most lanes RFC 9106 allows", at("m=4294967295,t=1,p=16777215"), overLimit("memory", 65_536)],
  ["17 lanes", at("m=19456,t=2,p=17"), overLimit("parallelism", 16)],
  ["a 128-byte salt", `$argon2id$v=19$m=19456,t=2,p=1$${"A".repeat(171)}$${KEY}`, overLimit("salt", 64)],
  ["a 1 KiB salt", `$argon2id$v=19$m=19456,t=2,p=1$${"A".repeat(1366)}$${KEY}`, malformed("length")],
  ["a 65-byte key", `$argon2id$v=19$m=19456,t=2,p=1$${SALT}$${"A".repeat(87)}`, overLimit("hash", 64)],
  ["a megabyte of text", "$".repeat(1_000_000), malformed("length")],
  ["a megabyte of digits", at(`m=${"9".repeat(1_000_000)},t=2,p=1`), malformed("length")],
  ["digits past 32 bits", at("m=99999999999,t=2,p=1"), malformed("parameters")],
  ["a negative cost", at("m=-1,t=2,p=1"), malformed("parameters")],
  ["a cost in hexadecimal", at("m=0x4c00,t=2,p=1"), malformed("parameters")],
  ["a cost in exponent form", at("m=1e5,t=2,p=1"), malformed("parameters")],
  ["a repeated parameter", at("m=19456,m=19456,t=2,p=1"), malformed("parameters")],
  ["a NUL byte", at("m=19456,t=2,p=1\u0000"), malformed("parameters")],
  ["a non-ASCII digit", at("m=١٩٤٥٦,t=2,p=1"), malformed("parameters")],
  ["the URL-safe alphabet", `$argon2id$v=19$m=19456,t=2,p=1$${SALT}$${KEY.replace("+", "-")}_`, malformed("hash")],
  ["an empty salt", `$argon2id$v=19$m=19456,t=2,p=1$$${KEY}`, malformed("salt")],
  ["a number", 42, malformed("type")],
  ["an object that prints as a hash", { toString: () => at("m=19456,t=2,p=1") }, malformed("type")],
  ["bcrypt", "$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW", unsupported("algorithm")],
  [
    "scrypt",
    "$scrypt$ln=16,r=8,p=1$aM15713r3Xsvxbi31lqr1Q$nFNh2CVHVjNldFVKDHDlm4CbdRSCdEBsjjJxD+iCs5E",
    unsupported("algorithm"),
  ],
  ["Argon2d", at("m=19456,t=2,p=1").replace("argon2id", "argon2d"), unsupported("algorithm")],
  ["version 16", at("m=19456,t=2,p=1").replace("v=19", "v=16"), unsupported("version")],
  ["version 20", at("m=19456,t=2,p=1").replace("v=19", "v=20"), unsupported("version")],
];

describe.each(["index", "node"] as const)("the %s entry", (entry) => {
  it.each(CASES)("refuses %s", async (_, stored, issue) => {
    const hasher = (await importEntry(entry)).createPasswordHasher();
    expect(await hasher.verify("password", stored as string)).toEqual({ ok: false, error: { issues: [issue] } });
  });

  it("refuses the whole set faster than it derives one key", async () => {
    const hasher = (await importEntry(entry)).createPasswordHasher();
    const fresh = unwrap(await hasher.hash("password"));
    const derive = performance.now();
    await hasher.verify("password", fresh);
    const oneDerivation = performance.now() - derive;

    const start = performance.now();
    await Promise.all(CASES.map(([, stored]) => hasher.verify("password", stored as string)));
    expect(performance.now() - start).toBeLessThan(oneDerivation);
  });
});
