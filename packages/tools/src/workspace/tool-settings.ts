import type { WorkspacePackage } from "./discover.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads what a package's manifest tells `hub` about running its scripts, `codenhub.tools`.
 * @param workspacePackage Package to inspect.
 * @returns The settings, unvalidated, or `undefined` when the manifest has none.
 * @throws When `codenhub.tools` is not an object.
 */
export function readToolSettings({ manifest, name }: WorkspacePackage): Readonly<Record<string, unknown>> | undefined {
  const tools = isRecord(manifest.codenhub) ? manifest.codenhub.tools : undefined;
  if (tools !== undefined && !isRecord(tools)) {
    throw new Error(`Invalid codenhub.tools in ${name}: expected an object.`);
  }
  return tools;
}
