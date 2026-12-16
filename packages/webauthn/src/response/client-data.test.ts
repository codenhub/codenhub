import { describe, expect, it } from "vitest";

import { MAX_CLIENT_DATA_BYTES, readClientData } from "./client-data";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const json = (value: unknown): Uint8Array => encode(JSON.stringify(value));

const CHALLENGE = "o3mm9u6vuaVeN4wRgDTidR5oL6ufLTCrE9ISVYbOGUc";
const ORIGIN = "https://id.example.com";

// The order and members Chrome writes, with the member it adds to keep parsers from assuming a fixed form.
const CHROME_CREATE =
  `{"type":"webauthn.create","challenge":"${CHALLENGE}","origin":"${ORIGIN}","crossOrigin":false,` +
  `"other_keys_can_be_added_here":"do not compare clientDataJSON against a template. See https://goo.gl/yabPex"}`;

const MALFORMED = { ok: false, reason: "malformed" };

describe("readClientData", () => {
  it("reads the type, challenge, origin and crossOrigin, ignoring other members", () => {
    expect(readClientData(encode(CHROME_CREATE))).toEqual({
      ok: true,
      value: {
        type: "webauthn.create",
        challenge: CHALLENGE,
        origin: ORIGIN,
        crossOrigin: false,
        topOrigin: undefined,
      },
    });
  });

  it("reads a cross-origin call's top origin", () => {
    const bytes = json({
      type: "webauthn.get",
      challenge: CHALLENGE,
      origin: ORIGIN,
      crossOrigin: true,
      topOrigin: "https://shop.example",
    });

    expect(readClientData(bytes)).toMatchObject({
      ok: true,
      value: { crossOrigin: true, topOrigin: "https://shop.example" },
    });
  });

  it("reads a missing crossOrigin as false, as clients before Level 2 omit it", () => {
    const bytes = json({ type: "webauthn.get", challenge: CHALLENGE, origin: ORIGIN });

    expect(readClientData(bytes)).toMatchObject({ ok: true, value: { crossOrigin: false, topOrigin: undefined } });
  });

  it("keeps strings exactly as written, for the checks to compare", () => {
    const bytes = json({ type: "WebAuthn.Create", challenge: `${CHALLENGE}=`, origin: `${ORIGIN}/` });

    expect(readClientData(bytes)).toMatchObject({
      ok: true,
      value: { type: "WebAuthn.Create", challenge: `${CHALLENGE}=`, origin: `${ORIGIN}/` },
    });
  });

  it(`accepts ${MAX_CLIENT_DATA_BYTES} bytes and refuses one more before parsing them`, () => {
    const base = { type: "webauthn.get", challenge: CHALLENGE, origin: ORIGIN, pad: "" };
    const padding = MAX_CLIENT_DATA_BYTES - json(base).length;
    const atLimit = json({ ...base, pad: "x".repeat(padding) });

    expect(atLimit).toHaveLength(MAX_CLIENT_DATA_BYTES);
    expect(readClientData(atLimit).ok).toBe(true);
    // A byte past the limit is refused as too large, not parsed and found malformed.
    expect(readClientData(encode(`${new TextDecoder().decode(atLimit)} `))).toEqual({ ok: false, reason: "too_large" });
  });

  const valid = { type: "webauthn.get", challenge: CHALLENGE, origin: ORIGIN };

  it.each([
    ["no type", { ...valid, type: undefined }],
    ["no challenge", { ...valid, challenge: undefined }],
    ["no origin", { ...valid, origin: undefined }],
    ["a type that is not a string", { ...valid, type: 1 }],
    ["a challenge that is not a string", { ...valid, challenge: null }],
    ["an origin that is not a string", { ...valid, origin: [ORIGIN] }],
    ["a crossOrigin that is not a boolean", { ...valid, crossOrigin: "true" }],
    ["a crossOrigin of null", { ...valid, crossOrigin: null }],
    ["a topOrigin that is not a string", { ...valid, crossOrigin: true, topOrigin: 1 }],
    ["an array", [valid]],
    ["a string", ORIGIN],
  ])("refuses %s as malformed", (_, value) => {
    expect(readClientData(json(value))).toEqual(MALFORMED);
  });

  it.each([
    [
      "a repeated member",
      `{"type":"webauthn.get","challenge":"${CHALLENGE}","origin":"${ORIGIN}","origin":"https://evil.example"}`,
    ],
    [
      "a repeated member spelled with an escape",
      `{"type":"webauthn.get","challenge":"${CHALLENGE}","origin":"${ORIGIN}","\\u006frigin":"x"}`,
    ],
    ["a leading byte order mark", `﻿${CHROME_CREATE}`],
    ["text after the object", `${CHROME_CREATE}{}`],
    ["empty input", ""],
  ])("refuses %s as malformed", (_, text) => {
    expect(readClientData(encode(text))).toEqual(MALFORMED);
  });

  it("refuses invalid UTF-8 as malformed", () => {
    const bytes = encode(CHROME_CREATE);
    bytes[bytes.indexOf(0x6f)] = 0xff;

    expect(readClientData(bytes)).toEqual(MALFORMED);
  });
});
