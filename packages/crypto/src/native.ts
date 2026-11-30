import * as nodeCrypto from "node:crypto";

import { bytesFromBase64, type Argon2id, type DeriveRequest } from "./engine";

interface NativeParameters {
  message: Uint8Array;
  nonce: Uint8Array;
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
  secret?: Uint8Array;
  associatedData?: Uint8Array;
}

type NativeArgon2 = (
  algorithm: "argon2id",
  parameters: NativeParameters,
  callback: (error: Error | null, key: Uint8Array) => void,
) => void;

// A known answer at the smallest cost: 8 bytes of 0x01 as the password, 8 bytes of 0x02 as the salt, 8 KiB,
// one pass, one lane, a 32-byte key. Matching it proves the runtime's implementation computes Argon2id
// version 0x13, not only that a function by that name exists.
const PROBE: DeriveRequest = {
  password: new Uint8Array(8).fill(1),
  salt: new Uint8Array(8).fill(2),
  memory: 8,
  passes: 1,
  parallelism: 1,
  tagLength: 32,
};
const PROBE_ANSWER = "pHIfJK72wAqWsBclh3FOwbIYfG0iOPzhnT/9xBXXxKc=";

function nativeFunction(): NativeArgon2 | undefined {
  // A namespace read, not a named import: Bun and Deno answer to the `node` condition without `argon2`, and
  // a named import of a missing export fails to load the module at all.
  const candidate = (nodeCrypto as unknown as { argon2?: unknown }).argon2;
  return typeof candidate === "function" ? (candidate as NativeArgon2) : undefined;
}

function deriveWith(native: NativeArgon2, request: DeriveRequest): Promise<Uint8Array> {
  const parameters: NativeParameters = {
    message: request.password,
    nonce: request.salt,
    memory: request.memory,
    passes: request.passes,
    parallelism: request.parallelism,
    tagLength: request.tagLength,
    ...(request.secret === undefined ? {} : { secret: request.secret }),
    ...(request.associatedData === undefined ? {} : { associatedData: request.associatedData }),
  };
  return new Promise((resolve, reject) => {
    native("argon2id", parameters, (error, key) => {
      if (error === null) {
        // Copied out of Node's buffer pool, so wiping it never touches another buffer's bytes.
        resolve(new Uint8Array(key));
        key.fill(0);
      } else {
        reject(error);
      }
    });
  });
}

async function answersProbe(native: NativeArgon2): Promise<boolean> {
  try {
    const key = await deriveWith(native, PROBE);
    const expected = bytesFromBase64(PROBE_ANSWER);
    return key.length === expected.length && key.every((byte, i) => byte === expected[i]);
  } catch {
    return false;
  }
}

/**
 * Uses the runtime's native Argon2id when `node:crypto` has one that answers a known vector, and
 * `fallback` otherwise. The choice is made once, on first use.
 */
export function createNativeOrFallback(fallback: Argon2id, find: () => unknown = nativeFunction): Argon2id {
  let chosen: Promise<Argon2id> | undefined;
  const choose = async (): Promise<Argon2id> => {
    const native = find();
    if (typeof native === "function" && (await answersProbe(native as NativeArgon2))) {
      return (request) => deriveWith(native as NativeArgon2, request);
    }
    return fallback;
  };
  return async (request) => {
    chosen ??= choose();
    return (await chosen)(request);
  };
}
