/**
 * Browser and Web API error preset: common DOMException names mapped to safe feedback.
 *
 * @packageDocumentation
 */

import { createErrorRegistry, freezeRegistry } from "../registry";
import { browserErrorNames } from "./browser-names";
import { browserErrorPatterns } from "./browser-patterns";

export { browserErrorPatterns, browserErrorNames };

const registry = createErrorRegistry();

registry.names.addList(Object.entries(browserErrorNames));
registry.patterns.addList(browserErrorPatterns);

/**
 * An opt-in, read-only error registry pre-populated with mappings for common browser and Web API errors.
 *
 * Includes name mappings for DOMException types (e.g., `AbortError`, `TimeoutError`, `QuotaExceededError`)
 * and pattern mappings for a failed fetch and a failed dynamic import.
 *
 * Importing this registry preset does not access or require browser/DOM globals.
 */
export const browserErrorRegistry = freezeRegistry(registry);
