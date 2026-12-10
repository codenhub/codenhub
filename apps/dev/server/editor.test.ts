import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { chooseEditor, findEditor } from "./editor.ts";

describe("chooseEditor", () => {
  it("takes VS Code when nothing is set", () => {
    expect(chooseEditor(undefined)).toBe("code");
    expect(chooseEditor(" ")).toBe("code");
  });

  it("takes an editor it opens", () => {
    expect(chooseEditor("zed")).toBe("zed");
    expect(chooseEditor(" code ")).toBe("code");
  });

  it("says which editors it opens when the value names another", () => {
    expect(chooseEditor("vim")).toEqual({ error: 'CODENHUB_EDITOR is "vim"; the app opens code or zed.' });
  });
});

describe("findEditor", () => {
  const installed =
    (...files: string[]) =>
    (file: string) =>
      files.includes(file);

  it("starts VS Code's own program on Windows, beside the folder that holds code.cmd", () => {
    const bin = join("C:", "VS Code", "bin");
    const search = {
      exists: installed(join(bin, "code.cmd"), join("C:", "VS Code", "Code.exe")),
      path: `${join("C:", "other")};${bin}`,
      platform: "win32" as const,
    };

    expect(findEditor("code", search)).toBe(join("C:", "VS Code", "Code.exe"));
  });

  it("starts zed.exe on Windows", () => {
    const bin = join("C:", "Zed", "bin");
    const search = { exists: installed(join(bin, "zed.exe")), path: bin, platform: "win32" as const };

    expect(findEditor("zed", search)).toBe(join(bin, "zed.exe"));
  });

  it("starts the command itself elsewhere", () => {
    const search = {
      exists: installed(join("/usr/bin", "code")),
      path: "/usr/local/bin:/usr/bin",
      platform: "linux" as const,
    };

    expect(findEditor("code", search)).toBe("code");
  });

  it("finds nothing when the editor is not on the PATH", () => {
    expect(findEditor("code", { exists: installed(), path: "/usr/bin", platform: "linux" })).toBeNull();
    expect(findEditor("zed", { exists: installed(), path: join("C:", "bin"), platform: "win32" })).toBeNull();
  });
});
