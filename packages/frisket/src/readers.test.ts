import { describe, expect, it } from "vitest";

import { findWords } from "./classes.ts";
import { readByLanguage } from "./readers.ts";

// What `text`, as the file `file`, shows in each role; class-role text is split into its words.
function shown(file: string, text: string) {
  const read = readByLanguage(file, text);

  return {
    classes: new Set(read.classText.flatMap((part) => [...findWords(part)])),
    elements: read.elements,
    ids: read.ids,
    attributes: read.attributes,
  };
}

describe("markup", () => {
  it("shows a tag as an element, its attributes, its id, and its classes", () => {
    const read = shown("page.html", `<TABLE id="main" class="data striped" data-state="open"></TABLE>`);

    expect([...read.elements]).toEqual(["table"]);
    expect(read.ids.has("main")).toBe(true);
    expect(read.attributes).toEqual(new Set(["id", "class", "data-state"]));
    expect(read.classes).toEqual(new Set(["data", "striped"]));
  });

  it("shows nothing for the text between tags, a comment, or a stylesheet", () => {
    const read = shown(
      "page.html",
      `<p>a table of surface switch</p><!-- <table class="hidden"> --><style>.card{border:1px solid}</style>`,
    );

    expect([...read.elements].toSorted()).toEqual(["p", "style"]);
    expect(read.classes.size).toBe(0);
  });

  it("reads a class attribute in any case", () => {
    expect(shown("page.html", `<DIV CLASS="badge"></DIV>`).classes).toEqual(new Set(["badge"]));
  });

  it("names no element for a component", () => {
    expect([...shown("page.vue", `<DataTable :rows="rows" />`).elements]).toEqual([]);
  });

  it.each([
    ["Vue's :class", "page.vue", `<div :class="{ active: isOn, 'is-big': big }">`, ["active", "is-big"]],
    ["Vue's v-bind:class", "page.vue", `<div v-bind:class="['card', size]">`, ["card"]],
    ["Astro's class:list", "page.astro", `<div class:list={["card", { active: on }]}>`, ["card", "active"]],
    ["Angular's [ngClass]", "page.html", `<div [ngClass]="{ active: on }">`, ["active"]],
    ["Angular's [class.name]", "page.html", `<div [class.active]="on">`, ["active"]],
    ["Svelte's class:name", "page.svelte", `<div class:active={on}>`, ["active"]],
    [
      "a class value holding an expression",
      "page.svelte",
      `<div class="btn {on ? 'primary' : ''}">`,
      ["btn", "primary"],
    ],
  ])("reads %s as classes", (_case, file, text, classes) => {
    const read = shown(file, text);

    for (const name of classes) {
      expect(read.classes.has(name)).toBe(true);
    }
  });

  it("reads a bound attribute as the attribute it sets", () => {
    expect(shown("page.vue", `<div :data-state="state">`).attributes.has("data-state")).toBe(true);
  });

  it.each([
    ["a Django template's code", "page.html", `{% if on %}<div>{{ "table" }}</div>{% endif %}`],
    ["ERB", "page.erb", `<%= tag.table class: "card" %>`],
    ["PHP", "page.php", `<?php echo '<table class="card">'; ?>`],
    ["Svelte's {…}", "page.svelte", `{#if on}<p>{"table"}</p>{/if}{#each rows as card}{/each}`],
  ])("reads %s as words in every role", (_case, file, text) => {
    const read = shown(file, text);

    expect(read.elements.has("table")).toBe(true);
    expect(read.ids.has("table")).toBe(true);
    expect(read.classes.has("table") || read.classes.has("card")).toBe(true);
  });

  it("reads a <script> with the script reader, and one of another type as words", () => {
    const read = shown(
      "page.html",
      `<script>// a switch\nel.classList.add("open")</script><script type="text/template"><table></table></script>`,
    );

    expect(read.classes.has("open")).toBe(true);
    expect(read.classes.has("switch")).toBe(false);
    expect(read.elements.has("table")).toBe(true);
  });

  it("reads Astro's front matter as script", () => {
    expect(shown("page.astro", `---\nconst kind = "warning";\n---\n<p>Hi</p>`).classes.has("warning")).toBe(true);
  });

  it("reads an event handler and a directive as script", () => {
    const read = shown("page.html", `<button onclick="this.classList.toggle('open')" x-data="{ expanded: false }">`);

    expect(read.classes.has("open")).toBe(true);
    expect(read.classes.has("expanded")).toBe(true);
  });
});

