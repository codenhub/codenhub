import { describe, expect, it } from "vitest";

import { readInstalledDependencies, readInstallSettings } from "./installed-dependencies.ts";

const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

catalogs:
  default:
    direct:
      specifier: ^1.0.0
      version: 1.0.0

importers:

  .: {}

  packages/alias:
    devDependencies:
      renamed:
        specifier: npm:@scope/real@^3.0.0
        version: '@scope/real@3.0.0'

  packages/lib:
    dependencies:
      direct:
        specifier: 'catalog:'
        version: 1.0.0(peer@2.0.0)
      sibling:
        specifier: workspace:*
        version: link:../sibling

packages:

  '@scope/real@3.0.0':
    resolution: {integrity: sha512-real}

  circular@1.0.0:
    resolution: {integrity: sha512-circular}

  direct@1.0.0:
    resolution: {integrity: sha512-direct}
    peerDependencies:
      peer: ^2.0.0

  peer@2.0.0:
    resolution: {integrity: sha512-peer}

snapshots:

  '@scope/real@3.0.0': {}

  circular@1.0.0:
    optionalDependencies:
      direct: 1.0.0(peer@2.0.0)

  direct@1.0.0(peer@2.0.0):
    dependencies:
      circular: 1.0.0
      peer: 2.0.0
    transitivePeerDependencies:
      - supports-color

  peer@2.0.0: {}
`;

const identify = (text: string, ...locations: string[]): string => readInstalledDependencies(text).identify(locations);

describe("readInstalledDependencies", () => {
  it.each([
    ["a direct dependency", "sha512-direct", ["packages/lib"]],
    ["a dependency of a dependency", "sha512-circular", ["packages/lib"]],
    ["a peer", "sha512-peer", ["packages/lib"]],
    ["the package behind an alias", "sha512-real", ["packages/alias"]],
    ["a setting", "autoInstallPeers: true", ["."]],
  ])("notices a change to %s", (_, changed, locations) => {
    const text = LOCKFILE.replace(changed, "changed");
    expect(text).not.toBe(LOCKFILE);

    expect(identify(text, ...locations)).not.toBe(identify(LOCKFILE, ...locations));
  });

  it.each([
    ["another package's dependency", LOCKFILE.replace("sha512-real", "changed")],
    ["the catalog alone", LOCKFILE.replace("      specifier: ^1.0.0\n      version: 1.0.0", "      specifier: ^1.0.1")],
    ["Windows line endings", LOCKFILE.replaceAll("\n", "\r\n")],
  ])("keeps the ID after a change to %s", (_, text) => {
    expect(text).not.toBe(LOCKFILE);

    expect(identify(text, "packages/lib")).toBe(identify(LOCKFILE, "packages/lib"));
  });

  it("ignores the order and repetition of the packages asked for", () => {
    expect(identify(LOCKFILE, ".", "packages/lib", ".")).toBe(identify(LOCKFILE, "packages/lib", "."));
  });

  it.each([
    ["a package pnpm did not install", LOCKFILE, "packages/new"],
    ["a dependency without an entry", LOCKFILE.replace("peer@2.0.0: {}", "peer@2.0.1: {}"), "packages/lib"],
    ["another format", "installed", "packages/lib"],
  ])("covers the whole file for %s", (_, text, location) => {
    expect(identify(`${text}# changed\n`, location)).not.toBe(identify(text, location));
  });
});

describe("readInstallSettings", () => {
  const WORKSPACE = "packages:\n  - packages/*\n\n# Versions\ncatalog:\n  a: ^1.0.0\n\nallowBuilds:\n  esbuild: true\n";

  it("keeps what shapes an install, without versions and comments", () => {
    expect(readInstallSettings(WORKSPACE)).toBe("packages:\n  - packages/*\nallowBuilds:\n  esbuild: true");
    expect(readInstallSettings(WORKSPACE.replaceAll("\n", "\r\n"))).toBe(readInstallSettings(WORKSPACE));
  });
});
