// One Argon2id hash per request, at the cost the query names, so a Worker's CPU time per request is the cost
// of one hash. A Worker's clock does not advance while it computes, so the time is read from Cloudflare's
// request logs, not measured here. ../docs/internal/measurement.md is the runbook.
//
//   GET /            the package's default cost
//   GET /?memory=47104&passes=1
//   GET /noop        instantiates the core with a tiny hash, as a baseline to subtract

import { createPasswordHasher } from "@codenhub/crypto";

const PASSWORD = "measurement-only-password";

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/noop") {
      const check = await createPasswordHasher().verify(
        PASSWORD,
        "$argon2id$v=19$m=8,t=1,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc",
      );
      return Response.json({ ok: check.ok });
    }
    const options = {};
    for (const name of ["memory", "passes"]) {
      if (url.searchParams.has(name)) {
        options[name] = Number(url.searchParams.get(name));
      }
    }
    const result = await createPasswordHasher(options).hash(PASSWORD);
    return Response.json({ options, ok: result.ok });
  },
};