describe("script", () => {
  it("shows a string in every role", () => {
    const read = shown("app.js", `document.createElement("table"); el.id = 'main'; el.setAttribute("data-x", 1);`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.ids.has("main")).toBe(true);
    expect(read.attributes.has("data-x")).toBe(true);
    expect(read.classes.has("table")).toBe(true);
  });

  it("shows an object key as a class", () => {
    expect(shown("app.ts", `clsx({ switch: isOn, "is-big": big })`).classes).toEqual(new Set(["switch", "is-big"]));
  });

  it("shows a property as a class, as a CSS module's", () => {
    expect(shown("app.jsx", `<div className={styles.card} />`).classes).toEqual(new Set(["card"]));
  });

  it("shows the attribute a dataset property sets", () => {
    expect(shown("app.js", `root.dataset.motionLevel = "reduce";`).attributes.has("data-motion-level")).toBe(true);
  });

  it.each([
    [`root.dataset["theme"] = "dark";`, "data-theme"],
    [`root.dataset['motionLevel'] = "reduce";`, "data-motion-level"],
    ["root.dataset[ `theme` ] = mode;", "data-theme"],
  ])("shows the attribute a dataset property in brackets sets in %s", (code, attribute) => {
    expect(shown("app.js", code).attributes.has(attribute)).toBe(true);
  });

  it.each([
    ["el.hidden = true;", "hidden"],
    ["dialog.inert = false;", "inert"],
    ['button.ariaDisabled = "true";', "aria-disabled"],
    ["bar.ariaValueNow = 3;", "aria-valuenow"],
    ["input.ariaActiveDescendantElement = option;", "aria-activedescendant"],
    ["tab.ariaControlsElements = [panel];", "aria-controls"],
    ['icon.className = "ic-home";', "class"],
    ['icon.classList.add("ic-home");', "class"],
    ["input.readOnly = locked;", "readonly"],
    ['toast.popover = "manual";', "popover"],
  ])("shows the attribute a property sets in %s", (code, attribute) => {
    expect(shown("app.js", code).attributes.has(attribute)).toBe(true);
  });

  it("shows no attribute for a property a stylesheet matches with a pseudo-class", () => {
    expect(shown("app.js", "el.disabled = true; box.checked = false;").attributes).toEqual(new Set());
  });

  it("shows no attribute for a variable named as such a property", () => {
    expect(shown("app.js", "const hidden = 1; let ariaLabel;").attributes).toEqual(new Set());
  });

  it("reads a template literal's text, and the code in it", () => {
    const read = shown("app.js", "const c = `btn btn-${size} ${on ? 'primary' : ''}`;");

    expect(read.classes).toEqual(new Set(["btn", "btn-", "primary"]));
  });

  it("shows nothing for a comment, a keyword, or another identifier", () => {
    const read = shown("app.js", `/* table */ // card\nswitch (progress) { case surface: break; }\nlet table = 1;`);

    expect(read.classes.size).toBe(0);
    expect(read.elements.size).toBe(0);
  });

  it("reads a JSX tag with the markup reader, in a .jsx file or a .js one", () => {
    for (const file of ["app.jsx", "app.js", "app.tsx"]) {
      const read = shown(
        file,
        `export const A = () => (<table className="data">{rows.map((r) => <tr key={r}></tr>)}</table>);`,
      );

      expect(read.elements).toEqual(new Set(["table", "tr"]));
      expect(read.classes.has("data")).toBe(true);
    }
  });

  it("reads a JSX prop as the attribute it renders", () => {
    const read = shown("app.jsx", `const A = () => <label className="x" htmlFor="a"><input readOnly /></label>;`);

    expect(read.attributes).toEqual(new Set(["className", "class", "htmlFor", "for", "readOnly"]));
  });

  it("reads a comparison and a type argument as no tag", () => {
    expect(shown("app.ts", `if (a < b && c<d) useState<string>("");`).elements.size).toBe(0);
  });

  it("keeps reading after an apostrophe in JSX text", () => {
    const read = shown("app.jsx", `const A = () => <p>don't</p>;\nconst B = () => <table></table>;`);

    expect(read.elements.has("table")).toBe(true);
  });

  it("reads JSX children as text, so an apostrophe hides no tag on its line", () => {
    for (const file of ["app.jsx", "app.tsx"]) {
      const read = shown(
        file,
        `const A = () => <p>Don't <span className='badge'>miss</span> {n > 1 ? "many" : 'one'}</p>; f("x");`,
      );

      expect(read.classes).toEqual(new Set(["badge", "many", "one", "x"]));
      expect(read.elements.has("p") && read.elements.has("span")).toBe(true);
    }
    expect(shown("app.jsx", `const A = <>Don't <b className="bold" /></>; f("x");`).classes).toEqual(
      new Set(["bold", "x"]),
    );
  });

  it("reads a generic arrow function and a type assertion as script, not as an unclosed tag", () => {
    expect(shown("app.ts", `const f = <T,>(x: T) => x; const y = <Foo>bar; g("badge");`).classes).toEqual(
      new Set(["badge"]),
    );
  });

  it("skips a regular expression, so a quote in it opens no string", () => {
    expect(shown("app.js", `const re = /["'\\/]/g; const cls = "badge"; a = b / c; d("x");`).classes).toEqual(
      new Set(["badge", "x"]),
    );
    expect(shown("app.js", `if (/[/"]/.test(s)) f("badge");`).classes.has("badge")).toBe(true);
  });

  it("skips a comment in an expression, so a brace in it closes nothing", () => {
    expect(shown("app.jsx", `const A = () => <div className={/* } */ 'badge'} />;`).classes).toEqual(
      new Set(["badge"]),
    );
    expect(shown("app.jsx", `const A = () => <div className={a // }\n ? 'badge' : ''} />;`).classes).toEqual(
      new Set(["badge"]),
    );
  });
});

