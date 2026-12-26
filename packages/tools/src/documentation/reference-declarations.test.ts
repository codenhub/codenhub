import { expect, it } from "vitest";

import { createReferenceFixture } from "../generators/reference-fixture.test-support.ts";
import { emitDeclarations, resolveEntrypoints } from "./reference-declarations.ts";

it("emits what the package is made of, whether or not an entrypoint reaches it, and none of its tests", async () => {
  const fixture = await createReferenceFixture("declarations", {
    "index.ts": 'export { helper } from "./helper";',
    "helper.ts": "/** Helps. */\nexport const helper = (): string => 'help';",
    "helper.test.ts": 'import { helper } from "./helper";\nexport const tested = helper();',
    "view.spec.tsx": "export const tested = 1;",
    "apart.ts": "export const apart = 1;",
  });

  const plans = resolveEntrypoints(fixture.manifest.exports, { prose: true }, fixture.directory);
  const declarations = emitDeclarations(fixture.directory, plans);

  expect([...declarations.keys()].sort()).toEqual(["apart.d.ts", "helper.d.ts", "index.d.ts"]);
  expect(declarations.get("helper.d.ts")).toBe("/** Helps. */\nexport declare const helper: () => string;\n");
});
