import { describe, expect, it } from "vitest";

import { localeCookie } from "./locale-cookie.ts";

describe("localeCookie", () => {
  it("scopes the choice to the shared domain on any CodenHub host", () => {
    expect(localeCookie("pt-BR", "docs.codenhub.dev", "codenhub.dev")).toBe(
      "codenhub-locale=pt-BR; Path=/; Max-Age=31536000; SameSite=Lax; Domain=codenhub.dev",
    );
    expect(localeCookie("es", "codenhub.dev", "codenhub.dev")).toContain("; Domain=codenhub.dev");
  });

  it("keeps the choice to the current host elsewhere, where the domain would be rejected", () => {
    expect(localeCookie("es", "localhost", "codenhub.dev")).not.toContain("Domain");
    expect(localeCookie("es", "evilcodenhub.dev", "codenhub.dev")).not.toContain("Domain");
  });
});
