import { describe, expect, it } from "vitest";

import { packageInfo, worktree } from "../server/fixtures.ts";
import type { PackageInfo, SizeRecord, UnreleasedCommit } from "../shared/types.ts";
import { createCommitLists, createSizeRecords } from "./records.ts";

/** A promise the test settles when it chooses. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

const sized = (sha256: string): PackageInfo =>
  packageInfo({ size: { bundler: "rolldown", entrypoints: { ".": { gzip: 1, minified: 2, sha256 } } } });

const record: SizeRecord = { bundler: "rolldown", entrypoints: { ".": { gzip: 1, minified: 2 } } };

describe("createSizeRecords", () => {
  it("has nothing for a package until asked, then shows it loading and then the record", async () => {
    const answer = deferred<SizeRecord | string>();
    const asked: string[][] = [];
    let changes = 0;
    const records = createSizeRecords(
      (path, name) => {
        asked.push([path, name]);
        return answer.promise;
      },
      () => (changes += 1),
    );
    const info = sized("a");
    expect(records.get(worktree(), info)).toBeUndefined();
    const loading = records.load(worktree(), info);
    expect(records.get(worktree(), info)).toBe("loading");
    expect(changes).toBe(1);
    answer.resolve(record);
    await loading;
    expect(records.get(worktree(), info)).toEqual(record);
    expect(changes).toBe(2);
    expect(asked).toEqual([["/repo", "@codenhub/error"]]);
  });

  it("keeps why a record could not be read", async () => {
    const records = createSizeRecords(
      async () => "No size record.",
      () => {},
    );
    await records.load(worktree(), sized("a"));
    expect(records.get(worktree(), sized("a"))).toBe("No size record.");
  });

  it("forgets the record once the package's bundle changes, so a new build is asked for again", async () => {
    const records = createSizeRecords(
      async () => record,
      () => {},
    );
    await records.load(worktree(), sized("a"));
    expect(records.get(worktree(), sized("b"))).toBeUndefined();
    expect(records.get(worktree({ path: "/other" }), sized("a"))).toBeUndefined();
    expect(records.get(worktree(), sized("a"))).toEqual(record);
  });
});

const commits: UnreleasedCommit[] = [{ date: "2026-12-09T12:00:00-03:00", hash: "abc", subject: "fix: x" }];

describe("createCommitLists", () => {
  it("asks once per read of the worktree's packages and shows the list when it arrives", async () => {
    const answer = deferred<UnreleasedCommit[] | null>();
    let asked = 0;
    let changes = 0;
    const lists = createCommitLists(
      () => {
        asked += 1;
        return answer.promise;
      },
      () => (changes += 1),
    );
    const read = worktree({ packagesReadAt: "2026-12-09T12:00:00.000Z" });
    expect(lists.get(read, packageInfo())).toBeNull();
    expect(lists.get(read, packageInfo())).toBeNull();
    expect(asked).toBe(1);
    answer.resolve(commits);
    await settled();
    expect(changes).toBe(1);
    expect(lists.get(read, packageInfo())).toEqual(commits);
    expect(asked).toBe(1);
  });

  it("keeps the last list while the next read's list loads", async () => {
    const answers = [deferred<UnreleasedCommit[] | null>(), deferred<UnreleasedCommit[] | null>()];
    let asked = 0;
    const lists = createCommitLists(
      () => answers[asked++]!.promise,
      () => {},
    );
    lists.get(worktree({ packagesReadAt: "1" }), packageInfo());
    answers[0]!.resolve(commits);
    await settled();
    expect(lists.get(worktree({ packagesReadAt: "2" }), packageInfo())).toEqual(commits);
    expect(asked).toBe(2);
  });

  it("drops a list that arrives after a newer read was asked for", async () => {
    const answers = [deferred<UnreleasedCommit[] | null>(), deferred<UnreleasedCommit[] | null>()];
    let asked = 0;
    let changes = 0;
    const lists = createCommitLists(
      () => answers[asked++]!.promise,
      () => (changes += 1),
    );
    lists.get(worktree({ packagesReadAt: "1" }), packageInfo());
    lists.get(worktree({ packagesReadAt: "2" }), packageInfo());
    answers[0]!.resolve(commits);
    await settled();
    expect(changes).toBe(0);
    expect(lists.get(worktree({ packagesReadAt: "2" }), packageInfo())).toBeNull();
  });

  it("shows none when the worktree's hub does not list them", async () => {
    const lists = createCommitLists(
      async () => null,
      () => {},
    );
    lists.get(worktree({ packagesReadAt: "1" }), packageInfo());
    await settled();
    expect(lists.get(worktree({ packagesReadAt: "1" }), packageInfo())).toBeNull();
  });

  it("keeps what it had and waits for the next read when the app cannot be reached", async () => {
    const answers = [deferred<UnreleasedCommit[] | null>(), deferred<UnreleasedCommit[] | null>()];
    let asked = 0;
    let changes = 0;
    const lists = createCommitLists(
      () => answers[asked++]!.promise,
      () => (changes += 1),
    );
    lists.get(worktree({ packagesReadAt: "1" }), packageInfo());
    answers[0]!.resolve(commits);
    await settled();
    lists.get(worktree({ packagesReadAt: "2" }), packageInfo());
    answers[1]!.reject(new TypeError("Failed to fetch"));
    await settled();
    expect(changes).toBe(1);
    expect(lists.get(worktree({ packagesReadAt: "2" }), packageInfo())).toEqual(commits);
    expect(asked).toBe(2);
  });
});

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
