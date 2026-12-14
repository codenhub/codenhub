/**
 * Node.js error preset: network failures from sockets, DNS, `fetch`, and `AbortSignal` mapped to safe feedback.
 *
 * @packageDocumentation
 */

import { createErrorRegistry, freezeRegistry } from "../registry";
import { nodeErrorCodes } from "./node-codes";
import { nodeErrorNames } from "./node-names";
import { nodeErrorPatterns } from "./node-patterns";

export { nodeErrorPatterns, nodeErrorCodes, nodeErrorNames };

const registry = createErrorRegistry();

registry.codes.addList(Object.entries(nodeErrorCodes));
registry.names.addList(Object.entries(nodeErrorNames));
registry.patterns.addList(nodeErrorPatterns);

/**
 * An opt-in, read-only error registry pre-populated with mappings for Node.js network failures.
 *
 * Includes code mappings for socket, DNS, and built-in `fetch` failures (e.g., `ECONNREFUSED`,
 * `ENOTFOUND`, `UND_ERR_CONNECT_TIMEOUT`), name mappings for the `TimeoutError` and `AbortError` an
 * `AbortSignal` raises, and a pattern mapping for a failed `fetch` with no recognized cause.
 *
 * Importing this preset does not access Node.js globals or built-in modules.
 */
export const nodeErrorRegistry = freezeRegistry(registry);
