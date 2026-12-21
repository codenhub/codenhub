/** The lowest Node.js line the command and the plugins run on, as `engines.node` states it. */
export const MIN_NODE_MAJOR = 24;

export function assertNodeVersion(nodeVersion: string): void {
  if (Number.parseInt(nodeVersion, 10) < MIN_NODE_MAJOR) {
    throw new Error(`this command needs Node.js ${MIN_NODE_MAJOR} or newer; this is Node.js ${nodeVersion}.`);
  }
}
