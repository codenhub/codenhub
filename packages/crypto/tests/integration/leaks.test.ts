import { describe, expect, it } from "vitest";

import { importEntry } from "./support";

/*
 * Nothing the package returns or throws may carry the password, the salt, or the stored key: results end
 * up in logs and error trackers. Each check serializes what came back, every way an app might print
 * it, and searches for the secret material.
 */

const PASSWORD = "leak-canary-7f3a9c";
const STORED_SALT = "bGVhay1jYW5hcnktc2FsdA"; // "leak-canary-salt"
const STORED_KEY = "bGVhay1jYW5hcnkta2V5LXZhbHVlLWJ5dGVzLTEyMzQ"; // "leak-canary-key-value-bytes-1234"

function printed(value: unknown): string {
  const error = value instanceof Error ? `${value.name} ${value.message} ${value.stack} ${String(value.cause)}` : "";
  return `${JSON.stringify(value)} ${String(value)} ${error}`;
}

/** The secrets found in everything `value` prints as. */
function secretsIn(value: unknown): string[] {
  const text = printed(value);
  return [PASSWORD, STORED_SALT, STORED_KEY, "leak-canary"].filter((secret) => text.includes(secret));
}

const stored = (cost: string, salt = STORED_SALT, key = STORED_KEY) => `$argon2id$v=19$${cost}$${salt}$${key}`;

describe.each(["index", "node"] as const)("the %s entry", (entry) => {
  const hasherOf = async (options?: Parameters<Awaited<ReturnType<typeof importEntry>>["createPasswordHasher"]>[0]) =>
    (await importEntry(entry)).createPasswordHasher(options);

  it.each([
    ["a hash over the memory limit", stored("m=4194304,t=2,p=1")],
    ["a hash over the salt limit", stored("m=19456,t=2,p=1", STORED_SALT.repeat(5))],
    ["a hash with a bad parameter", stored("m=19456,t=2,p=1,x=1")],
    ["an Argon2i hash", stored("m=19456,t=2,p=1").replace("argon2id", "argon2i")],
    ["a hash with padding", `${stored("m=19456,t=2,p=1")}=`],
    ["a hash that does not match", stored("m=256,t=2,p=1")],
  ])("keeps the secrets out of what verify returns for %s", async (_, hash) => {
    expect(secretsIn(await (await hasherOf()).verify(PASSWORD, hash))).toEqual([]);
  });

  it("keeps the password out of a password_too_long failure", async () => {
    expect(secretsIn(await (await hasherOf()).hash(PASSWORD.repeat(100)))).toEqual([]);
  });

  it("keeps the password out of the TypeError for options", async () => {
    await expect(hasherOf({ memory: PASSWORD as unknown as number })).rejects.toSatisfy(
      (error) => error instanceof TypeError && secretsIn(error).length === 0,
    );
  });
});
