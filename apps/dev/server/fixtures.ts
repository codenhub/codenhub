import type { PackageInfo, Worktree } from "../shared/types.ts";

/** A package with nothing to report, for tests to change one fact of. */
export function packageInfo(fields: Partial<PackageInfo> = {}): PackageInfo {
  return {
    environments: ["browser"],
    errors: [],
    isDocumented: true,
    isPrivate: false,
    location: "packages/error",
    package: "@codenhub/error",
    release: { commitsSince: 0, isVersionRaised: false, tag: "@codenhub/error@0.4.0" },
    size: null,
    status: "active",
    translations: null,
    version: "0.4.0",
    ...fields,
  };
}

/** A clean worktree, for tests to change one fact of. */
export function worktree(fields: Partial<Worktree> = {}): Worktree {
  return {
    ahead: 0,
    behind: 0,
    branch: "main",
    changes: 0,
    head: "abcdef0123",
    isMain: true,
    isReading: false,
    packages: [],
    packagesError: null,
    packagesUnavailable: null,
    packagesReadAt: null,
    path: "/repo",
    touched: null,
    ...fields,
  };
}
