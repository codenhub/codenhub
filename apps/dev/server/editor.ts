import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/** Editors the app opens a worktree in, by the command each installs. */
export const EDITORS = ["code", "zed"] as const;

export type Editor = (typeof EDITORS)[number];

/** Names the editor; read when the app starts. */
export const EDITOR_VARIABLE = "CODENHUB_EDITOR";

/**
 * The editor `CODENHUB_EDITOR` names, VS Code when it is unset or empty.
 * @returns The editor, or why the value names none the app opens.
 */
export function chooseEditor(value: string | undefined): Editor | { error: string } {
  const name = value?.trim() ?? "";
  if (name === "") {
    return "code";
  }
  return (EDITORS as readonly string[]).includes(name)
    ? (name as Editor)
    : { error: `${EDITOR_VARIABLE} is "${name}"; the app opens ${EDITORS.join(" or ")}.` };
}

/** Where to look for programs, replaceable in tests. */
export interface ProgramSearch {
  platform: NodeJS.Platform;
  /** The `PATH` value. */
  path: string;
  exists(file: string): boolean;
}

/**
 * The program that opens a folder in `editor`.
 *
 * On Windows, VS Code's `code` command is a `.cmd` script, which Node starts only through a shell,
 * and the app never starts a program through one. So the program is VS Code's own `Code.exe`, in the
 * folder above the one holding `code.cmd`, and `zed.exe`, which Zed's command already is. Elsewhere, the
 * command itself starts without a shell.
 * @returns The program, or `null` when it is not installed.
 */
export function findEditor(editor: Editor, search: ProgramSearch): string | null {
  const folders = search.path.split(search.platform === "win32" ? ";" : ":").filter((folder) => folder !== "");
  if (search.platform !== "win32") {
    return folders.some((folder) => search.exists(join(folder, editor))) ? editor : null;
  }
  for (const folder of folders) {
    const program = editor === "code" ? join(dirname(folder), "Code.exe") : join(folder, "zed.exe");
    const command = editor === "code" ? join(folder, "code.cmd") : program;
    if (search.exists(command) && search.exists(program)) {
      return program;
    }
  }
  return null;
}

/** Opens a folder in the editor; replaced in tests. */
export type FolderOpener = (folder: string) => Promise<string | null>;

const NAMES: Record<Editor, string> = { code: "VS Code", zed: "Zed" };

/**
 * Creates the opener for the editor `CODENHUB_EDITOR` names.
 *
 * The editor is started apart from the app, so it stays open when the app stops, and its output
 * is not kept. `ELECTRON_RUN_AS_NODE` is removed, since VS Code's program run with it set acts as Node.
 */
export function createFolderOpener(env: NodeJS.ProcessEnv = process.env): FolderOpener {
  const editor = chooseEditor(env[EDITOR_VARIABLE]);
  return async (folder) => {
    if (typeof editor !== "string") {
      return editor.error;
    }
    const program = findEditor(editor, {
      exists: existsSync,
      path: env.PATH ?? env.Path ?? "",
      platform: process.platform,
    });
    if (program === null) {
      return `${NAMES[editor]} is not installed here: no ${editor} command is on the PATH. Set ${EDITOR_VARIABLE} to ${EDITORS.join(" or ")}.`;
    }
    const rest = { ...env };
    delete rest.ELECTRON_RUN_AS_NODE;
    return new Promise((done) => {
      const child = spawn(program, [folder], { detached: true, env: rest, stdio: "ignore" });
      child.once("error", (error) => done(`${NAMES[editor]} did not start: ${error.message}`));
      child.once("spawn", () => {
        child.unref();
        done(null);
      });
    });
  };
}
