/** What {@link createWebauthn} accepts. */
export interface WebauthnOptions {
  /** TODO: describe the first option. */
  placeholder?: string;
}

/**
 * TODO: describe what this creates and why a consumer would call it.
 * @param options TODO: describe the options.
 * @returns TODO: describe the result.
 */
export function createWebauthn(options: WebauthnOptions = {}): string {
  return options.placeholder ?? "webauthn";
}
