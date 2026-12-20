import type { PlaygroundFile, PlaygroundState } from "./trim.ts";

// A hash is `v1.z.` and the state's JSON compressed with deflate-raw, or `v1.b.` and the JSON
// itself, each in base64url. The version names the JSON's shape, so a later one can still read
// links made with this one.
const PREFIX = "v1.";
const COMPRESSED = "z.";
const PLAIN = "b.";
const FORMAT = "deflate-raw";

export const MAX_FILES = 20;
// Bounds what a shared link may decompress to, so a crafted one cannot fill the tab's memory.
export const MAX_STATE_BYTES = 2_000_000;

export class StateError extends Error {
  override name = "StateError";
}

export interface EncodeOptions {
  // Whether to compress; on when the browser has `CompressionStream`.
  readonly compress?: boolean;
}

// A `StateError` when the state is larger than `decodeState` reads back.
export async function encodeState(state: PlaygroundState, options: EncodeOptions = {}): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(state));
  const compress = options.compress ?? typeof CompressionStream === "function";

  if (json.byteLength > MAX_STATE_BYTES) {
    throw new StateError(
      `the input is more than ${MAX_STATE_BYTES / 1_000_000} MB, more than a link to this playground can hold.`,
    );
  }

  if (!compress) {
    return PREFIX + PLAIN + toBase64Url(json);
  }

  const compressed = await readAll(new Blob([json]).stream().pipeThrough(new CompressionStream(FORMAT)));

  return PREFIX + COMPRESSED + toBase64Url(compressed);
}

// Undefined for an empty hash; a `StateError` saying why for one this page cannot read.
export async function decodeState(hash: string): Promise<PlaygroundState | undefined> {
  const body = hash.startsWith("#") ? hash.slice(1) : hash;

  if (body === "") {
    return undefined;
  }
  if (!body.startsWith(PREFIX)) {
    throw new StateError("the link was not made by this playground, or by a newer version of it.");
  }

  const encoding = body.slice(PREFIX.length, PREFIX.length + 2);
  const bytes = fromBase64Url(body.slice(PREFIX.length + 2));
  let json: Uint8Array;

  if (encoding === PLAIN) {
    json = bytes;
  } else if (encoding === COMPRESSED) {
    if (typeof DecompressionStream !== "function") {
      throw new StateError("the link is compressed, and this browser cannot decompress it.");
    }
    json = await readAll(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream(FORMAT)),
      MAX_STATE_BYTES,
    ).catch((error: unknown) => {
      throw error instanceof StateError ? error : new StateError("the link is cut short or damaged.", { cause: error });
    });
  } else {
    throw new StateError("the link was not made by this playground, or by a newer version of it.");
  }
  if (json.byteLength > MAX_STATE_BYTES) {
    throw new StateError(tooLarge());
  }

  let value: unknown;

  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch (error) {
    throw new StateError("the link is cut short or damaged.", { cause: error });
  }
  return checkState(value);
}

// The problem with one file's name, for the field that edits it, or undefined when it is fine.
export function fileNameProblem(files: readonly PlaygroundFile[], index: number): string | undefined {
  const path = files[index]?.path.trim() ?? "";

  if (path === "") {
    return "Name the file. Its extension, such as .html or .vue, picks how frisket reads it.";
  }
  if (files.some((file, other) => other !== index && file.path.trim() === path)) {
    return `Another file is named ${path}. Give each file its own name.`;
  }
  return undefined;
}

function checkState(value: unknown): PlaygroundState {
  if (!isRecord(value)) {
    throw new StateError("the link holds no playground state.");
  }

  const { css, files, keep, dropUnreferenced, minify } = value;

  if (typeof css !== "string" || typeof keep !== "string") {
    throw new StateError("the link is missing the stylesheet or the keep list.");
  }
  if (typeof dropUnreferenced !== "boolean" || typeof minify !== "boolean") {
    throw new StateError("the link is missing the options.");
  }
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    throw new StateError(`the link must hold between 1 and ${MAX_FILES} markup files.`);
  }

  const checked = files.map((file: unknown) => {
    if (!isRecord(file) || typeof file.path !== "string" || typeof file.text !== "string") {
      throw new StateError("the link holds a markup file with no name or text.");
    }
    return { path: file.path, text: file.text };
  });

  return { css, files: checked, keep, dropUnreferenced, minify };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tooLarge(): string {
  return `the link holds more than ${MAX_STATE_BYTES / 1_000_000} MB, more than this playground reads.`;
}

// Exported for its test: the limit stops a stream that would never end.
export async function readAll(
  stream: ReadableStream<Uint8Array>,
  limit = Number.POSITIVE_INFINITY,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;

  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- a stream gives one chunk after another
    const { done, value } = await reader.read();

    if (done) {
      break;
    }
    length += value.byteLength;
    if (length > limit) {
      break;
    }
    chunks.push(value);
  }
  if (length > limit) {
    await reader.cancel();
    throw new StateError(tooLarge());
  }

  const bytes = new Uint8Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const CHUNK = 0x8000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";

  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new StateError("the link is cut short or damaged.");
  }

  let binary: string;

  try {
    binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  } catch (error) {
    throw new StateError("the link is cut short or damaged.", { cause: error });
  }
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