describe("markdown", () => {
  it("shows every element Markdown can render, and nothing for prose", () => {
    const read = shown("post.md", `# Title\n\nA surface and a switch.\n`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.elements.has("h6")).toBe(true);
    expect(read.classes.size).toBe(0);
  });

  it("reads HTML in it, and front matter as data", () => {
    const read = shown("post.md", `---\nlayout: wide\n---\n<div class="callout">Hi</div>`);

    expect(read.classes.has("callout")).toBe(true);
    expect(read.classes.has("wide")).toBe(true);
  });

  it("reads JSX in MDX", () => {
    expect(shown("post.mdx", `<Note kind={"warning"} />`).classes.has("warning")).toBe(true);
  });
});

describe("data and other files", () => {
  it.each([
    ["JSON", "data.json", `{ "classes": "card primary" }`],
    ["YAML", "site.yml", `hero: card primary`],
    ["Pug", "page.pug", `table.card#main(data-x)`],
    ["Python", "view.py", `html = '<table class="card">'`],
  ])("reads %s as words in every role", (_case, file, text) => {
    const read = shown(file, text);

    expect(read.classes.has("card")).toBe(true);
  });

  it("reads Pug's tag and class together and apart", () => {
    const read = shown("page.pug", `table.data#main`);

    expect(read.elements.has("table")).toBe(true);
    expect(read.classes.has("data")).toBe(true);
    expect(read.ids.has("main")).toBe(true);
  });
});
