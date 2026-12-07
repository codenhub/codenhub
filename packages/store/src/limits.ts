/**
 * Most UTF-8 bytes in a key, prefix included: Cloudflare KV's limit, the smallest of the backends, so a
 * key that works on one driver works on every driver.
 */
export const MAX_KEY_BYTES = 512;

/**
 * Deepest nesting of arrays and objects in a stored value. Real records stay far below it; it turns a
 * circular value into a `TypeError` before the stack runs out.
 */
export const MAX_VALUE_DEPTH = 128;
