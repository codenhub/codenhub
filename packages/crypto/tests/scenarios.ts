import type { createPasswordHasher } from "../src/index";

/*
 * What every runtime must do with the built package: workerd, browsers, Bun, and Deno run these against
 * the entry their export condition picks. A scenario throws on a wrong answer and returns otherwise.
 *
 * This file imports nothing at run time, so Bun and Deno load it as it is, without a bundler.
 */

export interface CryptoModule {
  readonly createPasswordHasher: typeof createPasswordHasher;
}

type Scenario = (module: CryptoModule) => Promise<void>;

// Hashes the reference implementation (phc-winner-argon2) writes for the password "password".
const REFERENCE_HASHES = [
  "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
  "$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4",
  "$argon2id$v=19$m=256,t=2,p=2$c29tZXNhbHQ$bQk8UB/VmZZF4Oo79iDXuL5/0ttZwg2f/5U52iv1cDc",
];

function expectEqual(actual: unknown, expected: unknown, what: string): void {
  const [a, e] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== e) {
    throw new Error(`${what}: expected ${e}, received ${a}`);
  }
}

async function hashOf(module: CryptoModule, password: string): Promise<string> {
  const result = await module.createPasswordHasher().hash(password);
  if (!result.ok) {
    throw new Error(`hash failed: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

export const scenarios: Readonly<Record<string, Scenario>> = {
  "hashes a password and verifies it": async (module) => {
    const stored = await hashOf(module, "correct horse battery staple");
    if (!/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/.test(stored)) {
      throw new Error(`unexpected hash format: ${stored.split("$").slice(0, 4).join("$")}$…`);
    }
    const check = await module.createPasswordHasher().verify("correct horse battery staple", stored);
    expectEqual(check, { ok: true, value: { isMatch: true, needsRehash: false } }, "verify");
  },

  "refuses the wrong password": async (module) => {
    const stored = await hashOf(module, "right");
    const check = await module.createPasswordHasher().verify("wrong", stored);
    expectEqual(check, { ok: true, value: { isMatch: false, needsRehash: false } }, "verify");
  },

  "verifies the reference implementation's hashes": async (module) => {
    const hasher = module.createPasswordHasher();
    const checks = await Promise.all(REFERENCE_HASHES.map((stored) => hasher.verify("password", stored)));
    expectEqual(
      checks.map((check) => check.ok && check.value.isMatch),
      REFERENCE_HASHES.map(() => true),
      "verify",
    );
  },

  "asks to rehash a hash made at a lower cost": async (module) => {
    const check = await module.createPasswordHasher().verify("password", REFERENCE_HASHES[1]!);
    expectEqual(check, { ok: true, value: { isMatch: true, needsRehash: true } }, "verify");
  },

  "treats the composed and decomposed forms of a letter as one password": async (module) => {
    const stored = await hashOf(module, "ä");
    const check = await module.createPasswordHasher().verify("ä", stored);
    expectEqual(check.ok && check.value.isMatch, true, "verify");
  },

  "refuses a stored hash over its limits": async (module) => {
    const check = await module
      .createPasswordHasher()
      .verify("password", "$argon2id$v=19$m=4194304,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc");
    expectEqual(check.ok ? undefined : check.error.issues[0]?.code, "hash_over_limit", "verify");
  },

  "refuses a password over its limit": async (module) => {
    const result = await module.createPasswordHasher().hash("a".repeat(1025));
    expectEqual(result.ok ? undefined : result.error.issues[0]?.code, "password_too_long", "hash");
  },

  "refuses a cost below OWASP's configurations": async (module) => {
    try {
      module.createPasswordHasher({ memory: 8192, passes: 1 });
    } catch (error) {
      expectEqual(error instanceof TypeError, true, "error type");
      return;
    }
    throw new Error("a cost below the floor was accepted");
  },

  "hashes concurrently on one shared core": async (module) => {
    const hasher = module.createPasswordHasher();
    const passwords = ["one", "two", "three", "four"];
    const stored = await Promise.all(passwords.map((password) => hashOf(module, password)));
    const checks = await Promise.all(passwords.map((password, i) => hasher.verify(password, stored[i]!)));
    expectEqual(
      checks.map((check) => check.ok && check.value.isMatch),
      [true, true, true, true],
      "verify",
    );
  },
};

/** Runs one scenario and answers "ok", or the error it threw. */
export async function runScenario(module: CryptoModule, name: string): Promise<string> {
  const scenario = Object.hasOwn(scenarios, name) ? scenarios[name] : undefined;
  if (scenario === undefined) {
    return `no scenario named ${name}`;
  }
  try {
    await scenario(module);
    return "ok";
  } catch (error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : `threw ${String(error)}`;
  }
}
