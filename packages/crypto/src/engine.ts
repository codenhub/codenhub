/** What one Argon2id derivation takes. Memory is in KiB. */
export interface DeriveRequest {
  readonly password: Uint8Array;
  readonly salt: Uint8Array;
  readonly memory: number;
  readonly passes: number;
  readonly parallelism: number;
  readonly tagLength: number;
  /** Argon2's secret key K. Not in the public API; RFC 9106's test vectors use it. */
  readonly secret?: Uint8Array;
  /** Argon2's associated data X. Not in the public API; RFC 9106's test vectors use it. */
  readonly associatedData?: Uint8Array;
}

/** Derives an Argon2id (version 0x13) key. Every implementation gives the same bytes for one request. */
export type Argon2id = (request: DeriveRequest) => Promise<Uint8Array>;

interface CoreExports {
  readonly memory: WebAssembly.Memory;
  reserve(inputBytes: number, memory: number, lanes: number): number;
  argon2id(
    passwordBytes: number,
    saltBytes: number,
    secretBytes: number,
    associatedBytes: number,
    outputBytes: number,
    memory: number,
    passes: number,
    lanes: number,
  ): number;
}

const EMPTY = new Uint8Array(0);
const STATUS_MESSAGES: Record<number, string> = {
  1: "the WebAssembly core refused the Argon2id parameters",
  2: "the WebAssembly core could not grow its memory for this hash",
};

function runCore(core: CoreExports, request: DeriveRequest): Uint8Array {
  const fields = [request.password, request.salt, request.secret ?? EMPTY, request.associatedData ?? EMPTY];
  const inputBytes = fields.reduce((total, field) => total + field.length, request.tagLength);
  const offset = core.reserve(inputBytes, request.memory, request.parallelism);
  if (offset === 0) {
    throw new Error("Argon2id failed: the WebAssembly core could not reserve memory for this hash");
  }
  // Views are taken after `reserve`, since growing the memory detaches every earlier view.
  const input = new Uint8Array(core.memory.buffer, offset, inputBytes);
  try {
    let at = 0;
    for (const field of fields) {
      input.set(field, at);
      at += field.length;
    }
    const status = core.argon2id(
      request.password.length,
      request.salt.length,
      fields[2]!.length,
      fields[3]!.length,
      request.tagLength,
      request.memory,
      request.passes,
      request.parallelism,
    );
    if (status !== 0) {
      throw new Error(`Argon2id failed: ${STATUS_MESSAGES[status] ?? `status ${status}`}`);
    }
    return input.slice(at, at + request.tagLength);
  } finally {
    input.fill(0);
  }
}

/**
 * Builds the WebAssembly implementation. The core is instantiated on first use and kept: calls run to
 * completion one at a time, so one instance serves every call, and its memory stays at the largest hash
 * it has computed, which the hasher's limits bound.
 *
 * @param instantiate - Creates the core's instance. A failure, such as a Content Security Policy that
 *   forbids WebAssembly, rejects that call and is tried again on the next.
 */
export function createWasmArgon2id(instantiate: () => Promise<WebAssembly.Instance>): Argon2id {
  let core: Promise<CoreExports> | undefined;
  const load = async (): Promise<CoreExports> => {
    try {
      return (await instantiate()).exports as unknown as CoreExports;
    } catch (error) {
      core = undefined;
      throw error;
    }
  };
  const run: Argon2id = async (request) => {
    const pending = (core ??= load());
    const ready = await pending;
    if (core !== pending) {
      // A call that ran first failed and zeroed this instance, its constants included, while this one
      // waited for it, so this one starts over on a fresh instance.
      return run(request);
    }
    try {
      return runCore(ready, request);
    } catch (error) {
      // A trap can stop the core before it wipes its blocks, so the whole memory is zeroed and the
      // instance dropped.
      new Uint8Array(ready.memory.buffer).fill(0);
      core = undefined;
      throw error;
    }
  };
  return run;
}

/** Decodes standard base64 with `atob`, which every supported runtime has. */
export function bytesFromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
