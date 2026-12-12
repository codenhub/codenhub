import { describe, expect, it } from "vitest";

import { findWords } from "./classes.ts";
import { LANGUAGES, readByLanguage } from "./readers.ts";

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

/* One page per language, written as projects in it write one: each class,
   element, id, and attribute in `shows` has to be found, and each word in
   `hides`, written only in prose or a comment, must not keep a class. A
   language added to `LANGUAGES` without a page here fails the first test. */
const PAGES: Record<string, { file: string; text: string; shows: string[]; hides?: string[] }> = {
  HTML: {
    file: "index.html",
    text: `<!-- old-card --><nav class="navbar" id="top"><a class="nav-link" data-bs-toggle="dropdown">Menu</a></nav><p>Plain prose-word.</p>
<input {{ 'checked' if on }} class="toggle" {% if a > 1 %}disabled{% endif %}>
{% include "menu.html" with {"cls": "menu-lg"} %}<p class="lead">{{ title }}</p>`,
    shows: [".navbar", ".nav-link", "<nav", "#top", "[data-bs-toggle", ".toggle", ".menu-lg", ".lead", "[disabled"],
    hides: [".old-card", ".prose-word"],
  },
  PHP: {
    file: "single.php",
    text: `<article <?php post_class( 'entry' ); ?>>
  <input type="checkbox" <?php checked( $on ); ?> class="form-check-input">
  <select class="form-select"><option <?php selected( $v, 'a' ); ?> value="a">A</option></select>
  <div class="<?php echo $on ? "is-active" : ""; ?> panel"></div>
</article>`,
    shows: [".entry", ".form-check-input", ".form-select", ".is-active", ".panel", "<option", "[value"],
  },
  Blade: {
    file: "card.blade.php",
    text: `<div @class(['p-4', 'font-bold' => $isActive]) class="card">
  @include('partials.badge', ['class' => 'badge-lg'])
  <span @style(['color: red' => $warn]) class="label">{!! $html !!}</span>
  <input @if($count > 1) checked @endif class="form-input">
</div>`,
    shows: [".p-4", ".font-bold", ".card", ".badge-lg", ".label", ".form-input", "[checked"],
  },
  ERB: {
    file: "show.html.erb",
    text: `<div class="card <%= "is-open" if open? %>" <%= tag.attributes(data: { a: 1 }) %>>
  <%= link_to "Edit", path, class: "btn" %>
  <% if x > 1 %><span class="badge">1</span><% end %>
</div>`,
    shows: [".card", ".is-open", ".btn", ".badge", "<span"],
  },
  Nunjucks: {
    file: "base.njk",
    text: `<body class="{{ 'home' if page.home }} layout" {% if dark %}data-theme="dark"{% endif %}><main class="content"></main></body>`,
    shows: [".home", ".layout", ".content", "[data-theme"],
  },
  Twig: {
    file: "page.html.twig",
    text: `<div class="{{ html_classes('card', { 'card--on': on }) }}" {% if a > 1 %}hidden{% endif %}><p class="text"></p></div>`,
    shows: [".card", ".card--on", ".text", "[hidden"],
  },
  Liquid: {
    file: "product.liquid",
    text: `<div class="product {% if product.available %}in-stock{% endif %}" {% if x > 1 %}data-many{% endif %}><span class="price">{{ product.price | money }}</span></div>`,
    shows: [".product", ".in-stock", ".price", "[data-many"],
  },
  Handlebars: {
    file: "post.hbs",
    text: `<article class="post {{#if featured}}post--featured{{/if}}" {{#if (gt a 1)}}hidden{{/if}}><h2 class="title">{{{title}}}</h2></article>`,
    shows: [".post", ".post--featured", ".title", "[hidden"],
  },
  Vue: {
    file: "Card.vue",
    text: `<template><div class="card" :class="{ 'is-open': open }" @click="toggle"><DataTable /><p v-if="a > 1" class="hint">{{ label }}</p></div></template>
<script setup>const kind = "warning";</script>`,
    shows: [".card", ".is-open", ".hint", ".warning"],
  },
  Svelte: {
    file: "Card.svelte",
    text: `<div class="card {open ? 'is-open' : ''}" class:active={on}>{#if a > 1}<p class="hint">x</p>{/if}</div>`,
    shows: [".card", ".is-open", ".active", ".hint"],
  },
  Astro: {
    file: "Card.astro",
    text: `---\nconst tone = "info";\n---\n<div class:list={["card", { active: on }]}><p class="hint">{a > 1 && "many"}</p></div>`,
    shows: [".card", ".active", ".hint", ".info", ".many"],
  },
  JavaScript: {
    file: "app.js",
    text: `// old-card\nel.classList.add("show"); const v = <div className="card" />;`,
    shows: [".show", ".card", "<div"],
    hides: [".old-card"],
  },
  TypeScript: {
    file: "app.tsx",
    text: `const C = <T,>(x: T) => <div className={cn("btn", on && "active", { "is-x": y })} />;`,
    shows: [".btn", ".active", ".is-x"],
  },
  Markdown: {
    file: "post.md",
    text: `---\nlayout: post\n---\n# Title\n\nSome prose-word.\n\n<div class="note">{% include "x.html" cls: "callout" %}</div>`,
    shows: [".note", ".callout", "<table"],
    hides: [".prose-word"],
  },
  MDX: {
    file: "post.mdx",
    text: `# Title\n\n<Note kind={"warning"} />\n\n<div className="aside" />`,
    shows: [".warning", ".aside"],
  },
};

