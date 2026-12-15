import { describe, expect, it } from "vitest";

import { createRouter, notFound, route } from "./index";

describe("router.load with a search function that throws", () => {
  it.each([
    { kind: "an error", error: () => new Error("bad query"), status: 500 },
    { kind: "notFound()", error: () => notFound(), status: 404 },
  ])("answers $status when it throws $kind", async ({ error, status }) => {
    const router = createRouter({
      routes: [
        route("/notes", {
          component: () => null,
          search: () => {
            throw error();
          },
        }),
      ],
    });
    const result = await router.load("https://app.test/notes?page=x");
    expect(result.status).toBe(status);
    await expect(result.settled).resolves.toBe(status);
  });
});
