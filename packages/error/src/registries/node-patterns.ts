import type { ErrorFeedback } from "../types";

const nodeErrorPatternDefinitions: readonly (readonly [RegExp, ErrorFeedback])[] = [
  [
    // The whole message of a failed built-in fetch. It is reached only when the cause carries
    // no registered code, so the failure is not known to be transient.
    /^fetch failed$/i,
    {
      message:
        "We couldn't complete a request to a service this depends on. Check whether it went through before trying again.",
      messageKey: "error.node.network.requestFailed",
      source: "node.network",
    },
  ] as const,
];

/**
 * Read-only heuristic pattern mappings for Node.js network failures.
 *
 * Identifies a failed built-in `fetch` whose cause carries no registered code.
 */
export const nodeErrorPatterns: readonly (readonly [RegExp, Readonly<ErrorFeedback>])[] = Object.freeze(
  nodeErrorPatternDefinitions.map(([pattern, feedback]) =>
    Object.freeze([Object.freeze(pattern) as RegExp, Object.freeze({ ...feedback })] as const),
  ),
);
