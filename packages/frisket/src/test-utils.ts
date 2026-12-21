/* A test of how work grows with its input, in place of a bound on its time,
   which a busy machine passes without any regression: the whole suite run
   twice side by side took 1,210 to 1,732 ms for readers bound to 1,000 ms.
   Both sizes run in the same test, so a slow machine slows them alike. Work
   that grows linearly takes about 16 times as long at 16 times the input, and
   quadratic work about 256 times, so 64 tells one from the other. */

/** How many times the input grows from the small run to the large. */
export const SCALE = 16;

/** The most a linear reader may grow at {@link SCALE} times the input. */
export const MAX_GROWTH = 64;

const RUNS = 7;

const MIN_RUNS = 3;

/**
 * How many times longer `work(SCALE)` takes than `work(1)`, the fastest of a few runs at each size,
 * after one to warm up, so a pause from the machine or the garbage collector in one run does not
 * count. The sizes take turns, so a stretch of load on the machine slows both alike: run all of
 * one size first and the other can land in a busier stretch, which on three suites run side by
 * side measured a linear reader at 85. It stops once the growth is within {@link MAX_GROWTH} after
 * {@link MIN_RUNS} turns, since more runs only lower the fastest.
 *
 * @param work - The work at `scale` times its smallest input, which checks its own result.
 */
export async function growth(work: (scale: number) => unknown): Promise<number> {
  const timed = async (scale: number): Promise<number> => {
    const start = performance.now();

    await work(scale);

    return performance.now() - start;
  };

  await timed(1);
  await timed(SCALE);

  let small = Number.POSITIVE_INFINITY;
  let large = Number.POSITIVE_INFINITY;

  for (let run = 0; run < RUNS && (run < MIN_RUNS || large / small >= MAX_GROWTH); run++) {
    // oxlint-disable-next-line no-await-in-loop -- runs at once would slow each other
    small = Math.min(small, await timed(1));
    // oxlint-disable-next-line no-await-in-loop -- as above
    large = Math.min(large, await timed(SCALE));
  }

  return large / Math.max(small, 0.01);
}
