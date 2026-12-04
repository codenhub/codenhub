// Checks whether names are registered as domains, npm packages and scopes, and GitHub accounts.
// Usage: node check-availability.mjs [--tld com,dev,app,io] [--skip npm,scope,github] [--json] <name> ...
// Needs Node.js 18 or newer and network access. Set GITHUB_TOKEN to raise GitHub's limit of 60 lookups an hour.
// Each check reports free, taken, or unknown with the reason. A rate limit, timeout, or error is unknown, never free.
// "free" means no registration record: a free domain can still be premium-priced or reserved by its registry.
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tld: { type: "string", default: "com,dev,app,io" },
    skip: { type: "string", default: "" },
    json: { type: "boolean", default: false },
  },
});
if (positionals.length === 0) {
  throw new Error(
    "Usage: node check-availability.mjs [--tld com,dev,app,io] [--skip npm,scope,github] [--json] <name> ...",
  );
}
const names = positionals.map((name) => name.toLowerCase());
const invalid = names.filter((name) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name));
if (invalid.length > 0) {
  throw new Error(`Use letters, digits, and inner hyphens only: ${invalid.join(", ")}`);
}
const tlds = values.tld
  .split(",")
  .map((tld) => tld.trim().toLowerCase().replace(/^\./, ""))
  .filter(Boolean);
const skip = new Set(values.skip.split(",").map((check) => check.trim()));

const TIMEOUT_MS = 15_000;
const RETRY_LIMIT = 2; // retries after a 429, each waiting for the server's Retry-After, at most MAX_WAIT_S
const MAX_WAIT_S = 20;
const CONCURRENCY = 4; // registries rate-limit bursts; four requests at a time stayed under every limit tried

async function request(url, method = "HEAD") {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      const headers =
        url.startsWith("https://api.github.com/") && process.env.GITHUB_TOKEN
          ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
          : {};
      // oxlint-disable-next-line no-await-in-loop -- a retry waits for the attempt before it
      response = await fetch(url, { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      return { error: error.name === "TimeoutError" ? "timed out" : error.message };
    }
    if (response.status !== 429 || attempt === RETRY_LIMIT) {
      return response;
    }
    // Retry-After is either seconds or an HTTP date; without either, back off exponentially.
    const header = response.headers.get("retry-after") ?? "";
    const seconds = /^\d+$/.test(header.trim()) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
    const wait = Math.min(Number.isNaN(seconds) ? 2 ** attempt : Math.max(0, seconds), MAX_WAIT_S);
    // oxlint-disable-next-line no-await-in-loop -- the wait is the point: the server asked for it
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
}

// 404 is the only answer that means "not registered"; everything else that is not a 200 stays unknown.
async function lookup(url) {
  const response = await request(url);
  if (response.error) {
    return { status: "unknown", detail: response.error };
  }
  if (response.status === 404) {
    return { status: "free" };
  }
  if (response.status === 200) {
    return { status: "taken" };
  }
  return { status: "unknown", detail: `HTTP ${response.status}${response.status === 429 ? " (rate limited)" : ""}` };
}

// IANA's list of which server answers registration lookups for each domain ending, fetched once per run.
async function loadBootstrap() {
  const response = await request("https://data.iana.org/rdap/dns.json", "GET");
  if (!response.ok) {
    throw new Error(`IANA RDAP list: ${response.error ?? `HTTP ${response.status}`}`);
  }
  return response.json();
}

let bootstrap;
async function rdapServer(tld) {
  bootstrap ??= loadBootstrap();
  const service = (await bootstrap).services.find(([suffixes]) => suffixes.includes(tld));
  return service?.[1].find((url) => url.startsWith("https://")) ?? service?.[1][0];
}

// Registries without RDAP, such as .io, .so, and .sh, are checked through DNS. Name servers prove the domain is
// registered; their absence proves nothing, since a registered domain may have no name servers.
async function dns(domain) {
  const response = await request(`https://dns.google/resolve?name=${domain}&type=NS`, "GET");
  if (response.error || !response.ok) {
    return { status: "unknown", detail: "no RDAP server; DNS lookup failed" };
  }
  let answer;
  try {
    answer = await response.json();
  } catch {
    return { status: "unknown", detail: "no RDAP server; DNS answer unreadable" };
  }
  if (answer.Status === 0 && answer.Answer?.length) {
    return { status: "taken", detail: "has name servers (DNS)" };
  }
  return { status: "unknown", detail: "no RDAP server and no DNS records; confirm with a registrar" };
}

async function domain(name, tld) {
  let server;
  try {
    server = await rdapServer(tld);
  } catch (error) {
    return { status: "unknown", detail: error.message };
  }
  if (!server) {
    return dns(`${name}.${tld}`);
  }
  return lookup(`${server.replace(/\/?$/, "/")}domain/${name}.${tld}`);
}

const checks = (name) => [
  ...tlds.map((tld) => [`.${tld}`, () => domain(name, tld)]),
  ...(skip.has("npm") ? [] : [["npm", () => lookup(`https://registry.npmjs.org/${name}`)]]),
  // The org endpoint answers for user scopes too, and for a scope that exists with nothing published in it.
  ...(skip.has("scope") ? [] : [["@scope", () => lookup(`https://registry.npmjs.org/-/org/${name}/package`)]]),
  ...(skip.has("github") ? [] : [["github", () => lookup(`https://api.github.com/users/${name}`)]]),
];

const tasks = names.flatMap((name) => checks(name).map(([check, run]) => ({ name, check, run })));
const results = new Map(names.map((name) => [name, {}]));
let next = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < tasks.length) {
      const task = tasks[next++];
      // oxlint-disable-next-line no-await-in-loop -- each worker takes the next task once its last one is done
      results.get(task.name)[task.check] = await task.run();
    }
  }),
);

if (values.json) {
  console.log(JSON.stringify(Object.fromEntries(results), null, 2));
} else {
  const columns = checks(names[0]).map(([check]) => check);
  const cell = ({ status }) => ({ free: "free", taken: "taken", unknown: "?" })[status];
  const width = Math.max(4, ...names.map((name) => name.length));
  console.log([`${"name".padEnd(width)}`, ...columns.map((column) => column.padEnd(7))].join(" "));
  for (const [name, row] of results) {
    console.log([name.padEnd(width), ...columns.map((column) => cell(row[column]).padEnd(7))].join(" "));
  }
  const unknowns = [...results].flatMap(([name, row]) =>
    Object.entries(row)
      .filter(([, result]) => result.status === "unknown")
      .map(([check, result]) => `${name} ${check}: ${result.detail}`),
  );
  if (unknowns.length > 0) {
    console.log(`\nUnknown, not free:\n${unknowns.map((line) => `  ${line}`).join("\n")}`);
  }
}
