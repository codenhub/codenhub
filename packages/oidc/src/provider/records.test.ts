import { describe, expect, it } from "vitest";

import {
  readAccessTokenRecord,
  readCodeConsumption,
  readCodeRecord,
  readInteractionRecord,
  readRefreshTokenConsumption,
  readRefreshTokenRecord,
} from "./records";
import type { AccessTokenRecord, CodeRecord, InteractionRecord, RefreshTokenRecord } from "./types";

const interaction: InteractionRecord = {
  clientId: "web",
  redirectUri: "https://app.example/cb",
  scopes: ["openid"],
  prompt: [],
  extensions: { tenant: "a" },
  createdAt: 1_800_000_000,
  expiresAt: 1_800_000_600,
};
const code: CodeRecord = {
  grantId: "grant-1",
  clientId: "web",
  redirectUri: "https://app.example/cb",
  scopes: ["openid"],
  subject: "user-1",
  authTime: 1_800_000_000,
  amr: ["pwd"],
  expiresAt: 1_800_000_600,
};
const accessToken: AccessTokenRecord = {
  grantId: "grant-1",
  clientId: "web",
  subject: "user-1",
  scopes: ["openid", "read:orders"],
  audience: ["https://api.example"],
  expiresAt: 1_800_000_600,
};
const refreshToken: RefreshTokenRecord = {
  grantId: "grant-1",
  clientId: "web",
  subject: "user-1",
  scopes: ["openid", "offline_access"],
  authTime: 1_800_000_000,
  expiresAt: 1_800_000_600,
};

/** Each reader, the store method its message names, and a valid record. */
const READERS = [
  ["consumeInteraction", (value: unknown) => readInteractionRecord(value as InteractionRecord), interaction],
  ["consumeCode", (value: unknown) => readCodeRecord(value as CodeRecord), code],
  ["findAccessToken", (value: unknown) => readAccessTokenRecord(value as AccessTokenRecord), accessToken],
  ["consumeRefreshToken", (value: unknown) => readRefreshTokenRecord(value as RefreshTokenRecord), refreshToken],
] as const;

describe("store record readers", () => {
  it.each(READERS)("%s: passes a valid record and a store's own members", (_source, read, valid) => {
    expect(read({ ...valid, insertedAt: "2026-11-28 10:00:00" })).toEqual({
      ...valid,
      insertedAt: "2026-11-28 10:00:00",
    });
  });

  it.each(READERS)("%s: refuses a record that is not an object", (source, read) => {
    expect(() => read("record")).toThrow(`OidcStore.${source}: a record that is not an object`);
  });

  it.each(
    READERS.flatMap(
      ([source, read, valid]) =>
        [
          [source, read, valid, "expiresAt", undefined, "a finite number"],
          [source, read, valid, "expiresAt", "2026-11-28T10:00:00Z", "a finite number"],
          [source, read, valid, "expiresAt", Number.NaN, "a finite number"],
          [source, read, valid, "expiresAt", null, "a finite number"],
          [source, read, valid, "clientId", 7, "a string"],
          [source, read, valid, "scopes", "openid read:orders", "an array of strings"],
          [source, read, valid, "scopes", Object.assign(["openid"], { 2: "x" }), "an array of strings"],
        ] as const,
    ),
  )("%s: refuses a record whose %s is %o", (source, read, valid, field, value, kind) => {
    expect(() => read({ ...valid, [field]: value })).toThrow(
      expect.objectContaining({
        name: "TypeError",
        message: `OidcStore.${source}: a record whose ${field} is not ${kind}`,
      }),
    );
  });

  it.each([
    [
      "an interaction's createdAt as text",
      () => readInteractionRecord({ ...interaction, createdAt: "1800000000" as never }),
      "createdAt",
    ],
    [
      "an interaction's extensions as JSON text",
      () => readInteractionRecord({ ...interaction, extensions: "{}" as never }),
      "extensions",
    ],
    [
      "an access token's audience as JSON text",
      () => readAccessTokenRecord({ ...accessToken, audience: '["https://api.example"]' as never }),
      "audience",
    ],
    ["a code's amr as a string", () => readCodeRecord({ ...code, amr: "pwd" as never }), "amr"],
    [
      "a refresh token's authTime as text",
      () => readRefreshTokenRecord({ ...refreshToken, authTime: "1800000000" as never }),
      "authTime",
    ],
  ])("refuses %s", (_name, read, field) => {
    expect(read).toThrow(`whose ${field} is not`);
  });

  it("still reads null in an optional field as absent", () => {
    const read = readAccessTokenRecord({ ...accessToken, audience: null, amr: null } as never);

    expect(read).not.toHaveProperty("audience");
    expect(read).not.toHaveProperty("amr");
    expect(read.scopes).toEqual(accessToken.scopes);
  });
});

describe("readCodeConsumption and readRefreshTokenConsumption", () => {
  const CONSUMPTION_READERS = [
    ["consumeCode", readCodeConsumption, code],
    ["consumeRefreshToken", readRefreshTokenConsumption, refreshToken],
  ] as const;

  it.each(CONSUMPTION_READERS)(
    "%s: passes undefined, a replay and a consumed record through",
    (_source, read, valid) => {
      const consume = read as (answer: unknown) => unknown;

      expect(consume(undefined)).toBeUndefined();
      expect(consume({ status: "replayed", grantId: "grant-1" })).toEqual({ status: "replayed", grantId: "grant-1" });
      expect(consume({ status: "consumed", record: valid })).toEqual({ status: "consumed", record: valid });
    },
  );

  it.each(
    CONSUMPTION_READERS.flatMap(
      ([source, read]) =>
        [
          [source, read, null, "an answer that is not an object"],
          [source, read, "replayed", "an answer that is not an object"],
          [source, read, { status: "replayed" }, "a replayed answer whose grantId is not a non-empty string"],
          [
            source,
            read,
            { status: "replayed", grantId: undefined },
            "a replayed answer whose grantId is not a non-empty string",
          ],
          [
            source,
            read,
            { status: "replayed", grantId: "" },
            "a replayed answer whose grantId is not a non-empty string",
          ],
          [
            source,
            read,
            { status: "replayed", grantId: 7 },
            "a replayed answer whose grantId is not a non-empty string",
          ],
          [source, read, { status: "used", grantId: "g" }, "an answer whose status is neither consumed nor replayed"],
          [source, read, { status: "consumed", record: null }, "a record that is not an object"],
        ] as const,
    ),
  )("%s: refuses the answer %o", (source, read, answer, problem) => {
    expect(() => (read as (answer: unknown) => unknown)(answer)).toThrow(
      expect.objectContaining({ name: "TypeError", message: `OidcStore.${source}: ${problem}` }),
    );
  });
});