// Whether `name`, written as a selector writes it (`.card`, `<nav`, `#top`, `[data-x`), is shown in its role.
function isShown(read: ReturnType<typeof shown>, name: string): boolean {
  const bare = name.slice(1);

  return name[0] === "."
    ? read.classes.has(bare)
    : name[0] === "<"
      ? read.elements.has(bare)
      : name[0] === "#"
        ? read.ids.has(bare)
        : read.attributes.has(bare);
}

describe("each language", () => {
  it("has a page for every language", () => {
    expect(Object.keys(PAGES).toSorted()).toEqual(LANGUAGES.map((language) => language.name).toSorted());
  });

  it.each(LANGUAGES.map((language) => [language.name, language] as const))(
    "reads %s by the language its file name says",
    (name, language) => {
      const page = PAGES[name]!;
      const read = shown(page.file, page.text);

      expect(language.extensions.some((extension) => page.file.endsWith(extension))).toBe(true);
      expect(page.shows.filter((expected) => !isShown(read, expected))).toEqual([]);
      expect((page.hides ?? []).filter((hidden) => isShown(read, hidden))).toEqual([]);
    },
  );

  /* Template code may hold `>`, quotes, and spaces, which a tag otherwise
     ends at or splits on. Wherever a language's code stands, its words count
     and the tag goes on after it. */
  const codeCases = LANGUAGES.flatMap((language) =>
    (language.reader === "script" ? [] : language.syntax.code).map(
      (code) => [language.name, code.example("'code-word' > \"q\", $x"), language] as const,
    ),
  );

  it.each(codeCases)("reads %s's %s wherever it stands", (_name, example, language) => {
    const file = `page${language.extensions[0]}`;
    const places = [
      `<div ${example} class="after">`,
      `<div class="${example} after">`,
      `<div data-x="${example}" class="after">`,
      `<p>${example}</p><div class="after">`,
    ];

    const missed = places.filter((text) => {
      const read = shown(file, text);

      return !read.classes.has("after") || !read.classes.has("code-word");
    });

    expect(missed).toEqual([]);
  });

  it("reads what a tag holds that no attribute syntax explains as words, and goes on after it", () => {
    const read = shown("page.html", `<div ~weird('a b', "c > d") class="after">`);

    expect(read.classes.has("after")).toBe(true);
    expect(read.classes.has("weird")).toBe(true);
  });

  it("picks the longest file name ending, so Blade is not plain PHP", () => {
    expect(shown("x.blade.php", `@include('p', ['class' => 'badge'])`).classes.has("badge")).toBe(true);
    expect(shown("x.php", `<p>@media print</p>`).classes.has("print")).toBe(false);
  });
});
