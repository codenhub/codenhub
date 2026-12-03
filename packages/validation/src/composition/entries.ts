/*
 * The entries of a `record` and of a `map`, which validate alike: the key, then the value, each entry's
 * issues at the place of the entry, and a key two entries end up sharing reported, not dropped.
 */
import { refuseRepeated } from "../core/keys";
import { nested } from "../core/result";
import {
  cap,
  count,
  cut,
  FAIL,
  MAX_ISSUES,
  report,
  straighten,
  under,
  weightSince,
  type Pending,
  type Run,
  type Tools,
} from "../core/run";
import type { Message, ValidationPathSegment } from "../core/types";

/** Every entry places its own issues, since the ones about its key are not below it. */
const PLACED: readonly undefined[] = [];

/**
 * Validates the entries of a collection: `names` and `items` hold the key and the value of each, read
 * before anything runs, and `segments` the place of each in a path.
 *
 * The key is validated first and then the value, whatever the key gave, so one run reports both. What
 * the key's validator found is held behind one `invalid_key` issue at the entry, so a bad key is not
 * mistaken for a bad value at the same path. `inspect` is then shown the key that was produced, and may
 * report it or throw. `put` adds an entry that passed to `output` and says whether it did: a key an
 * earlier entry already has is reported, after the issues of the entries, since which entries passed is
 * known only once every one of them has settled.
 */
export function settleEntries<TOutput>(
  names: readonly unknown[],
  items: readonly unknown[],
  segments: readonly ValidationPathSegment[],
  runKey: Run,
  runValue: Run,
  tools: Tools | undefined,
  message: Message | undefined,
  accept: (value: unknown) => unknown,
  put: (output: TOutput, key: unknown, value: unknown) => boolean,
  output: TOutput,
  inspect?: (key: unknown, message: Message | undefined, segment: ValidationPathSegment) => void,
): unknown {
  const length = names.length;
  const start = count();
  const produced: unknown[] = [];
  const values: unknown[] = [];
  let mark = start;
  let weight = 0;
  let index = 0;
  let pendings: Pending[] | undefined;
  let marks: number[] | undefined;

  const badKey = (from: number, segment: ValidationPathSegment): void => {
    report("invalid_key", { issues: straighten(cut(from) ?? []).map(nested) }, message, segment);
  };

  const queue = (pending: Pending, offset: number): void => {
    (pendings ??= []).push(pending);
    (marks ??= []).push(offset);
  };

  const onValue = (
    entryIndex: number,
    key: unknown,
    value: unknown,
    valueMark: number,
    segment: ValidationPathSegment,
  ): unknown => {
    if (value === FAIL) {
      under(valueMark, segment);
    }
    // A key `inspect` refuses, such as `__proto__` in a record, keeps its entry out of the output, so a later
    // key that comes out the same is not reported as its repeat.
    const before = count();
    if (key !== FAIL && inspect !== undefined) {
      inspect(key, message, segment);
    }
    values[entryIndex] = count() > before ? FAIL : value;
    return value;
  };

  const onKey = (entryIndex: number, key: unknown, from: number, segment: ValidationPathSegment): unknown => {
    produced[entryIndex] = key;
    if (key === FAIL) {
      badKey(from, segment);
    }
    const valueMark = count();
    const value = runValue(items[entryIndex]);
    return tools !== undefined && tools.is(value)
      ? tools.after(valueMark, value, (later, vFrom) => onValue(entryIndex, key, later, vFrom, segment))
      : onValue(entryIndex, key, value, valueMark, segment);
  };

  for (; index < length && weight < MAX_ISSUES; index += 1) {
    const segment = segments[index] as ValidationPathSegment;
    const key = runKey(names[index]);
    if (tools !== undefined && tools.is(key)) {
      const entryIndex = index;
      queue(
        tools.after(mark, key, (later, from) => onKey(entryIndex, later, from, segment)),
        mark - start,
      );
      continue;
    }
    produced[index] = key;
    if (key === FAIL) {
      badKey(mark, segment);
    }
    const valueMark = count();
    const value = runValue(items[index]);
    if (tools !== undefined && tools.is(value)) {
      const entryIndex = index;
      queue(
        tools.after(valueMark, value, (later, vFrom) => onValue(entryIndex, key, later, vFrom, segment)),
        valueMark - start,
      );
      if (valueMark > mark) {
        weight += weightSince(mark);
        mark = valueMark;
      }
      continue;
    }
    onValue(index, key, value, valueMark, segment);
    const now = count();
    if (now > mark) {
      weight += weightSince(mark);
      mark = now;
    }
  }

  const finish = (from: number, isCut: boolean): unknown => {
    for (let i = 0; i < index; i += 1) {
      const val = values[i];
      if (val !== FAIL && produced[i] !== FAIL && !put(output, produced[i], val) && count() - from <= MAX_ISSUES) {
        refuseRepeated(message, segments[i] as ValidationPathSegment);
      }
    }
    return count() > from ? cap(from, message, isCut) : accept(output);
  };

  return pendings !== undefined
    ? (tools as Tools).join(start, pendings, PLACED, marks as number[], () => finish(0, index < length))
    : finish(start, index < length);
}
