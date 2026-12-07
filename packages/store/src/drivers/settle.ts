/**
 * Waits for every promise, then rejects with the first failure, so a caller that sees the rejection
 * knows no call it started is still running.
 */
export async function settleAll(calls: readonly Promise<unknown>[]): Promise<void> {
  for (const result of await Promise.allSettled(calls)) {
    if (result.status === "rejected") {
      throw result.reason;
    }
  }
}
