import { describe, expect, it } from "vitest";

import { camelCaseOf, moduleRulesOf, readImports } from "./modules.ts";
import { growth, MAX_GROWTH } from "./test-utils.ts";
import { parse } from "./trim.ts";

// What `text`, a script beside `Button.module.css`, reads from it: its names, `"all"`, or nothing when it does not import it.
function reads(text: string): string[] | "all" | undefined {
  const read = readImports(text, (specifier) =>
    specifier === "./Button.module.css" || specifier.endsWith("/Button.module.css") ? ["button"] : [],
  ).get("button");

  return read === "all" ? read : read && [...read].toSorted();
}

describe("readImports", () => {
  it.each([
    ['import styles from "./Button.module.css"; styles.café;', "café"],
    ['import estilos from "./Button.module.css"; estilos?.ação;', "ação"],
    ['import 样式 from "./Button.module.css"; 样式.按钮;', "按钮"],
    ['import { café as local } from "./Button.module.css";', "café"],
    ['import styles from "./Button.module.css"; const { café: local } = styles;', "café"],
  ])("reads the whole identifier in %s", (code, name) => {
    expect(reads(code)).toEqual([name]);
  });

  it("reads the names read from the imported object, by a dot, a quoted key, or destructuring", () => {
    expect(
      reads(`import styles from "./Button.module.css";
const a = styles.primary + styles?.ghost + styles!.bold;
const b = styles["btn-primary"] + styles['x'] + styles[\`y\`];
const { large, "with-dash": dash, small: s, tiny = "t" } = styles;
export const C = () => <button className={styles.card}>Don't</button>;`),
    ).toEqual(["bold", "btn-primary", "card", "ghost", "large", "primary", "small", "tiny", "with-dash", "x", "y"]);
  });

  it("reads named imports, and a default import named by default as", () => {
    expect(
      reads(`import { primary, ghost as g, default as styles } from "./Button.module.css";\nstyles.card;`),
    ).toEqual(["card", "ghost", "primary"]);
  });

  it("reads a module imported for its side effects alone as reading nothing", () => {
    expect(reads(`import "./Button.module.css";`)).toEqual([]);
  });

  it("matches a specifier that is no relative path by the last segment alone", () => {
    expect(reads(`import s from "@/components/Button.module.css";\ns.primary;`)).toEqual(["primary"]);
    expect(reads(`import s from "./Other.module.css";\ns.primary;`)).toBeUndefined();
  });

  it.each([
    ["a computed key", "styles[variant]"],
    ["the object passed", "f(styles)"],
    ["the object returned", "return styles;"],
    ["the object spread", "({ ...styles })"],
    ["the object stored", "const all = styles;"],
    ["a rest element", "const { primary, ...rest } = styles;"],
    ["a nested pattern", "const { primary: { x } } = styles;"],
  ])("reads every class for %s", (_use, code) => {
    expect(reads(`import styles from "./Button.module.css";\n${code}`)).toBe("all");
  });

  it.each([
    ["a namespace import", `import * as styles from "./Button.module.css";`],
    ["a dynamic import", `const styles = await import("./Button.module.css");`],
    ["a dynamic import of a template literal", "const styles = await import(`./Button.module.css`);"],
    ["a require", `const styles = require("./Button.module.css");`],
    ["a re-export", `export { default } from "./Button.module.css";`],
    ["a re-export of every name", `export * from "./Button.module.css";`],
  ])("reads every class for %s", (_use, code) => {
    expect(reads(code)).toBe("all");
  });

  it("leaves out a property of another object named as the binding", () => {
    expect(reads(`import styles from "./Button.module.css"; theme.styles; styles.primary;`)).toEqual(["primary"]);
  });

  it.each([
    [
      "JSX text",
      `import styles from "./Button.module.css";\nexport const a = <p>see http://x</p>; const b = <b className={styles.a} />;`,
    ],
    [
      "a regular expression",
      `import styles from "./Button.module.css";\nconst url = /^https?:\\/\\//; const re = /a\\/\\/b/; styles.a;`,
    ],
    ["a string", `import styles from "./Button.module.css";\nconst url = "https://x//y"; styles.a;`],
  ])("reads a use after a // in %s on the same line", (_where, code) => {
    expect(reads(code)).toEqual(["a"]);
  });

  it("reads a comment as code, so a use there keeps more, never less", () => {
    expect(
      reads(`import styles from "./Button.module.css"; // styles.ghost\n/* styles.wide */ styles.primary;`),
    ).toEqual(["ghost", "primary", "wide"]);
    expect(reads(`import styles from "./Button.module.css"; // styles[kind]\nstyles.primary;`)).toBe("all");
    expect(reads(`// import styles from "./Button.module.css";\nstyles.primary;`)).toEqual(["primary"]);
  });

  it("reads a template's text in a file that is no script, where an attribute's value is code", () => {
    expect(
      reads(
        `<script setup>\nimport styles from "./Button.module.css";\n</script>\n<template><p :class="styles.primary">See https://x</p></template>`,
      ),
    ).toEqual(["primary"]);
  });

  it("does not take a stylesheet's @import, a type import, or a mention for an import", () => {
    expect(reads(`@import "./Button.module.css";`)).toBeUndefined();
    expect(reads(`import type styles from "./Button.module.css";`)).toBeUndefined();
    expect(reads(`const file = "./Button.module.css";`)).toBeUndefined();
  });

  it("reads an import and its uses with whitespace between every part", () => {
    expect(
      reads(
        `import\n  styles ,\t{ ghost }\n  from\n  "./Button.module.css";\nstyles ! . primary; styles\t?.\t[ "wide" ]; const { large } =\n styles ;`,
      ),
    ).toEqual(["ghost", "large", "primary", "wide"]);
  });

  it("reads an import past long runs of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const unread = `import${space.repeat(1990)}x"./Button.module.css";\n`.repeat(4 * scale);

        expect(reads(`${unread}import styles from "./Button.module.css";\nstyles.primary;`)).toEqual(["primary"]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);

  it("reads the uses of an import past long runs of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const uses = `const { primary } = styles${space.repeat(200)};\n`.repeat(500 * scale);

        expect(reads(`import styles from "./Button.module.css";\n${uses}`)).toEqual(["primary"]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);
});

describe("camelCaseOf", () => {
  it("writes each dash and the character after it as that character in upper case", () => {
    expect(camelCaseOf("btn-primary")).toBe("btnPrimary");
    expect(camelCaseOf("a--b-c")).toBe("aBC");
    expect(camelCaseOf("plain")).toBe("plain");
  });
});

describe("moduleRulesOf", () => {
  it("reads local and imported compositions separated by comments", () => {
    const rules = moduleRulesOf(
      parse(
        '.card{/* base */ composes:wide;composes/**/: ink/**/bold;composes:small /* size */ from/**/"./base.module.css";}',
      ),
    );

    expect([...rules.composes.get("card")!]).toEqual(["wide", "ink", "bold"]);
    expect(rules.from).toEqual([{ names: ["small"], specifier: "./base.module.css" }]);
  });

  it("reads what each class composes, from its module or another, and the classes written globally", () => {
    const rules = moduleRulesOf(
      parse(`.a{composes:b c;color:red}.b{composes: d}.e{composes:x y from "./other.module.css"}
.f{composes:g from global}:global(.top) .a{color:blue}:global .left .right{color:tan}.p :global(.q){}`),
    );

    expect(Object.fromEntries([...rules.composes].map(([name, names]) => [name, [...names]]))).toEqual({
      a: ["b", "c"],
      b: ["d"],
    });
    expect(rules.from).toEqual([{ names: ["x", "y"], specifier: "./other.module.css" }]);
    expect([...rules.globals].toSorted()).toEqual(["left", "q", "right", "top"]);
  });

  it("reads what a class composes from another module past a long run of whitespace in linear time", async () => {
    for (const space of [" ", "\t", "\n"]) {
      // oxlint-disable-next-line no-await-in-loop -- one kind of whitespace at a time
      const grown = await growth((scale) => {
        const rules = moduleRulesOf(parse(`.a{composes:b${space.repeat(12_500 * scale)}c from "./other.module.css"}`));

        expect(rules.from).toEqual([{ names: ["b", "c"], specifier: "./other.module.css" }]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);

  it("reads a composes value that repeats from and a quote it never closes in linear time", async () => {
    for (const end of ["", "'"]) {
      // oxlint-disable-next-line no-await-in-loop -- one ending at a time
      const grown = await growth((scale) => {
        const rules = moduleRulesOf(parse(`.a{composes:b${' from "c'.repeat(2500 * scale)}${end}}`));

        expect(rules.from).toEqual([]);
        expect([...rules.composes.get("a")!]).toEqual(["b", "from", '"c', ...(end === "" ? [] : [`"c${end}`])]);
      });

      expect(grown).toBeLessThan(MAX_GROWTH);
    }
  }, 30_000);
});
