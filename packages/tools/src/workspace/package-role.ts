import type { WorkspacePackage } from "./discover.ts";

/** Folder names of the environments nested in a package, as `docs/specs/packages-development.md` defines them. */
const ENVIRONMENT_FOLDERS: ReadonlySet<string> = new Set(["debug", "demo", "dev"]);

/**
 * Whether a package is run rather than imported: an application under `apps/`, or a package's
 * `dev`, `debug`, or `demo` environment.
 * @param workspacePackage Package to judge.
 * @returns Whether it is an application or an environment.
 */
export function isApplication({ directoryName, location }: WorkspacePackage): boolean {
  return location.startsWith("apps/") || ENVIRONMENT_FOLDERS.has(directoryName);
}
