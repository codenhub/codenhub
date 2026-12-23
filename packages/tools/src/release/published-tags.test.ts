import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  collectReleases,
  fetchReleaseTags,
  listTagDates,
  listTags,
  resolveLatestPublishedTag,
  runGit,
  type GitRunner,
} from "./published-tags.ts";

describe("fetchReleaseTags", () => {
  it("runs a forced tag fetch from origin", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({ isSuccess: true, stdout: "" });
    await expect(fetchReleaseTags("/repo", git)).resolves.toBeUndefined();
    // Bounded, so a stalled network fails the fetch instead of holding the run for git's own minutes.
    expect(git).toHaveBeenCalledWith(["fetch", "--quiet", "--tags", "--force", "origin"], "/repo", 120_000);
  });

  it("gives git's own words on one line when the fetch fails", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({
      isSuccess: false,
      output: "ssh: connection refused\nfatal: Could not read from remote repository.\n\nPlease check\n",
      stdout: "",
    });
    await expect(fetchReleaseTags("/repo", git)).resolves.toBe(
      "ssh: connection refused fatal: Could not read from remote repository. Please check",
    );
  });

  it("names the time limit only when the fetch ran into it", async () => {
    const git = vi
      .fn<GitRunner>()
      .mockResolvedValue({ didTimeOut: true, isSuccess: false, output: "remote: Counting objects\n", stdout: "" });
    await expect(fetchReleaseTags("/repo", git)).resolves.toBe("it did not finish within 2 minutes");
  });

  it("says so when git gives no reason", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({ isSuccess: false, output: "\n", stdout: "" });
    await expect(fetchReleaseTags("/repo", git)).resolves.toBe("git gave no reason");
  });

  // Run by a real git, which prints each of these addresses in its own way. Port `bad` fails before any network.
  it.each([
    ["a login", "https://user:PLACEHOLDER@127.0.0.1:bad/x.git"],
    ["a login with no password", "https://PLACEHOLDER@127.0.0.1:bad/x.git"],
    ["a login holding a slash", "https://user:1/PLACEHOLDER@127.0.0.1:bad/x.git"],
    ["a login holding a line break", "https://user:1/PLACE\nHOLDER@127.0.0.1:bad/x.git"],
    ["a query", "https://127.0.0.1:bad/x.git?token=PLACEHOLDER"],
    ["a query holding an apostrophe", "https://127.0.0.1:bad/x.git?token=PLACE'HOLDER"],
    ["a query holding a line break", "https://127.0.0.1:bad/x.git?token=PLACE\nHOLDER"],
  ])("leaves git's words out when the address of origin has %s", async (_name, address) => {
    await expect(fetchFrom(address)).resolves.toBe(
      "git's reason is left out, since the address of origin may hold a login; `git fetch --tags origin` shows it",
    );
  });

  it.each([
    "https://github.com/codenhub/codenhub.git",
    "https://example.com:8443/a/b-c_d.git",
    "ssh://git@example.com:22/x.git",
    "git@github.com:codenhub/codenhub.git",
    "C:\\repos\\my repo",
    "/srv/git/x.git",
  ])("gives git's words when the address of origin is %s", async (address) => {
    const git = vi.fn<GitRunner>(async (args) =>
      args[0] === "remote"
        ? { isSuccess: true, stdout: `${address}\n` }
        : { isSuccess: false, output: "fatal: early EOF\n", stdout: "" },
    );
    await expect(fetchReleaseTags("/repo", git)).resolves.toBe("fatal: early EOF");
  });

  const REDIRECTS = [
    ["a login", "http://user:PLACEHOLDER@127.0.0.1/login", "http://***"],
    ["a query", "http://127.0.0.1/login?state=PLACEHOLDER", "http://127.0.0.1/login?***"],
    ["a query holding an at sign", "http://127.0.0.1/login?state=PLACE@HOLDER", "http://***"],
  ] as const;

  it.each(REDIRECTS)("hides %s in the address of a redirect git prints", async (_name, target, shown) => {
    const git = vi.fn<GitRunner>().mockResolvedValue({
      isSuccess: false,
      output: `fatal: unable to update url base from redirection:\n  asked for: http://127.0.0.1/x.git\n   redirect: ${target}\n`,
      stdout: "",
    });
    await expect(fetchReleaseTags("/repo", git)).resolves.toBe(
      `fatal: unable to update url base from redirection: asked for: http://127.0.0.1/x.git redirect: ${shown}`,
    );
  });

  // Whether git prints the login of a redirect depends on the curl it was built with, so only its absence is certain.
  it.each(REDIRECTS)("shows no secret when a server redirects a real git to %s", async (_name, target) => {
    // Any other path answers with a page, so git reports the redirect it cannot use.
    const server = createServer((request, response) => {
      const isRepository = request.url?.startsWith("/x.git") === true;
      const { port } = server.address() as AddressInfo;
      response.writeHead(isRepository ? 302 : 200, { location: target.replace("127.0.0.1", `127.0.0.1:${port}`) });
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const reason = await fetchFrom(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x.git`);
      expect(reason).toContain("redirect: http://");
      expect(reason).not.toMatch(/PLACE|HOLDER/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("reads the reason from a real git", async () => {
    // A path git refuses without reaching a network.
    await expect(fetchFrom("./missing")).resolves.toMatch(/^fatal: '.*missing' does not appear to be a git/);
  });
});

/** Fetches with a real git, in a new repository whose origin is `address`. */
async function fetchFrom(address: string): Promise<string | undefined> {
  const directory = await mkdtemp(path.join(tmpdir(), "tools-tags-"));
  // Git translates its messages.
  vi.stubEnv("LC_ALL", "C");
  try {
    await runGit(["init", "--quiet"], directory);
    await runGit(["config", "remote.origin.url", address], directory);
    return await fetchReleaseTags(directory);
  } finally {
    vi.unstubAllEnvs();
    await rm(directory, { force: true, recursive: true });
  }
}

describe("runGit", () => {
  it("reports a git that ran past its time as timed out", async () => {
    const outcome = await runGit(["-c", "alias.wait=!sleep 20", "wait"], tmpdir(), 1_000);
    expect(outcome).toMatchObject({ didTimeOut: true, isSuccess: false });
  });
});

describe("listTags", () => {
  it("splits tag output into trimmed, non-empty lines", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({
      isSuccess: true,
      stdout: "@codenhub/error@0.3.0\n@codenhub/error@0.2.0\n\n",
    });
    await expect(listTags("/repo", git)).resolves.toEqual(["@codenhub/error@0.3.0", "@codenhub/error@0.2.0"]);
  });

  it("throws when git fails, rather than reporting an empty tag list", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({ isSuccess: false, stdout: "" });
    await expect(listTags("/repo", git)).rejects.toThrow("Could not list git tags");
  });
});

describe("resolveLatestPublishedTag", () => {
  it("picks the newest version for the named package", () => {
    const tags = ["@codenhub/error@0.2.0", "@codenhub/error@0.10.0", "@codenhub/error@0.3.0"];
    expect(resolveLatestPublishedTag("@codenhub/error", tags)).toBe("@codenhub/error@0.10.0");
  });

  it("ignores tags for other packages", () => {
    const tags = ["@codenhub/icons@1.0.0", "@codenhub/error@0.1.0"];
    expect(resolveLatestPublishedTag("@codenhub/error", tags)).toBe("@codenhub/error@0.1.0");
  });

  it("ignores a package name that is a prefix of another package's tag", () => {
    const tags = ["@codenhub/error-extra@1.0.0"];
    expect(resolveLatestPublishedTag("@codenhub/error", tags)).toBeUndefined();
  });

  it("returns undefined when the package has never published", () => {
    expect(resolveLatestPublishedTag("@codenhub/error", ["@codenhub/icons@1.0.0"])).toBeUndefined();
  });

  it("skips a pre-release newer than the latest stable release", () => {
    const tags = ["@codenhub/error@0.3.0", "@codenhub/error@0.3.1-beta.1", "@codenhub/error@1.0.0-rc.1"];
    expect(resolveLatestPublishedTag("@codenhub/error", tags)).toBe("@codenhub/error@0.3.0");
  });

  it("treats a package with only pre-release tags as unpublished", () => {
    expect(resolveLatestPublishedTag("@codenhub/error", ["@codenhub/error@0.1.0-beta.1"])).toBeUndefined();
  });

  it("ignores tags that are not release tags", () => {
    expect(resolveLatestPublishedTag("@codenhub/error", ["v1.0.0", "release"])).toBeUndefined();
  });
});

describe("listTagDates", () => {
  it("maps each tag to the date git reports for it", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({
      isSuccess: true,
      stdout: "@codenhub/error@0.3.0\t2026-10-09T12:00:00+00:00\n\n",
    });
    await expect(listTagDates("/repo", git)).resolves.toEqual(
      new Map([["@codenhub/error@0.3.0", "2026-10-09T12:00:00+00:00"]]),
    );
    // The peeled date covers an annotated tag; the plain one a lightweight tag.
    expect(git).toHaveBeenCalledWith(
      [
        "for-each-ref",
        "--format=%(refname:short)%09%(*committerdate:iso-strict)%(committerdate:iso-strict)",
        "refs/tags",
      ],
      "/repo",
    );
  });

  it("throws on a tag with no commit date, rather than leaving its release out", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({ isSuccess: true, stdout: "@codenhub/error@0.3.0\t\n" });
    await expect(listTagDates("/repo", git)).rejects.toThrow('tag "@codenhub/error@0.3.0"');
  });

  it("throws when git fails, rather than reporting no tags", async () => {
    const git = vi.fn<GitRunner>().mockResolvedValue({ isSuccess: false, stdout: "" });
    await expect(listTagDates("/repo", git)).rejects.toThrow("Could not list git tags");
  });
});

describe("collectReleases", () => {
  it("lists one package's releases, newest version first, marking pre-releases", () => {
    const tagDates = new Map([
      // Dated after 0.10.0, so only a version sort puts it last.
      ["@codenhub/error@0.2.0", "2026-10-05T00:00:00+00:00"],
      ["@codenhub/error@0.10.0", "2026-10-01T00:00:00+00:00"],
      ["@codenhub/error@0.10.1+build.5", "2026-10-02T00:00:00+00:00"],
      ["@codenhub/error@0.11.0-beta.1", "2026-10-10T00:00:00+00:00"],
      ["@codenhub/errors@1.0.0", "2026-10-11T00:00:00+00:00"],
      ["v1.0.0", "2026-01-01T00:00:00+00:00"],
    ]);

    expect(collectReleases("@codenhub/error", tagDates)).toEqual([
      { date: "2026-10-10T00:00:00+00:00", isPrerelease: true, version: "0.11.0-beta.1" },
      { date: "2026-10-02T00:00:00+00:00", isPrerelease: false, version: "0.10.1+build.5" },
      { date: "2026-10-01T00:00:00+00:00", isPrerelease: false, version: "0.10.0" },
      { date: "2026-10-05T00:00:00+00:00", isPrerelease: false, version: "0.2.0" },
    ]);
  });
});
