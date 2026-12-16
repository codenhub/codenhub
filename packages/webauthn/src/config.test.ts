import { describe, expect, it } from "vitest";

import { readConfig } from "./config";
import { createRelyingParty, type RelyingPartyOptions } from "./relying-party";

const BASE = { id: "example.com", name: "Example", origins: ["https://example.com"] };
const ANDROID_ORIGIN = `android:apk-key-hash:${"A".repeat(42)}E`;

describe("createRelyingParty's configuration", () => {
  it("defaults to passkeys: user verification and a discoverable credential required, EdDSA, ES256, RS256", () => {
    expect(readConfig(BASE)).toEqual({
      id: "example.com",
      name: "Example",
      origins: new Set(["https://example.com"]),
      topOrigins: new Set(),
      userVerification: "required",
      residentKey: "required",
      algorithms: [-8, -7, -257],
    });
  });

  it("takes the algorithms in the order given", () => {
    expect(readConfig({ ...BASE, algorithms: ["RS256", "Ed25519", "ES256"] }).algorithms).toEqual([-257, -19, -7]);
  });

  it.each([
    ["the RP ID itself", "example.com", "https://example.com"],
    ["a subdomain", "example.com", "https://login.eu.example.com"],
    ["a port other than 443", "example.com", "https://example.com:8443"],
    ["http: on localhost", "localhost", "http://localhost:3000"],
    ["http: on a localhost subdomain", "localhost", "http://app.localhost"],
    ["an Android app's certificate hash", "example.com", ANDROID_ORIGIN],
    ["a punycode domain", "xn--bcher-kva.example", "https://xn--bcher-kva.example"],
  ])("accepts %s as an origin", (_, id, origin) => {
    expect(readConfig({ ...BASE, id, origins: [origin] }).origins).toEqual(new Set([origin]));
  });

  it("accepts top origins on any site", () => {
    expect(readConfig({ ...BASE, topOrigins: ["https://shop.example"] }).topOrigins).toEqual(
      new Set(["https://shop.example"]),
    );
  });

  it.each([
    ["no options", undefined],
    ["an unknown option", { ...BASE, origin: "https://example.com" }],
    ["an RP ID with a scheme", { ...BASE, id: "https://example.com" }],
    ["an RP ID with a port", { ...BASE, id: "example.com:443" }],
    ["an RP ID with a path", { ...BASE, id: "example.com/login" }],
    ["an uppercase RP ID", { ...BASE, id: "Example.com" }],
    ["an RP ID with a trailing dot", { ...BASE, id: "example.com." }],
    ["an RP ID label starting with a hyphen", { ...BASE, id: "-example.com" }],
    ["an IPv4 address as the RP ID", { ...BASE, id: "192.168.0.1", origins: ["https://192.168.0.1"] }],
    ["an empty RP ID", { ...BASE, id: "" }],
    ["an RP ID that is not a string", { ...BASE, id: 1 }],
    ["an empty name", { ...BASE, name: "" }],
    ["no origins", { ...BASE, origins: [] }],
    ["origins that are not an array", { ...BASE, origins: "https://example.com" }],
    ["an origin with a trailing slash", { ...BASE, origins: ["https://example.com/"] }],
    ["an origin with a path", { ...BASE, origins: ["https://example.com/login"] }],
    ["an origin with the default port written out", { ...BASE, origins: ["https://example.com:443"] }],
    ["an uppercase origin", { ...BASE, origins: ["https://EXAMPLE.com"] }],
    ["an origin on another site", { ...BASE, origins: ["https://example.org"] }],
    ["an origin ending in the RP ID without a dot before it", { ...BASE, origins: ["https://notexample.com"] }],
    ["an origin on the RP ID's parent", { ...BASE, id: "login.example.com" }],
    ["http: on a public host", { ...BASE, origins: ["http://example.com"] }],
    ["another scheme", { ...BASE, origins: ["ftp://example.com"] }],
    ["an origin that is not a URL", { ...BASE, origins: ["example.com"] }],
    ["an Android origin with a short hash", { ...BASE, origins: ["android:apk-key-hash:AAAA"] }],
    ["an Android origin with a padded hash", { ...BASE, origins: [`${ANDROID_ORIGIN}=`] }],
    ["a top origin with a trailing slash", { ...BASE, topOrigins: ["https://shop.example/"] }],
    ["a top origin on http:", { ...BASE, topOrigins: ["http://shop.example"] }],
    ["an unknown algorithm", { ...BASE, algorithms: ["ES384"] }],
    ["an inherited name as an algorithm", { ...BASE, algorithms: ["toString"] }],
    ["an algorithm listed twice", { ...BASE, algorithms: ["ES256", "ES256"] }],
    ["no algorithms", { ...BASE, algorithms: [] }],
    ["an unknown user verification requirement", { ...BASE, userVerification: "always" }],
    ["an unknown resident key requirement", { ...BASE, residentKey: true }],
  ])("throws a TypeError for %s", (_, options) => {
    expect(() => createRelyingParty(options as unknown as RelyingPartyOptions)).toThrow(TypeError);
  });
});
