/**
 * HTTP error preset: the client and server error statuses a response can carry, mapped to safe feedback.
 *
 * @packageDocumentation
 */

import { createErrorRegistry, freezeRegistry } from "../registry";
import { httpErrorCodes } from "./http-codes";

export { httpErrorCodes };

const registry = createErrorRegistry();

registry.codes.addList(Object.entries(httpErrorCodes));

/**
 * An opt-in, read-only error registry pre-populated with mappings for HTTP error statuses.
 *
 * Pass it as the `registry` option when classifying a failed response, as in
 * `err({ code: response.status }, { registry: httpErrorRegistry })`, rather than merging it into the
 * global registry: a status is a short number that only means something for a response, and could
 * collide with another service's codes.
 */
export const httpErrorRegistry = freezeRegistry(registry);
