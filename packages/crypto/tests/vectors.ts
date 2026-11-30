// Known answers for Argon2id version 0x13, shared by the unit, integration, browser and runtime suites.

/** RFC 9106, section 5.3: with a secret and associated data. */
export const RFC_9106 = {
  password: new Uint8Array(32).fill(1),
  salt: new Uint8Array(16).fill(2),
  secret: new Uint8Array(8).fill(3),
  associatedData: new Uint8Array(12).fill(4),
  memory: 32,
  passes: 3,
  parallelism: 4,
  tagLength: 32,
  expected: "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659",
} as const;

/** The reference implementation's vectors (phc-winner-argon2, `src/test.c`), without a secret or data. */
export const REFERENCE = [
  {
    passes: 2,
    memory: 65_536,
    parallelism: 1,
    password: "password",
    salt: "somesalt",
    expected: "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7",
    encoded: "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
  },
  {
    passes: 2,
    memory: 256,
    parallelism: 1,
    password: "password",
    salt: "somesalt",
    expected: "9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe",
    encoded: "$argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4",
  },
  {
    passes: 2,
    memory: 256,
    parallelism: 2,
    password: "password",
    salt: "somesalt",
    expected: "6d093c501fd5999645e0ea3bf620d7b8be7fd2db59c20d9fff9539da2bf57037",
    encoded: "$argon2id$v=19$m=256,t=2,p=2$c29tZXNhbHQ$bQk8UB/VmZZF4Oo79iDXuL5/0ttZwg2f/5U52iv1cDc",
  },
  {
    passes: 1,
    memory: 65_536,
    parallelism: 1,
    password: "password",
    salt: "somesalt",
    expected: "f6a5adc1ba723dddef9b5ac1d464e180fcd9dffc9d1cbf76cca2fed795d9ca98",
  },
  {
    passes: 4,
    memory: 65_536,
    parallelism: 1,
    password: "password",
    salt: "somesalt",
    expected: "9025d48e68ef7395cca9079da4c4ec3affb3c8911fe4f86d1a2520856f63172c",
  },
  {
    passes: 2,
    memory: 65_536,
    parallelism: 1,
    password: "differentpassword",
    salt: "somesalt",
    expected: "0b84d652cf6b0c4beaef0dfe278ba6a80df6696281d7e0d2891b817d8c458fde",
  },
  {
    passes: 2,
    memory: 65_536,
    parallelism: 1,
    password: "password",
    salt: "diffsalt",
    expected: "bdf32b05ccc42eb15d58fd19b1f856b113da1e9a5874fdcc544308565aa8141c",
  },
] as const;

/** Lowercase hex of a byte array. */
export const toHex = (bytes: Uint8Array): string =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
