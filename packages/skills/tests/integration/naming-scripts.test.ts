import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

const scripts = fileURLToPath(new URL("../../skills/naming/scripts/", import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "naming-scripts-"));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

// Replaces fetch with fixed answers keyed by URL, and counts requests per URL in a file the test reads back.
// RDAP has a server for .com only; .io falls back to DNS. An unlisted URL throws, so a wrong endpoint fails the
// test instead of reading as a 404.
const stub = (answers: Record<string, number | "throw" | "dns-ns" | "dns-none" | "dns-bad">) => {
  const file = path.join(temp, `stub-${Math.random().toString(36).slice(2)}.mjs`);
  const log = `${file}.log`;
  fs.writeFileSync(
    file,
    `
import { appendFileSync } from "node:fs";
const answers = ${JSON.stringify(answers)};
globalThis.fetch = async (url) => {
  appendFileSync(${JSON.stringify(log)}, url + "\\n");
  if (url === "https://data.iana.org/rdap/dns.json") {
    return Response.json({ services: [[["com"], ["https://rdap.example/com/v1/"]]] });
  }
  const answer = answers[url];
  if (answer === undefined) throw new Error("unexpected request " + url);
  if (answer === "dns-bad") return new Response("{", { status: 200 });
  if (answer === "throw") throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  if (answer === "dns-ns") return Response.json({ Status: 0, Answer: [{ data: "ns1.example." }] });
  if (answer === "dns-none") return Response.json({ Status: 3 });
  return new Response(null, { status: answer, headers: answer === 429 ? { "retry-after": "0" } : {} });
};
`,
  );
  return { file, requests: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []) };
};

const run = (script: string, args: string[], stubFile?: string) =>
  execFileSync(
    process.execPath,
    [...(stubFile ? ["--import", pathToFileURL(stubFile).href] : []), path.join(scripts, script), ...args],
    { encoding: "utf8" },
  );

describe("check-availability", () => {
  const check = (answers: Parameters<typeof stub>[0], ...args: string[]) => {
    const { file, requests } = stub(answers);
    return {
      result: JSON.parse(run("check-availability.mjs", ["--json", "--tld", "com,io", ...args, "acme"], file)),
      requests,
    };
  };

  it("should report 404 as free and 200 as taken for domains, npm, the scope, and GitHub", () => {
    const { result } = check({
      "https://rdap.example/com/v1/domain/acme.com": 200,
      "https://registry.npmjs.org/-/org/acme/package": 200,
      "https://registry.npmjs.org/acme": 404,
      "https://api.github.com/users/acme": 404,
    });
    expect(result.acme[".com"]).toEqual({ status: "taken" });
    expect(result.acme.npm).toEqual({ status: "free" });
    expect(result.acme["@scope"]).toEqual({ status: "taken" });
    expect(result.acme.github).toEqual({ status: "free" });
  });

  it("should report a rate limit as unknown after retrying, never as free", () => {
    const url = "https://registry.npmjs.org/acme";
    const { result, requests } = check({ [url]: 429 });
    expect(result.acme.npm).toEqual({ status: "unknown", detail: "HTTP 429 (rate limited)" });
    expect(requests().filter((request) => request === url)).toHaveLength(3);
  });

  it("should report a failed request as unknown with its reason", () => {
    const { result } = check({ "https://api.github.com/users/acme": "throw" });
    expect(result.acme.github).toEqual({ status: "unknown", detail: "timed out" });
  });

  it("should fall back to DNS for a domain ending with no RDAP server, trusting only name servers", () => {
    const taken = check({ "https://dns.google/resolve?name=acme.io&type=NS": "dns-ns" }).result;
    expect(taken.acme[".io"]).toEqual({ status: "taken", detail: "has name servers (DNS)" });
    const silent = check({ "https://dns.google/resolve?name=acme.io&type=NS": "dns-none" }).result;
    expect(silent.acme[".io"].status).toBe("unknown");
    const garbled = check({ "https://dns.google/resolve?name=acme.io&type=NS": "dns-bad" }).result;
    expect(garbled.acme[".io"]).toEqual({ status: "unknown", detail: "no RDAP server; DNS answer unreadable" });
  });

  it("should match domain endings case-insensitively", () => {
    const { file } = stub({ "https://rdap.example/com/v1/domain/acme.com": 404 });
    const result = JSON.parse(
      run("check-availability.mjs", ["--json", "--tld", "COM", "--skip", "npm,scope,github", "acme"], file),
    );
    expect(result.acme).toEqual({ ".com": { status: "free" } });
  });

  it("should leave out the checks named in --skip", () => {
    const { result, requests } = check({}, "--skip", "npm,scope,github");
    expect(Object.keys(result.acme)).toEqual([".com", ".io"]);
    expect(requests().some((request) => request.includes("npmjs") || request.includes("github"))).toBe(false);
  });

  it("should refuse a name that cannot be a domain label", () => {
    expect(() => run("check-availability.mjs", ["acme.com"])).toThrow(/letters, digits, and inner hyphens/);
  });
});

describe("screen-names", () => {
  const screen = (...args: string[]) =>
    JSON.parse(run("screen-names.mjs", ["--json", ...args])) as {
      name: string;
      source: string;
      letters: number;
      syllables: number;
      flags: string[];
    }[];

  it("should fuse roots with particles both ways and drop a final e before a vowel", () => {
    const names = screen("--roots", "remote", "--particles", "in").map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining(["remotein", "remotin", "inremote"]));
  });

  it("should blend two roots that overlap by at least two letters", () => {
    const rows = screen("--roots", "pin,interest");
    expect(rows.find((row) => row.name === "pinterest")?.source).toBe("pin ~ interest (blend)");
    expect(screen("--roots", "cat,tame").some((row) => row.name === "catame")).toBe(false);
  });

  it("should flag traits to weigh without dropping the name", () => {
    const [askin] = screen("--avoid", "deskin", "askin");
    expect(askin.flags).toEqual(['may read as "asking"', "2 edit(s) from deskin"]);
  });

  it("should flag a double letter only where the parts meet", () => {
    const rows = screen("--roots", "desk,kit,peer", "--particles", "on");
    expect(rows.find((row) => row.name === "deskkit")?.flags).toContain("double letter where the parts meet");
    expect(rows.find((row) => row.name === "peeron")?.flags).toEqual([]);
  });

  it("should count syllables per part, ignoring a silent final e", () => {
    const rows = screen("--roots", "remote,desk");
    expect(rows.find((row) => row.name === "remotedesk")).toMatchObject({ letters: 10, syllables: 3, flags: [] });
    expect(screen("maple").at(0)?.syllables).toBe(2);
  });
});
