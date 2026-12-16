import { mkdir, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, type Plugin } from "vite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

const FIXTURES = resolve(__dirname, "../tests/integration/fixtures/recorded");
const FIXTURE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_NAME_LENGTH = 60;
// A recorded pair is a few kilobytes; the package's own limits keep a valid one far under this.
const MAX_BODY_BYTES = 64 * 1024;

export default defineConfig({
  root: resolve(__dirname, "../playground"),
  plugins: [saveFixtures()],
  server: {
    port: 5203,
  },
});

/** Writes each fixture the page posts to `/__fixtures/<name>` into the tests, never over an existing one. */
function saveFixtures(): Plugin {
  return {
    name: "webauthn-save-fixtures",
    configureServer(server) {
      server.middlewares.use("/__fixtures/", (request, response) => {
        void save(request, response);
      });
    },
  };
}

async function save(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const reply = (status: number, text: string) => {
    response.statusCode = status;
    response.setHeader("content-type", "text/plain; charset=utf-8");
    response.end(text);
  };
  // Only the page itself may write: another site open in the browser could post here too.
  const origin = request.headers.origin;
  if (origin === undefined || URL.parse(origin)?.hostname !== "localhost") {
    reply(403, "Only the recorder page on localhost may save fixtures.");
    return;
  }
  if (request.method !== "POST") {
    reply(405, "Use POST.");
    return;
  }
  const name = (request.url ?? "").slice(1);
  if (name.length > MAX_NAME_LENGTH || !FIXTURE_NAME.test(name)) {
    reply(400, "The name must be lowercase words joined by hyphens, at most 60 characters.");
    return;
  }
  try {
    const fixture: unknown = JSON.parse(await readBody(request));
    if (typeof fixture !== "object" || fixture === null || Array.isArray(fixture)) {
      reply(400, "The body must be a JSON object.");
      return;
    }
    await mkdir(FIXTURES, { recursive: true });
    await writeFile(join(FIXTURES, `${name}.json`), `${JSON.stringify(fixture, null, 2)}\n`, { flag: "wx" });
    reply(201, `tests/integration/fixtures/recorded/${name}.json`);
  } catch (error) {
    if (error instanceof SyntaxError) {
      reply(400, "The body is not JSON.");
    } else if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      reply(409, `A fixture named ${name} exists already: pick another name, or delete it first.`);
    } else if (error instanceof RangeError) {
      reply(413, error.message);
    } else {
      reply(500, error instanceof Error ? error.message : String(error));
    }
  }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      // Past the limit, the rest is read and dropped, so the refusal still reaches the page.
      if (size > MAX_BODY_BYTES) {
        reject(new RangeError("The fixture is over 64 KiB."));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}
